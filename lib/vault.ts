import { readdirSync, readFileSync, writeFileSync, existsSync, mkdirSync, renameSync, realpathSync, lstatSync, statSync, unlinkSync, chmodSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import path from "node:path";

// O Obsidian é o banco do Jarvis: cada área é uma pasta de notas .md com frontmatter (o mesmo que o Obsidian Bases lê).
const ROOT = path.resolve(process.env.JARVIS_VAULT ?? path.join(homedir(), "Documentos", "Obsidian Vault"));
// ia/ vai pro GitHub e é lido por outras IAs; privado/ é privada. O Jarvis não toca em nenhuma das duas.
const BLOCKED = ["ia", "privado"];

export type Note = { file: string; name: string; data: Record<string, string>; body: string };

// Caminho relativo ao vault → absoluto, recusando sair do vault ou entrar nas pastas bloqueadas.
function safe(rel: string) {
  const abs = path.resolve(ROOT, rel);
  const inside = path.relative(ROOT, abs);
  if (inside.startsWith("..") || path.isAbsolute(inside)) throw new Error(`fora do vault: ${rel}`);
  if (BLOCKED.includes(inside.split(path.sep)[0])) throw new Error(`pasta bloqueada: ${rel}`);
  // Checagem canônica: symlinks não podem levar para fora do vault nem para as pastas bloqueadas.
  if (!lstatOk(ROOT)) return abs; // vault ainda não existe: nada a resolver, notes() devolve [] e ensureNote() cria
  const root = realRoot();
  let near = abs;
  while (!lstatOk(near)) near = path.dirname(near);
  let real: string;
  try { real = path.join(realpathSync(near), path.relative(near, abs)); } catch { throw new Error(`fora do vault: ${rel}`); }
  if (real !== root && !real.startsWith(root + path.sep)) throw new Error(`fora do vault: ${rel}`);
  if (BLOCKED.includes(path.relative(root, real).split(path.sep)[0])) throw new Error(`pasta bloqueada: ${rel}`);
  return abs;
}

// Sem cache: o vault pode ser criado depois do carregamento do módulo.
function realRoot() {
  try { return realpathSync(ROOT); } catch { return ROOT; }
}
function lstatOk(p: string) {
  try { lstatSync(p); return true; } catch { return false; }
}

// Só publica o conteúdo completo; segue symlinks já validados por safe() e mantém as permissões.
function atomicWrite(abs: string, text: string) {
  const target = existsSync(abs) ? realpathSync(abs) : abs;
  const mode = existsSync(target) ? statSync(target).mode : undefined;
  const temp = path.join(path.dirname(target), `.${randomUUID()}.tmp`);
  try {
    writeFileSync(temp, text, { flag: "wx", mode });
    if (mode !== undefined) chmodSync(temp, mode);
    renameSync(temp, target);
  } finally {
    if (existsSync(temp)) unlinkSync(temp);
  }
}

// Percorre as notas .md sob dirRel, seguindo só symlinks que passam por safe() e cortando ciclos.
// Ordem em largura (arquivos de uma pasta antes das subpastas), a mesma do readdirSync recursivo.
function walk(dirRel: string, seen = new Set<string>()): string[] {
  const out: string[] = [];
  const queue = [dirRel];
  seen.add(realpathSync(safe(dirRel)));
  while (queue.length) {
    const cur = queue.shift()!;
    for (const e of readdirSync(safe(cur), { withFileTypes: true })) {
      if (e.name.startsWith(".") || (cur === "" && BLOCKED.includes(e.name))) continue;
      const rel = path.join(cur, e.name);
      let isDir = e.isDirectory(), isFile = e.isFile();
      if (e.isSymbolicLink()) {
        try { const st = statSync(safe(rel)); isDir = st.isDirectory(); isFile = st.isFile(); } catch { continue; }
      }
      if (isDir) {
        let real: string;
        try { real = realpathSync(safe(rel)); } catch { continue; }
        if (!seen.has(real)) { seen.add(real); queue.push(rel); }
      } else if (isFile && e.name.endsWith(".md")) {
        out.push(rel);
      }
    }
  }
  return out;
}

// ponytail: frontmatter plano (chave: valor), que é o que os modelos do vault usam. Listas YAML ficam como texto.
export function parse(text: string): { data: Record<string, string>; body: string } {
  const m = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n)?/.exec(text);
  if (!m) return { data: {}, body: text };
  const data: Record<string, string> = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = /^([\w-]+):\s*(.*)$/.exec(line);
    if (kv) data[kv[1]] = kv[2].replace(/^"(.*)"$/, "$1").trim();
  }
  return { data, body: text.slice(m[0].length) };
}

export const link = (v?: string) => v?.replace(/^\[\[|\]\]$/g, "").split("|")[0] ?? "";

// Inclui subpastas (tarefas/ é separada em facul/, trabalho/, pessoal/ e feitas/).
export function notes(folder: string): Note[] {
  const dir = safe(folder);
  if (!existsSync(dir)) return [];
  return walk(folder).map((file) => ({ file, name: path.basename(file, ".md"), ...parse(readFileSync(safe(file), "utf8")) }));
}

// O vault inteiro (raiz e subpastas), sem as pastas bloqueadas nem as ocultas (.obsidian). Só leitura.
export function allNotes(): Note[] {
  return walk("").map((f) => ({ file: f, name: path.basename(f, ".md"), ...parse(readFileSync(safe(f), "utf8")) }));
}

export const vaultName = path.basename(ROOT);

// Pasta da tarefa pelo frontmatter: concluída → feitas; com matéria ou da faculdade → facul; area: trabalho → trabalho.
export function taskDir(d: Record<string, string>) {
  if (d.status === "feita") return "feitas";
  if (link(d.materia) || d.fonte === "ea" || d.area === "facul") return "facul";
  return d.area === "trabalho" ? "trabalho" : "pessoal";
}

// Move cada tarefa pra pasta certa (só move, nunca renomeia; os links do vault são pelo nome, então não quebram).
// ponytail: o sync do Google pode estar no meio de um await com o caminho antigo e falhar uma vez; tenta de novo no próximo.
export function tidyTasks() {
  let moved = 0;
  for (const n of notes("tarefas")) {
    if (n.data.tipo && n.data.tipo !== "tarefa") continue;
    const to = path.join("tarefas", taskDir(n.data), `${n.name}.md`);
    if (to === n.file || existsSync(safe(to))) continue;
    mkdirSync(path.dirname(safe(to)), { recursive: true });
    renameSync(safe(n.file), safe(to));
    moved++;
  }
  return moved;
}

// Troca só a linha da chave no frontmatter (ou acrescenta), sem reescrever o resto da nota.
export function setField(file: string, key: string, value: string) {
  if (/[\r\n]/.test(value)) throw new Error("valor de frontmatter deve ocupar uma linha");
  const abs = safe(file);
  atomicWrite(abs, fieldText(readFileSync(abs, "utf8"), file, key, value));
}

function fieldText(text: string, file: string, key: string, value: string) {
  const { lines, eol, rest } = frontBlock(text, file);
  const i = lines.findIndex((l) => l.startsWith(`${key}:`));
  if (i >= 0) lines[i] = `${key}: ${value}`;
  else lines.push(`${key}: ${value}`);
  return `---${eol}${lines.join(eol)}${eol}---${rest}`;
}

// Separa o frontmatter (linhas), a quebra de linha original (LF ou CRLF) e o resto da nota.
function frontBlock(text: string, file: string) {
  const m = /^---(\r?\n)([\s\S]*?)\r?\n---/.exec(text);
  if (!m) throw new Error(`nota sem frontmatter: ${file}`);
  return { eol: m[1], lines: m[2].split(m[1]), rest: text.slice(m[0].length) };
}

// Nota nova a partir de um modelo do vault (troca {{title}}); não sobrescreve nota existente.
export function create(folder: string, title: string, template: string, fields: Record<string, string> = {}) {
  const name = title.replace(/[\\/:*?"<>|]/g, "").trim();
  if (!name) throw new Error("título vazio");
  const file = path.join(folder, `${name}.md`);
  const abs = safe(file);
  if (existsSync(abs)) throw new Error(`já existe: ${name}`);
  mkdirSync(path.dirname(abs), { recursive: true });
  let text = readFileSync(safe(template), "utf8").replaceAll("{{title}}", name);
  for (const [k, v] of Object.entries(fields)) if (v) {
    if (/[\r\n]/.test(v)) throw new Error("valor de frontmatter deve ocupar uma linha");
    text = fieldText(text, file, k, v);
  }
  atomicWrite(abs, text);
  return file;
}

export const read = (file: string) => {
  const abs = safe(file);
  return existsSync(abs) ? readFileSync(abs, "utf8") : null;
};

// Marca/desmarca o checklist "- [ ]" ↔ "- [x]" de uma linha (número da linha no arquivo, a partir de 0).
// text = o item como a tela viu: se a nota mudou e a linha agora é outra, procura o mesmo item; não achou, recusa.
const CHECK = /^(\s*- \[)([ xX])(\]\s*)(.*)$/;
export function toggleCheck(file: string, line: number, text?: string) {
  const abs = safe(file);
  const lines = readFileSync(abs, "utf8").split("\n");
  const same = (i: number) => { const m = CHECK.exec(lines[i] ?? ""); return !!m && (text == null || m[4].trim() === text.trim()); };
  const at = same(line) ? line : text == null ? -1 : lines.findIndex((_, i) => same(i));
  if (at < 0) throw new Error(text == null ? `linha ${line} não é um checklist` : "a nota mudou: recarregue a página");
  const m = CHECK.exec(lines[at])!;
  lines[at] = `${m[1]}${m[2] === " " ? "x" : " "}${m[3]}${m[4]}`;
  atomicWrite(abs, lines.join("\n"));
}

// Muda o horário de um bloco "- [ ] HH:MM–HH:MM Texto #tag" (rotina) sem tocar no check, texto e tag.
// expect = o bloco como a tela viu (começo + texto sem tag): se a nota mudou e a linha agora é outra, procura o
// mesmo bloco; não achou, recusa (nunca move o bloco errado). Depois reordena por horário a lista contínua
// em que ele está: a tela acha "agora" e "depois" pela ordem.
const BLOCK = /^(\s*- \[[ xX]\]\s+)(\d{1,2}:\d{2})(?:\s*[–-]\s*\d{1,2}:\d{2})?(\s+.*)$/;
export function setBlockTime(file: string, line: number, start: string, end: string, expect: { start: string; text: string }) {
  const abs = safe(file);
  const lines = readFileSync(abs, "utf8").split("\n");
  const same = (i: number) => {
    const m = BLOCK.exec(lines[i] ?? "");
    return !!m && m[2].padStart(5, "0") === expect.start && m[3].replace(/\s*#[\w-]+\s*$/, "").trim() === expect.text.trim();
  };
  const at = same(line) ? line : lines.findIndex((_, i) => same(i));
  if (at < 0) throw new Error("a rotina mudou: recarregue a página");
  const m = BLOCK.exec(lines[at])!;
  lines[at] = `${m[1]}${start}–${end}${m[3]}`;
  let a = at, b = at;
  while (a > 0 && BLOCK.test(lines[a - 1])) a--;
  while (b + 1 < lines.length && BLOCK.test(lines[b + 1])) b++;
  const key = (l: string) => BLOCK.exec(l)![2].padStart(5, "0");
  const run = lines.slice(a, b + 1).map((l, i) => [l, i] as const).sort(([x, i], [y, j]) => key(x).localeCompare(key(y)) || i - j);
  run.forEach(([l], k) => (lines[a + k] = l));
  atomicWrite(abs, lines.join("\n"));
}

// Várias chaves do frontmatter de uma vez (uma gravação). null apaga a chave.
export function setFields(file: string, fields: Record<string, string | null>) {
  const abs = safe(file);
  const text = readFileSync(abs, "utf8");
  const { lines, eol, rest } = frontBlock(text, file);
  for (const [key, value] of Object.entries(fields)) {
    const i = lines.findIndex((l) => l.startsWith(`${key}:`));
    if (value == null) { if (i >= 0) lines.splice(i, 1); }
    else if (i >= 0) lines[i] = `${key}: ${value}`;
    else lines.push(`${key}: ${value}`);
  }
  atomicWrite(abs, `---${eol}${lines.join(eol)}${eol}---${rest}`);
}

// Troca o conteúdo inteiro da seção "## heading" (cria no fim se faltar; lista vazia apaga a seção).
export function setSection(file: string, heading: string, body: string[]) {
  const abs = safe(file);
  const lines = readFileSync(abs, "utf8").replace(/\n+$/, "").split("\n");
  const start = lines.findIndex((l) => l === `## ${heading}`);
  if (start >= 0) {
    let end = lines.findIndex((l, i) => i > start && /^#{1,2} /.test(l));
    if (end < 0) end = lines.length;
    const from = start - (lines[start - 1] === "" ? 1 : 0);
    lines.splice(from, end - from, ...(body.length ? ["", `## ${heading}`, ...body, ...(end < lines.length ? [""] : [])] : end < lines.length ? [""] : []));
  } else if (body.length) lines.push("", `## ${heading}`, ...body);
  atomicWrite(abs, lines.join("\n") + "\n");
}

// Troca (ou acrescenta) a linha "- key: ..." dentro da seção "## heading..." (casa pelo começo do título);
// sem a seção, cria no fim. line vazio apaga a linha. O resto da nota fica como está.
export function setSectionLine(file: string, heading: string, key: string, line: string) {
  const abs = safe(file);
  const lines = readFileSync(abs, "utf8").replace(/\n+$/, "").split("\n");
  let start = lines.findIndex((l) => l.startsWith(`## ${heading}`));
  if (start < 0) { lines.push("", `## ${heading}`); start = lines.length - 1; }
  let end = lines.findIndex((l, i) => i > start && /^#{1,2} /.test(l));
  if (end < 0) end = lines.length;
  const i = lines.findIndex((l, k) => k > start && k < end && l.startsWith(`- ${key}:`));
  if (i >= 0) { if (line) lines[i] = `- ${key}: ${line}`; else lines.splice(i, 1); }
  else if (line) {
    // Depois da última linha não vazia da seção.
    let at = end;
    while (at - 1 > start && !lines[at - 1].trim()) at--;
    lines.splice(at, 0, `- ${key}: ${line}`);
  }
  atomicWrite(abs, `${lines.join("\n")}\n`);
}

// Acrescenta uma linha no fim da seção "## heading" (depois da última linha não vazia); sem a seção, cria no fim.
export function appendToSection(file: string, heading: string, line: string) {
  const abs = safe(file);
  const text = readFileSync(abs, "utf8");
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const lines = text.split(eol);
  line = line.replace(/\r?\n/g, eol);
  const start = lines.findIndex((l) => l === `## ${heading}`);
  if (start < 0) {
    const separacao = text.endsWith(eol + eol) ? "" : text.endsWith(eol) ? eol : eol + eol;
    atomicWrite(abs, `${text}${separacao}## ${heading}${eol}${line}${eol}`);
    return;
  }
  else {
    let at = lines.findIndex((l, i) => i > start && /^#{1,2} /.test(l));
    if (at < 0) at = lines.length;
    while (at - 1 > start && !lines[at - 1].trim()) at--;
    lines.splice(at, 0, line);
  }
  atomicWrite(abs, lines.join(eol));
}

// Põe uma linha logo depois do título da seção "## heading" (primeiro da lista); sem a seção, cria no fim.
export function prependToSection(file: string, heading: string, line: string) {
  const abs = safe(file);
  const lines = readFileSync(abs, "utf8").replace(/\n+$/, "").split("\n");
  const start = lines.findIndex((l) => l === `## ${heading}`);
  if (start < 0) lines.push("", `## ${heading}`, line);
  else lines.splice(start + 1, 0, line);
  atomicWrite(abs, `${lines.join("\n")}\n`);
}

// Troca (ou apaga, com next = null) a linha que a tela viu: confere o texto e, se a nota mudou, procura a mesma linha; não achou, recusa.
export function replaceLine(file: string, line: number, expect: string, next: string | null) {
  const abs = safe(file);
  const lines = readFileSync(abs, "utf8").split("\n");
  const ok = (i: number) => lines[i]?.trim() === expect.trim();
  const at = ok(line) ? line : lines.findIndex((_, i) => ok(i));
  if (at < 0) throw new Error("a nota mudou: recarregue a página");
  if (next == null) lines.splice(at, 1); else lines[at] = next;
  atomicWrite(abs, lines.join("\n"));
}

// Apaga só as linhas de checklist marcadas ("- [x]"); o resto da nota fica como está. Devolve quantas saíram.
export function removeChecked(file: string) {
  const abs = safe(file);
  const lines = readFileSync(abs, "utf8").split("\n");
  const keep = lines.filter((l) => !/^\s*- \[[xX]\]/.test(l));
  if (keep.length !== lines.length) atomicWrite(abs, keep.join("\n"));
  return lines.length - keep.length;
}

// Cria a nota com o texto inicial se ainda não existir (sem modelo); devolve o caminho.
export function ensureNote(file: string, initial: string) {
  const abs = safe(file);
  if (!existsSync(abs)) { mkdirSync(path.dirname(abs), { recursive: true }); atomicWrite(abs, initial); }
  return file;
}

// Apaga uma nota .md (só arquivo; safe() recusa fora do vault, ia/ e privado/).
export function remove(file: string) {
  if (!file.endsWith(".md")) throw new Error(`só notas .md: ${file}`);
  unlinkSync(safe(file));
}
