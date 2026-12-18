"use server";
import { refresh } from "next/cache";
import { read, setField, setSectionLine } from "@/lib/vault.ts";
import { ensureDay, formatSets, isHabit, load } from "@/lib/saude.ts";
import { isDate } from "@/lib/life.ts";

const date = (form: FormData) => {
  const d = String(form.get("date") ?? "");
  if (!isDate(d)) throw new Error("data inválida");
  return d;
};

// Alterna o hábito marcado à mão (os que a rotina marca sozinha se desmarcam no bloco do Hoje).
export async function toggleHabit(form: FormData) {
  const d = date(form), key = String(form.get("key"));
  if (!isHabit(key)) throw new Error("hábito inválido");
  const file = ensureDay(d);
  setField(file, key, load().get(d)?.data[key] === "true" ? "false" : "true");
  refresh();
}

export async function setWeight(form: FormData) {
  const d = date(form);
  const kg = Number(String(form.get("kg") ?? "").replace(",", "."));
  if (!(kg >= 30 && kg <= 250)) return;
  setField(ensureDay(d), "peso", String(Math.round(kg * 10) / 10));
  refresh();
}

// Séries de um exercício (todas): grava "- Exercício: 100x6, 90x8" na seção de treino do dia. Sem série válida apaga a linha.
export type SetsResult = { error?: string; at: number };
export async function saveSets(_: SetsResult | null, form: FormData): Promise<SetsResult> {
  try {
    const d = date(form);
    const exercise = String(form.get("exercise") ?? "").trim();
    const workout = String(form.get("workout") ?? "").trim().slice(0, 40);
    if (!exercise || exercise.length > 60 || /[:\n#]/.test(exercise)) throw new Error("exercício inválido");
    const kg = form.getAll("kg").map((x) => Number(String(x).replace(",", ".")));
    const reps = form.getAll("reps").map(Number);
    const sets = kg.map((k, i) => ({ kg: k, reps: reps[i] })).filter((x) => x.kg >= 0 && x.kg <= 1000 && Number.isInteger(x.reps) && x.reps > 0 && x.reps <= 100);
    const file = ensureDay(d);
    // A seção ganha o nome do treino na primeira série; depois casa pelo começo ("## Treino").
    const heading = /\n## Treino/.test(read(file) ?? "") ? "Treino" : `Treino${workout ? ` — ${workout}` : ""}`;
    setSectionLine(file, heading, exercise, formatSets(sets));
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e), at: Date.now() };
  }
  refresh();
  return { at: Date.now() };
}
