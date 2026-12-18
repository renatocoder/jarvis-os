import { access, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { plainText, shortTaskTitle, taskEntries } from "./reconcile.mjs";

const norm = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR").replace(/\s+/g, " ").trim();
const inside = (root, file) => { const rel = path.relative(root, file); return rel && !rel.startsWith(`..${path.sep}`) && rel !== ".." && !path.isAbsolute(rel); };
const blocked = (root, target = root) => {
  const base = path.resolve(root), file = path.resolve(target);
  const relative = path.relative(base, file);
  return [...base.split(path.sep), ...(relative ? relative.split(path.sep) : [])].some((part) => ["ia", "privado"].includes(norm(part)));
};
const taskFolder = (op) => op.pasta ?? /^tarefas\/(pessoal|facul|trabalho)\//.exec(op.arquivo ?? "")?.[1] ?? "pessoal";
function defaultArquivo(op) {
  if (op.arquivo != null) return op.arquivo;
  if (op.op === "append_diario") return `diario/${new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" })}.md`;
  if (op.op === "atualizar_sobre_mim") return "sobre-mim.md";
  if (op.op === "criar_tarefa") return `tarefas/${taskFolder(op)}/${shortTaskTitle(op.texto)}.md`;
}
async function exists(file) { try { await access(file); return true; } catch { return false; } }
async function safeTarget(root, relative) {
  const target = path.resolve(root, relative);
  if (!inside(root, target) || blocked(root, target)) throw new Error(`caminho proibido: ${relative}`);
  return target;
}
async function linkify(root, text) {
  const matches = [...String(text).matchAll(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g)];
  const notes = new Set();
  async function collect(dir, rel = "") {
    for (const entry of await readdir(dir, { withFileTypes: true }).catch((e) => e.code === "ENOENT" ? [] : Promise.reject(e))) {
      if (entry.isDirectory() && !["ia", "privado"].includes(norm(entry.name))) await collect(path.join(dir, entry.name), path.join(rel, entry.name));
      else if (entry.isFile() && entry.name.endsWith(".md")) notes.add(path.join(rel, entry.name).replace(/\\/g, "/").replace(/\.md$/, ""));
    }
  }
  await collect(root);
  let output = String(text);
  for (const m of matches) {
    const target = m[1].trim();
    const noteTarget = target.replace(/\.md$/i, "").split("#", 1)[0];
    const found = !blocked(root, path.resolve(root, `${noteTarget}.md`)) && [...notes].some((note) => norm(note) === norm(noteTarget) || norm(path.basename(note)) === norm(noteTarget));
    if (!found) output = output.replace(m[0], m[2] ?? target);
  }
  return output;
}
async function applyOne(root, op) {
  const text = await linkify(root, String(op.texto ?? ""));
  const target = await safeTarget(root, defaultArquivo(op));
  if (op.op === "append_diario") {
    const template = await readFile(path.join(root, "modelos", "Diário.md"), "utf8").catch((e) => e.code === "ENOENT" ? "# {{date}}\n\n## Hoje\n\n## Como estou\n" : Promise.reject(e));
    let content = await readFile(target, "utf8").catch((e) => e.code === "ENOENT" ? template.replaceAll("{{date}}", path.basename(target, ".md")) : Promise.reject(e));
    const sections = [...content.matchAll(/^##\s+(.+)\s*$/gm)];
    const today = sections.find((s) => norm(s[1]) === "hoje");
    if (!today) throw new Error("modelo do diário sem seção ## Hoje");
    const start = today.index + today[0].length;
    const end = sections.find((s) => s.index > today.index)?.index ?? content.length;
    const section = content.slice(start, end);
    const line = `- ${text}`;
    if (section.split(/\r?\n/).some((x) => norm(x.replace(/^\s*[-*]\s*/, "")) === norm(text))) return false;
    const before = content.slice(0, end).replace(/[ \t\r\n]*$/, "");
    content = before + `\n${line}\n` + (end < content.length ? "\n" : "") + content.slice(end);
    await mkdir(path.dirname(target), { recursive: true }); await writeFile(target, content); return true;
  }
  if (op.op === "criar_tarefa") {
    async function duplicate(dir) {
      for (const ent of await readdir(dir, { withFileTypes: true }).catch((e) => e.code === "ENOENT" ? [] : Promise.reject(e))) {
        if (["ia", "privado"].includes(norm(ent.name))) continue;
        const file = path.join(dir, ent.name);
        if (ent.isDirectory() && await duplicate(file)) return true;
        if (ent.isFile() && ent.name.endsWith(".md")) {
          const old = await readFile(file, "utf8");
          if (taskEntries(old, file).some((entry) => norm(plainText(entry.text)) === norm(plainText(text)))) return true;
        }
      }
      return false;
    }
    for (const folder of ["pessoal", "facul", "trabalho"]) if (await duplicate(path.join(root, "tarefas", folder))) return false;
    if (await exists(target)) return false;
    const title = path.basename(target, ".md");
    const template = await readFile(path.join(root, "modelos", "Tarefa.md"), "utf8").catch((e) => e.code === "ENOENT" ? "---\nstatus: aberta\n---\n\n# {{nome}}\n" : Promise.reject(e));
    let content = template.replaceAll("{{nome}}", title).replaceAll("{{titulo}}", title).replaceAll("{{title}}", title).replace(/^(status:\s*).+$/m, "$1aberta");
    const body = op.corpo || (op.texto.length > 80 ? op.texto : "");
    if (body) content = content.trimEnd() + "\n\n" + await linkify(root, body) + "\n";
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, content); return true;
  }
  if (op.op === "concluir_tarefa") {
    let content = await readFile(target, "utf8");
    const next = content.replace(/^(status:\s*)(?:aberta|open|pendente|em andamento)\s*$/im, "$1feita");
    if (next === content || !/^status:\s*feita\s*$/im.test(next)) return false;
    await writeFile(target, next); return true;
  }
  if (op.op === "atualizar_sobre_mim") {
    let content = await readFile(target, "utf8").catch((e) => e.code === "ENOENT" ? "# Sobre mim\n" : Promise.reject(e));
    const line = `- ${text}`;
    if (content.split(/\r?\n/).some((x) => norm(x.replace(/^\s*[-*]\s*/, "")) === norm(text))) return false;
    await writeFile(target, content.replace(/\s*$/, "") + `\n${line}\n`); return true;
  }
  throw new Error(`operação desconhecida: ${op.op}`);
}

export async function applyOperations(operations, { vaultPath, apply = false } = {}) {
  const root = path.resolve(vaultPath);
  if (blocked(root)) throw new Error("caminho proibido: privado/ e ia/ não podem ser acessadas");
  const plan = [];
  plan.descartados = [];
  for (const op of operations ?? []) {
    try {
      if (!op || typeof op !== "object" || !["append_diario", "criar_tarefa", "concluir_tarefa", "atualizar_sobre_mim"].includes(op.op)) throw new Error("operação inválida");
      if (op.pasta != null && !["pessoal", "facul", "trabalho"].includes(op.pasta)) throw new Error("pasta de tarefa inválida");
      const arquivo = defaultArquivo(op);
      if (typeof arquivo !== "string" || !arquivo.trim()) throw new Error("arquivo inválido");
      const target = await safeTarget(root, arquivo);
      if (typeof op.texto !== "string" || !/[\p{L}\p{N}]/u.test(plainText(op.texto))) throw new Error("texto inválido");
      if (op.op === "append_diario") {
        if (!/^diario\/\d{4}-\d{2}-\d{2}\.md$/.test(arquivo)) throw new Error("arquivo de diário inválido");
      } else if (op.op === "criar_tarefa") {
        const title = path.basename(arquivo, ".md");
        if (!new RegExp(`^tarefas/${taskFolder(op)}/[^/]+\\.md$`).test(arquivo)) throw new Error("caminho de tarefa inválido");
        if (title.length > 80 || /[\\/:*?"<>|`\r\n]/.test(title) || !/[\p{L}\p{N}]/u.test(title)) throw new Error("título de tarefa inválido");
        if (op.corpo != null && typeof op.corpo !== "string") throw new Error("corpo de tarefa inválido");
      } else if (op.op === "concluir_tarefa") {
        if (!target.endsWith(".md") || !path.relative(root, target).startsWith(`tarefas${path.sep}`)) throw new Error("caminho de tarefa inválido");
      } else if (arquivo !== "sobre-mim.md") throw new Error("arquivo sobre-mim inválido");
      plan.push({ ...op, arquivo });
    } catch (error) {
      plan.descartados.push(`# descartado: ${String(op?.texto ?? "").replace(/\s+/g, " ").trim()} (${error.message})`);
    }
  }
  // Arrays não serializam propriedades extras; a CLI também recebe os descartes no resultado.
  if (!apply) return { applied: false, plan, descartados: plan.descartados };
  const results = [];
  for (const op of plan) results.push({ op: op.op, changed: await applyOne(root, op) });
  return { applied: true, results, plan, descartados: plan.descartados };
}

export async function applyAndAdvance(operations, cursor, { vaultPath } = {}) {
  const result = await applyOperations(operations, { vaultPath, apply: true });
  cursor();
  return result;
}
