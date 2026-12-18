"use server";
import path from "node:path";
import { refresh } from "next/cache";
import { redirect } from "next/navigation";
import { setField, toggleCheck } from "@/lib/vault.ts";
import { addNote, addSession, appendNote, bookInfo, lookupBook, moveBook, NOTE_PATH, removeSession, saveBookInfo, setBookPage, SOURCES } from "@/lib/estudos.ts";
import { today } from "@/lib/life.ts";
import { ensureDay } from "@/lib/saude.ts";

const lineOf = (form: FormData) => {
  const line = Number(form.get("line")), text = String(form.get("text") ?? "");
  if (!Number.isInteger(line) || line < 0 || !text) throw new Error("item inválido");
  return { line, text };
};

// Só os checklists de estudo; manda o texto junto pra não marcar outro item se a nota mudou.
export async function toggleTopic(form: FormData) {
  const file = String(form.get("file") ?? "");
  const { line, text } = lineOf(form);
  if (!SOURCES.some((s) => s.file === file)) throw new Error("item inválido");
  toggleCheck(file, line, text);
  refresh();
}

// Sessão de hoje (data do servidor, Brasília). Estudou 20 min ou mais → acende o hábito "Estudos" do dia.
export async function logSession(form: FormData) {
  const min = Number(form.get("min")), topic = String(form.get("topic") ?? "");
  if (!topic.trim()) return;
  addSession(today(), min, topic);
  if (min >= 20) setField(ensureDay(today()), "estudos", "true");
  refresh();
}

export async function undoSession(form: FormData) {
  removeSession(String(form.get("date") ?? ""), Number(form.get("min")), String(form.get("topic") ?? ""));
  refresh();
}

export async function moveBookAction(form: FormData) {
  const { line, text } = lineOf(form);
  moveBook(line, text, String(form.get("to") ?? ""), form.get("top") === "1");
  refresh();
}

export async function bookPage(form: FormData) {
  const { line, text } = lineOf(form);
  const page = Number(form.get("page")), before = Number(/\(pág\. (\d+)/.exec(text)?.[1] ?? 0);
  setBookPage(line, text, page, Number(form.get("total")) || undefined);
  if (page > before) setField(ensureDay(today()), "leitura", "true"); // avançou na leitura: acende o hábito do dia
  refresh();
}

const noteOf = (form: FormData) => {
  const file = String(form.get("file") ?? "");
  if (!NOTE_PATH.test(file)) throw new Error("nota inválida");
  return file;
};
const here = (file: string, extra = "") => `/estudos/nota?f=${encodeURIComponent(file)}${extra}`;

export async function newNote(form: FormData) {
  const title = String(form.get("title") ?? "");
  if (!title.trim()) return;
  redirect(here(addNote(title)));
}

// Uma linha numa seção da nota (Notas / Citações / Aplicar).
export async function noteLine(form: FormData) {
  appendNote(noteOf(form), String(form.get("heading") ?? ""), String(form.get("text") ?? ""));
  refresh();
}

const titleOf = (file: string) => path.basename(file, ".md");

export async function saveBook(form: FormData) {
  const file = noteOf(form);
  const p = String(form.get("paginas") ?? "").trim();
  saveBookInfo(titleOf(file), { autor: String(form.get("autor") ?? ""), paginas: p ? Number(p) : undefined });
  refresh();
}

// Busca autor, páginas e capa na Open Library (só o título sai do PC) e grava o que achar; o que ele já preencheu vence.
export async function findBook(form: FormData) {
  const file = noteOf(form);
  const found = await lookupBook(titleOf(file)).catch(() => null);
  if (!found) redirect(here(file, "&achou=0"));
  const mine = bookInfo(titleOf(file));
  saveBookInfo(titleOf(file), { autor: mine?.autor || found.autor, paginas: mine?.paginas ?? found.paginas, capa: found.capa });
  redirect(here(file));
}
