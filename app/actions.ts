"use server";
import { refresh } from "next/cache";
import { setBlockTime, toggleCheck } from "@/lib/vault.ts";
import { deleteEvent, saveEvent } from "@/lib/google.ts";
import { isDate } from "@/lib/life.ts";
import { ensureRoutine } from "@/lib/rotina.ts";
import { luz } from "@/lib/luz.ts";
import { tomada } from "@/lib/tomada.ts";

// Marca um bloco da rotina como feito. Só aceita rotina/AAAA-MM-DD.md.
export async function toggleBlock(form: FormData) {
  const date = String(form.get("date"));
  const line = Number(form.get("line"));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isInteger(line) || line < 0) throw new Error("bloco inválido");
  toggleCheck(`rotina/${date}.md`, line);
  refresh();
}

// Botão "Gerar rotina" do Hoje: mesma rotina do automático das 05:30, sem esperar o horário.
export async function generateRoutine(form: FormData) {
  const date = String(form.get("date"));
  if (!isDate(date)) throw new Error("data inválida");
  ensureRoutine(date, true);
  refresh();
}

// Eventos do Google Agenda criados/editados pelo Jarvis. Devolve o erro pra janela mostrar (ou ok com a hora, pra fechar).
export type EventResult = { error?: string; at: number };
const HM = /^([01]\d|2[0-3]):[0-5]\d$/;

export async function saveEventAction(_: EventResult | null, form: FormData): Promise<EventResult> {
  try {
    const field = (k: string) => String(form.get(k) ?? "");
    const allDay = form.get("allDay") === "on";
    const input = { title: field("title").trim(), date: field("date"), start: field("start"), end: field("end"), allDay };
    if (!isDate(input.date) || (!allDay && (!HM.test(input.start) || !HM.test(input.end)))) throw new Error("data ou hora inválida");
    const eid = field("eid"), cal = field("cal");
    await saveEvent(input, eid ? { cal, eid, before: JSON.parse(field("before")) } : undefined);
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e), at: Date.now() };
  }
  refresh();
  return { at: Date.now() };
}

// Bloco da rotina arrastado na grade do Hoje: novo horário na mesma linha.
export async function moveBlock(date: string, line: number, start: string, end: string, expect: { start: string; text: string }): Promise<EventResult> {
  try {
    if (!isDate(date) || !Number.isInteger(line) || line < 0 || !HM.test(start) || !HM.test(end) || end <= start) throw new Error("horário inválido");
    if (!expect || !HM.test(String(expect.start)) || typeof expect.text !== "string") throw new Error("bloco inválido");
    setBlockTime(`rotina/${date}.md`, line, start, end, { start: expect.start, text: expect.text });
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e), at: Date.now() };
  }
  refresh();
  return { at: Date.now() };
}

export async function deleteEventAction(_: EventResult | null, form: FormData): Promise<EventResult> {
  try {
    const cal = String(form.get("cal") ?? ""), eid = String(form.get("eid") ?? "");
    if (!cal || !/^[\w-]+$/.test(eid)) throw new Error("evento inválido");
    await deleteEvent(cal, eid);
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e), at: Date.now() };
  }
  refresh();
  return { at: Date.now() };
}

// Lâmpada (notch do topo): todas as ações validam e devolvem o estado novo (null = sem resposta).
const num = (v: number, min: number, max: number) => { if (!Number.isFinite(v)) throw new Error("valor inválido"); return Math.min(max, Math.max(min, Math.round(v))); };
export const luzEstado = async () => luz("status");
export const toggleLuz = async () => luz("toggle");
export const luzBrilho = async (n: number) => luz("bright", num(n, 1, 100));
export const luzTemp = async (n: number) => luz("temp", num(n, 0, 100));
export const luzCor = async (h: number, s: number, v: number) => luz("color", num(h, 0, 359), num(s, 0, 100), num(v, 1, 100));
export const tomadaEstado = async () => tomada("status");
export const toggleTomada = async () => tomada("toggle");
export const luzModo = async (m: string) => { if (!["white", "colour", "scene"].includes(m)) throw new Error("modo inválido"); return luz("mode", m); };
