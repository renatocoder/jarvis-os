"use server";
import { refresh } from "next/cache";
import path from "node:path";
import { appendToSection, ensureNote, toggleCheck } from "@/lib/vault.ts";
import { isDate } from "@/lib/life.ts";
import { ensureDay, GLOSSARY, queries, QUERIES, SECTIONS, terms } from "@/lib/trabalho.ts";

// Uma linha no diário do dia: "Fiz", "Aprendi" ou "Dúvida" (dúvida vira checklist pra marcar quando resolver).
export async function addEntry(form: FormData) {
  const date = String(form.get("date") ?? "");
  const kind = String(form.get("kind")) as keyof typeof SECTIONS;
  const text = String(form.get("text") ?? "").replace(/\s+/g, " ").trim().slice(0, 500);
  if (!isDate(date) || !(kind in SECTIONS)) throw new Error("entrada inválida");
  if (!text) return;
  appendToSection(ensureDay(date), SECTIONS[kind], kind === "duvida" ? `- [ ] ${text}` : `- ${text}`);
  refresh();
}

// Marca dúvida (trabalho/AAAA-MM-DD.md); normaliza antes, pra "trabalho/../x" não passar.
// Manda o texto junto: se a nota mudou desde que a tela abriu, acha o item pelo texto em vez de marcar outro.
export async function toggleItem(form: FormData) {
  const file = path.posix.normalize(String(form.get("file") ?? ""));
  const line = Number(form.get("line"));
  const text = String(form.get("text") ?? "");
  const ok = path.posix.dirname(file) === "trabalho" && /^\d{4}-\d{2}-\d{2}\.md$/.test(path.posix.basename(file));
  if (!ok || !Number.isInteger(line) || line < 0 || !text) throw new Error("item inválido");
  toggleCheck(file, line, text);
  refresh();
}

const oneLine = (v: FormDataEntryValue | null, max: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);

// Consulta salva: "## Título", nota e o SQL num bloco ```sql (o vault mostra com destaque).
export async function addQuery(form: FormData) {
  const title = oneLine(form.get("title"), 80).replace(/^#+\s*/, "");
  const note = oneLine(form.get("note"), 300);
  // Linha começando com "#" ganharia cara de título ("## x" quebraria a lista): um espaço na frente resolve.
  const sql = String(form.get("sql") ?? "").replace(/```/g, "").trim().slice(0, 8000).replace(/^#/gm, " #");
  if (!title || !sql) return;
  if (queries().some((q) => q.title.toLowerCase() === title.toLowerCase())) throw new Error("já existe uma consulta com esse nome");
  ensureNote(QUERIES, "---\ntipo: referencia\n---\n# Consultas\n\nConsultas que uso no trabalho. O Jarvis lê os blocos \"## Título\" + ```sql.\n");
  appendToSection(QUERIES, title, [note, "```sql", sql, "```"].filter(Boolean).join("\n"));
  refresh();
}

// Termo do glossário: sigla, tabela, sistema ou pessoa, com o que significa.
export async function addTerm(form: FormData) {
  const term = oneLine(form.get("term"), 60).replace(/\*/g, "");
  const meaning = oneLine(form.get("meaning"), 300);
  if (!term || !meaning) return;
  if (terms().some((t) => t.term.toLowerCase() === term.toLowerCase())) throw new Error("esse termo já está no glossário");
  ensureNote(GLOSSARY, "---\ntipo: referencia\n---\n# Glossário\n\nSiglas, tabelas, sistemas e pessoas do trabalho.\n\n## Termos\n");
  appendToSection(GLOSSARY, "Termos", `- **${term}**: ${meaning}`);
  refresh();
}
