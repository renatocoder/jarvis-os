import { appendToSection, ensureNote, notes, parse, prependToSection, read, replaceLine, setField, setFields } from "./vault.ts";
import { addDays, isDate, today } from "./life.ts";
import { dayFile } from "./saude.ts";

// Estudos: lê os checklists que já existem no vault (SQL e cursos/certificações); marcar grava na própria nota.
export const SOURCES = [
  { file: "carreira/SQL.md", title: "SQL" },
  { file: "carreira/Certificações e cursos.md", title: "Cursos e certificações" },
  { file: "estudos/Trilhas.md", title: "Trilhas de carreira" },
] as const;

export type Topic = { file: string; line: number; text: string; done: boolean };
export type Group = { source: string; section: string; items: Topic[] };

// "## Seção" + "- [ ] item" / "- [x] item". Linha riscada (~~item~~) é "nunca": fica fora da conta. Sem seção, usa o título.
export function parseTopics(file: string, title: string, text: string): Group[] {
  const groups: Group[] = [];
  let cur: Group | null = null;
  text.split("\n").forEach((l, line) => {
    const h = /^## (.+)$/.exec(l);
    if (h) { cur = null; return void (groups.push((cur = { source: title, section: h[1].trim(), items: [] }))); }
    const m = /^\s*- \[([ xX])\] (.+)$/.exec(l);
    if (!m || /^~~.*~~/.test(m[2].trim())) return;
    if (!cur) groups.push((cur = { source: title, section: title, items: [] }));
    cur.items.push({ file, line, text: m[2].trim(), done: m[1] !== " " });
  });
  return groups.filter((g) => g.items.length);
}

export const topics = () => SOURCES.flatMap((s) => parseTopics(s.file, s.title, read(s.file) ?? ""));
export const progress = (items: Topic[]) => ({ done: items.filter((i) => i.done).length, total: items.length });
// Próximo tópico de SQL ainda não dominado (o que o chefe do estágio pediu pra estudar).
export const nextSql = () => topics().find((g) => g.source === "SQL")?.items.find((i) => !i.done) ?? null;

// ---- Sessões e meta semanal ----

export const METAS = "estudos/Metas.md";
const sessionFile = (date: string) => `estudos/${date.slice(0, 7)}.md`;
const SESSION = /^- (\d{4}-\d{2}-\d{2}) · (\d+) min · (.+)$/;
export type Session = { date: string; min: number; topic: string };

// Horas por semana: "agora" até a data de "troca" (início do estágio), "depois" daí em diante. Estudos/Metas.md manda; sem ele, 15 e 7.
export function goalHours(date = today()) {
  const d = parse(read(METAS) ?? "").data;
  return date < (isDate(d.troca ?? "") ? d.troca : "2026-10-26") ? Number(d.agora) || 15 : Number(d.depois) || 7;
}

export function addSession(date: string, min: number, topic: string) {
  const t = topic.replace(/\s+/g, " ").replace(/·/g, "-").trim().slice(0, 80);
  if (!isDate(date) || !Number.isInteger(min) || min < 5 || min > 600 || !t) throw new Error("sessão inválida");
  const file = ensureNote(sessionFile(date), `---\ntipo: estudos\n---\n# Sessões de estudo ${date.slice(0, 7)}\n\n## Sessões\n`);
  appendToSection(file, "Sessões", `- ${date} · ${min} min · ${t}`);
}

// Desfaz uma sessão (a linha tem que ser igual à que a tela viu). Se o dia ficou sem sessão de 20 min ou mais,
// apaga também o "estudos" que o registro acendeu no hábito do dia.
// ponytail: hábito marcado à mão no mesmo dia também desliga; ele religa pelo próprio botão do hábito.
export function removeSession(date: string, min: number, topic: string) {
  if (!isDate(date) || !Number.isInteger(min)) throw new Error("sessão inválida");
  replaceLine(sessionFile(date), 0, `- ${date} · ${min} min · ${topic}`, null);
  const f = dayFile(date);
  if (!sessionsBetween(date, date).some((x) => x.min >= 20) && parse(read(f) ?? "").data.estudos === "true") setField(f, "estudos", "false");
}

// Sessões de um período (lê os meses que ele cobre), da mais nova pra mais velha.
export function sessionsBetween(from: string, to: string): Session[] {
  const months = [...new Set([from, to].map((d) => d.slice(0, 7)))];
  return months.flatMap((m) => (read(`estudos/${m}.md`) ?? "").split("\n")).flatMap((l) => {
    const m = SESSION.exec(l);
    return m && m[1] >= from && m[1] <= to ? [{ date: m[1], min: Number(m[2]), topic: m[3].trim() }] : [];
  }).reverse().sort((a, b) => b.date.localeCompare(a.date));
}

// Semana de segunda a domingo (Brasília): minutos, meta, dias com estudo e dias seguidos.
export function studyWeek(now = today()) {
  const monday = addDays(now, -((new Date(`${now}T12:00:00Z`).getUTCDay() + 6) % 7));
  const list = sessionsBetween(monday, addDays(monday, 6));
  const back = sessionsBetween(addDays(now, -60), now);
  const days = new Set(back.map((s) => s.date));
  let d = days.has(now) ? now : addDays(now, -1), streak = 0;
  while (days.has(d)) { streak++; d = addDays(d, -1); }
  return { monday, minutes: list.reduce((n, s) => n + s.min, 0), goal: goalHours(now) * 60, days: new Set(list.map((s) => s.date)).size, streak, recent: back.slice(0, 6) };
}

// ---- Livros ----

export const LIVROS = "estudos/Livros.md";
export const BOOK_SECTIONS = ["Lendo", "Próxima leitura", "Quero ler", "Li"] as const;
const PAGE = /\s*\(pág\. (\d+)(?:\/(\d+))?\)\s*$/;
export type Book = { line: number; text: string; title: string; page: number | null; total: number | null };

export function parseBooks(text: string) {
  const out: Record<string, Book[]> = Object.fromEntries(BOOK_SECTIONS.map((s) => [s, []]));
  let sec = "";
  text.split("\n").forEach((l, line) => {
    const h = /^## (.+)$/.exec(l);
    if (h) return void (sec = h[1].trim());
    const m = /^- (.*\S.*)$/.exec(l);
    if (!m || !out[sec]) return;
    const p = PAGE.exec(m[1]);
    out[sec].push({ line, text: m[1].trim(), title: m[1].replace(PAGE, "").trim(), page: p ? Number(p[1]) : null, total: p?.[2] ? Number(p[2]) : null });
  });
  return out;
}
export const books = () => parseBooks(read(LIVROS) ?? "");

const inBooks = (to: string): to is (typeof BOOK_SECTIONS)[number] => (BOOK_SECTIONS as readonly string[]).includes(to);
// top = vira o primeiro da seção (é assim que ele escolhe o que ler a seguir).
export function moveBook(line: number, text: string, to: string, top = false) {
  if (!inBooks(to)) throw new Error("seção inválida");
  replaceLine(LIVROS, line, `- ${text}`, null);
  (top ? prependToSection : appendToSection)(LIVROS, to, `- ${text}`);
}
// total = páginas da nota do livro, usado só se a linha ainda não tiver o total.
export function setBookPage(line: number, text: string, page: number, total?: number) {
  if (!Number.isInteger(page) || page < 0 || page > 5000) throw new Error("página inválida");
  const t = PAGE.exec(text)?.[2] ?? (Number.isInteger(total) && total! > 0 && total! <= 5000 ? String(total) : "");
  replaceLine(LIVROS, line, `- ${text}`, `- ${text.replace(PAGE, "")} (pág. ${page}${t ? `/${t}` : ""})`);
}

// ---- Notas: por assunto (estudos/notas/) e por livro (estudos/livros/) ----

export const NOTAS = "estudos/notas";
export const LIVROS_DIR = "estudos/livros";
export const NOTE_PATH = /^estudos\/(notas|livros)\/[^/]+\.md$/;
const HEADINGS = ["Notas", "Citações", "Aplicar"];
// Nome de arquivo seguro pro Obsidian (sem os caracteres que ele não aceita em link).
export const clean = (s: string) => s.replace(/[\\/:*?"<>|#^[\]]/g, "").replace(/\s+/g, " ").trim().replace(/^\.+/, "").trim().slice(0, 80);
export function noteFile(dir: string, title: string) {
  const n = clean(title);
  if (!n) throw new Error("título vazio");
  return `${dir}/${n}.md`;
}
const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

export function addNote(title: string) {
  const file = noteFile(NOTAS, title);
  return ensureNote(file, `---\ntipo: nota\n---\n# ${clean(title)}\n\n## Notas\n`);
}
// Anota uma linha numa nota de estudo (só em estudos/notas e estudos/livros, só nas seções conhecidas).
export function appendNote(file: string, heading: string, text: string) {
  const t = text.replace(/\s+/g, " ").trim().slice(0, 500);
  if (!NOTE_PATH.test(file) || file.includes("..") || !HEADINGS.includes(heading) || !t) throw new Error("nota inválida");
  if (read(file) == null) throw new Error("nota não existe");
  appendToSection(file, heading, `- ${t}`);
}
// Lista (com busca no nome e no texto, sem ligar pra acento) as notas por assunto.
export function studyNotes(q = "") {
  const k = fold(q.trim());
  return notes(NOTAS)
    .filter((n) => !k || fold(`${n.name}\n${n.body}`).includes(k))
    .map((n) => ({ file: n.file, name: n.name, preview: n.body.split("\n").find((l) => l.trim() && !l.startsWith("#"))?.replace(/^- /, "") ?? "" }))
    .sort((a, b) => a.name.localeCompare(b.name, "pt-BR"));
}

export type BookInfo = { autor: string; paginas: number | null; capa: string };
// A capa vem de um link do vault: só aceita a Open Library (vira <img src>).
const infoOf = (d: Record<string, string>): BookInfo => ({
  autor: d.autor ?? "", paginas: Number(d.paginas) || null, capa: /^https:\/\/covers\.openlibrary\.org\//.test(d.capa ?? "") ? d.capa : "",
});
export const bookInfo = (title: string) => { const t = read(noteFile(LIVROS_DIR, title)); return t == null ? null : infoOf(parse(t).data); };
// Dados de todos os livros que já têm nota, pelo nome limpo.
export const bookInfos = () => new Map(notes(LIVROS_DIR).map((n) => [n.name, infoOf(n.data)] as const));

export function saveBookInfo(title: string, info: Partial<BookInfo>) {
  const file = ensureNote(noteFile(LIVROS_DIR, title), `---\ntipo: livro\n---\n# ${clean(title)}\n\n## Citações\n\n## Aplicar\n`);
  const n = Number(info.paginas);
  if (info.paginas != null && (!Number.isInteger(n) || n < 1 || n > 5000)) throw new Error("páginas inválidas");
  setFields(file, {
    autor: info.autor?.replace(/\s+/g, " ").trim().slice(0, 80) || null,
    paginas: info.paginas != null ? String(n) : null,
    capa: info.capa && infoOf({ capa: info.capa }).capa ? info.capa : null,
  });
  return file;
}

// Open Library: o primeiro resultado de título igual (sem acento) com algum dado útil; título parecido não vale,
// a busca da Open Library traz outro livro (ex.: "Maestria" achava "La maestría del amor"). Só o título sai do PC.
export function parseOpenLibrary(json: unknown, title: string): Partial<BookInfo> | null {
  const docs = ((json as { docs?: Record<string, unknown>[] })?.docs ?? []);
  for (const d of docs) {
    if (fold(String(d.title ?? "")) !== fold(title)) continue;
    const autor = Array.isArray(d.author_name) ? String(d.author_name[0] ?? "") : "";
    const paginas = Number(d.number_of_pages_median) || 0;
    const capa = Number.isInteger(d.cover_i) ? `https://covers.openlibrary.org/b/id/${d.cover_i}-M.jpg` : "";
    if (autor || paginas || capa) return { ...(autor && { autor }), ...(paginas > 0 && paginas <= 5000 && { paginas }), ...(capa && { capa }) };
  }
  return null;
}
export async function lookupBook(title: string) {
  const q = title.split(/[:\-–]/)[0].trim() || title;
  const url = `https://openlibrary.org/search.json?limit=5&fields=title,author_name,number_of_pages_median,cover_i&title=${encodeURIComponent(q)}`;
  const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
  return r.ok ? parseOpenLibrary(await r.json(), q) : null;
}
