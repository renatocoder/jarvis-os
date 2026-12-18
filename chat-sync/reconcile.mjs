import { readdir, readFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

const norm = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR").replace(/\s+/g, " ").trim();
const MODEL = process.env.CHAT_SYNC_MODEL ?? "qwen2.5:7b";
export const plainText = (s) => String(s ?? "").replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, target, label) => label ?? target);

export function shortTaskTitle(text) {
  const clean = plainText(text).replace(/`/g, "").replace(/[\\/:*?"<>|]/g, " ").replace(/\s+/g, " ").trim().replace(/\p{P}+$/u, "").trim();
  if (clean.length <= 80) return clean;
  const cut = clean.slice(0, 81).lastIndexOf(" ");
  return (cut < 0 ? "" : clean.slice(0, cut)).replace(/\p{P}+$/u, "").trim();
}

// Reconciliação e gravação usam só o corpo, nunca um H1 dentro do frontmatter.
export function taskEntries(text, file) {
  const lines = text.split(/\r?\n/);
  let start = 0;
  if (lines[0] === "---") {
    const end = lines.findIndex((line, index) => index > 0 && line === "---");
    start = end < 0 ? lines.length : end + 1;
  }
  const titleIndex = lines.findIndex((line, index) => index >= start && /^# /.test(line));
  const fileTitle = path.basename(file, ".md");
  const done = file.split(path.sep).some((part) => norm(part) === "feitas");
  const entries = lines.slice(start).map((line, offset) => {
    const value = line.replace(/^\s*#+\s*/, "").replace(/^\s*[-*]\s*(?:\[[ xX]\]\s*)?/, "").trim();
    return { file, line, text: value, isTitle: start + offset === titleIndex || norm(plainText(value)) === norm(plainText(fileTitle)), done };
  }).filter((item) => item.line.trim());
  if (!entries.some((item) => norm(plainText(item.text)) === norm(plainText(fileTitle)))) {
    entries.push({ file, line: lines[titleIndex] ?? `# ${fileTitle}`, text: fileTitle, isTitle: true, done });
  }
  return entries;
}
const significantWords = (s) => norm(plainText(s)).replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter((w) => w.length > 2 && !new Set(["para", "com", "por", "que", "uma", "uns", "umas", "dos", "das", "aos", "nas", "nos", "ela", "ele", "essa", "esse", "ser", "fazer", "feito", "feita", "concluir", "conclui", "concluiu", "concluido", "terminei", "commitei", "passou", "pronto"]).has(w));
const completionMarker = /(?<![\p{L}\p{N}_])(?:conclui|concluiu|concluido|concluida|concluidos|concluidas|terminei|feito|feita|feitos|feitas|commitei|passou|pronto|pronta|prontos|prontas|publicad[oa]s?|publicou|publiquei|limpei|limpou|limpad[oa]s?|aprovad[oa]s?|aprovou|aprovei|finalizei|finalizou|finalizad[oa]s?|terminou|terminad[oa]s?|fiz|fez)(?![\p{L}\p{N}_])/u;
const ruleMarker = /(?<![\p{L}\p{N}_])(?:cada|sempre|deve|devem|nunca|toda vez)(?![\p{L}\p{N}_])/u;
const isRule = (text) => ruleMarker.test(norm(text));
function completedLater(item, turns) {
  const sourceIndex = turns.findIndex((t) => t.id === item.fonte);
  if (sourceIndex < 0) return false;
  const all = significantWords(item.texto);
  const tokens = (s) => norm(plainText(s)).split(/[^\p{L}\p{N}]+/u);
  const ids = tokens(item.texto).filter((w) => /\d/.test(w) && /\p{L}/u.test(w)); // identificador ("f4"): citá-lo como concluído basta
  const words = all.length > 1 ? all.slice(1) : all; // ignora o verbo de ordem ("Revisar X"): ninguém o repete ao dizer que concluiu
  if (!words.length) return false;
  return turns.slice(sourceIndex + 1).some((turn) => {
    const sentences = String(turn.text ?? "").split(/[.!?\n]+/);
    return sentences.some((sentence) => {
      const normalized = norm(sentence);
      if (!completionMarker.test(normalized) || /(?<![\p{L}\p{N}_])(?:nao|falta|ainda|pendente|vou)(?![\p{L}\p{N}_])/u.test(normalized)) return false;
      const cited = new Set(significantWords(sentence));
      if (ids.length && ids.every((id) => tokens(sentence).includes(id))) return true;
      return words.filter((word) => cited.has(word)).length / words.length >= 0.7;
    });
  });
}

function blockedPath(p) {
  const parts = path.resolve(p).split(path.sep).map(norm);
  return parts.includes("privado") || parts.includes("ia");
}

async function readTaskFiles(dir) {
  let entries;
  try { entries = await readdir(dir, { withFileTypes: true }); } catch (e) { if (e.code === "ENOENT") return []; throw e; }
  const files = [];
  for (const entry of entries) {
    if (["ia", "privado"].includes(norm(entry.name))) continue;
    if (entry.isDirectory()) files.push(...await readTaskFiles(path.join(dir, entry.name)));
    else if (entry.isFile() && entry.name.endsWith(".md")) files.push(path.join(dir, entry.name));
  }
  return files;
}

async function defaultDecide(candidates, context) {
  const res = await fetch("http://127.0.0.1:11434/api/chat", {
    method: "POST",
    body: JSON.stringify({ model: MODEL, stream: false, format: "json", options: { num_ctx: 8192, temperature: 0 }, messages: [{ role: "user", content: `Selecione fatos duradouros sobre o Usuário para "sobre_mim" ou acontecimentos e decisões do dia para "diario". Descarte apenas duplicatas e conversa trivial. Responda JSON {"selecionados":[{"id":string,"destino":"diario"|"sobre_mim"}]}. Exemplo: "Mora em Curitiba" é fato sobre_mim; "oi, tudo bem?" é conversa trivial. Candidatos: ${JSON.stringify(candidates)}. Estado existente: ${JSON.stringify(context)}` }] }),
  });
  if (!res.ok) throw new Error("Ollama respondeu " + res.status);
  return JSON.parse((await res.json()).message.content).selecionados ?? [];
}

function patchFor(operations, comments) {
  const lines = ["diff --git a/vault b/vault", "--- a/vault", "+++ b/vault"];
  for (const op of operations) {
    lines.push(`@@ ${op.arquivo} @@`);
    if (op.op === "concluir_tarefa") lines.push(`- ${op.linha}`, `+ ${/\[ \]/i.test(op.linha) ? op.linha.replace(/\[ \]/i, "[x]") : `${op.linha} (concluída)`}`);
    else if (op.op === "criar_tarefa") lines.push(`+ - [ ] ${op.texto}`);
    else if (op.op === "append_diario") lines.push(`+ ${op.texto}`);
    else lines.push(`+ ${op.texto}`);
  }
  for (const c of comments) lines.push(`# ${c}`);
  return lines.join("\n") + "\n";
}

export async function reconcile({ extraction = {}, vaultPath = path.join(os.homedir(), "Documentos", "Obsidian Vault"), today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" }), decide = defaultDecide, turns = [] } = {}) {
  if (blockedPath(vaultPath)) throw new Error("caminho proibido: privado/ e ia/ não podem ser acessadas");
  const root = path.resolve(vaultPath);
  const [home, about, diary, ...taskFiles] = await Promise.all([
    readFile(path.join(root, "Início.md"), "utf8").catch(() => ""),
    readFile(path.join(root, "sobre-mim.md"), "utf8").catch(() => ""),
    readFile(path.join(root, "diario", `${today}.md`), "utf8").catch(() => ""),
    ...["pessoal", "facul", "trabalho"].map((d) => readTaskFiles(path.join(root, "tarefas", d))),
  ]);
  const taskTexts = await Promise.all(taskFiles.flat().map(async (f) => ({ file: f, text: await readFile(f, "utf8") })));
  const existingTasks = taskTexts.flatMap(({ file, text }) => taskEntries(text, path.relative(root, file)));
  const notes = new Set(["Início.md", "sobre-mim.md"]);
  async function findNotes(dir = root, rel = "") {
    for (const ent of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      if (ent.isDirectory() && !["privado", "ia"].includes(norm(ent.name))) await findNotes(path.join(dir, ent.name), path.join(rel, ent.name));
      else if (ent.isFile() && ent.name.endsWith(".md")) notes.add(path.join(rel, ent.name).replace(/\.md$/, ""));
    }
  }
  await findNotes();
  const linkify = (s) => String(s).replace(/\[\[([^\]|]+)(\|[^\]]+)?\]\]/g, (whole, target) => [...notes].some((n) => norm(n) === norm(target) || norm(path.basename(n)) === norm(target)) ? whole : target);
  const candidates = [];
  const operations = [];
  const comments = [];
  const seenTasks = new Set(existingTasks.map((t) => norm(plainText(t.text))));
  const seenDiary = new Set(diary.split(/\r?\n/).map(norm));
  const discard = (item, motivo) => comments.push(`descartado: ${String(item.texto ?? "").replace(/\s+/g, " ").trim()} (${motivo})`);
  for (const [kind, items] of [["fato", extraction.fatos ?? []], ["decisao", extraction.decisoes ?? []], ["tarefa", extraction.tarefas ?? []]]) {
    for (const item of items) {
      const value = plainText(item.texto);
      if (!/[\p{L}\p{N}]/u.test(value)) { discard(item, kind === "tarefa" ? "sem nome" : "sem texto"); continue; }
      if (/\bprivado\b|\bconfidencial\b|(?:^|[\s/])ia\//i.test(norm(item.texto))) { discard(item, "privado/ia"); continue; }
      if (kind === "tarefa") {
        const matches = existingTasks.filter((t) => norm(plainText(t.text)) === norm(value));
        const existing = matches.find((t) => t.isTitle && !t.done) ?? matches.find((t) => t.isTitle) ?? matches.find((t) => !t.done) ?? matches[0];
        if (existing) {
          if (existing.done) { discard(item, "duplicata"); continue; }
          if (item.estado !== "feita") discard(item, "duplicata");
          if (item.estado === "feita") {
            const sourceTurn = turns.find((t) => t.id === item.fonte && t.role === "user");
            const source = norm(sourceTurn?.text);
            const taskName = norm(plainText(item.texto));
            const explicitDone = /(?<![\p{L}\p{N}_])(?:conclu[ií]|terminei|finalizei|feito|feita|j[aá] fiz)(?![\p{L}\p{N}_])/iu.test(sourceTurn?.text ?? "") && source.includes(taskName);
            if (!existing.isTitle) {
              comments.push(`Possível conclusão de subitem (não aplicada): ${item.texto} em ${existing.file}`);
              discard(item, "conclusão de subitem, não da nota");
            } else if (explicitDone) {
              operations.push({ op: "concluir_tarefa", texto: item.texto, arquivo: existing.file, linha: existing.line });
            } else {
              comments.push(`Possível conclusão sem fonte explícita: ${item.texto}`);
              discard(item, "estado feita sem fonte");
            }
          }
          continue;
        }
        if (seenTasks.has(norm(plainText(value)))) { discard(item, "duplicata"); continue; }
        if (item.estado !== "feita" && isRule(item.texto)) { discard(item, "regra, não tarefa"); continue; }
        if (item.estado !== "feita" && completedLater(item, turns)) { discard(item, "já feita na sessão"); continue; }
      }
      if (kind !== "tarefa") {
        if (seenDiary.has(norm(value))) { discard(item, "duplicata"); continue; }
        seenDiary.add(norm(value));
      }
      if (kind === "tarefa") {
        if (item.estado !== "feita") {
          const pasta = item.pasta ?? "pessoal";
          if (!["pessoal", "facul", "trabalho"].includes(pasta)) { discard(item, "pasta de tarefa inválida"); continue; }
          const texto = linkify(item.texto);
          const title = shortTaskTitle(texto);
          if (!/[\p{L}\p{N}]/u.test(title)) { discard(item, "sem nome"); continue; }
          seenTasks.add(norm(plainText(value)));
          operations.push({ op: "criar_tarefa", texto, pasta, arquivo: `tarefas/${pasta}/${title}.md`, ...(texto.length > 80 ? { corpo: texto } : {}) });
        } else {
          comments.push(`Possível conclusão sem tarefa aberta correspondente no vault: ${item.texto}`);
          discard(item, "nota inexistente");
        }
        continue;
      }
      candidates.push({ id: `${kind}:${candidates.length}`, kind, texto: item.texto, estado: item.estado, fonte: item.fonte });
    }
  }
  const context = { home, about, diary, tarefas: existingTasks.map((t) => t.text) };
  let selected = [];
  let modelFailed = false;
  if (candidates.length > 0) {
    try {
      const result = await decide(candidates, context);
      selected = Array.isArray(result) ? result : [];
    }
    catch { modelFailed = true; }
  }
  const uniqueSelected = [];
  const chosen = new Set();
  for (const choice of selected) {
    if (!choice?.id || !["diario", "sobre_mim"].includes(choice.destino) || chosen.has(choice.id)) continue;
    chosen.add(choice.id);
    uniqueSelected.push(choice);
  }
  for (const c of candidates) if (!chosen.has(c.id)) discard(c, modelFailed ? "modelo indisponível" : "não selecionado pelo modelo");
  for (const choice of uniqueSelected) {
    const candidate = candidates.find((c) => c.id === choice.id);
    if (!candidate) continue;
    const texto = linkify(candidate.texto);
    if (choice.destino === "sobre_mim") operations.push({ op: "atualizar_sobre_mim", texto, arquivo: "sobre-mim.md" });
    else if (choice.destino === "diario") operations.push({ op: "append_diario", texto, arquivo: `diario/${today}.md` });
  }
  return { operations, patch: patchFor(operations, comments), comments };
}
