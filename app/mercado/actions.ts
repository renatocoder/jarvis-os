"use server";
import { refresh } from "next/cache";
import { toggleCheck } from "@/lib/vault.ts";
import { addItem, clearDone, FILE } from "@/lib/mercado.ts";

export async function addToList(form: FormData) {
  addItem(String(form.get("text") ?? ""), String(form.get("section") ?? ""));
  refresh();
}

// Só a lista de compras; manda o texto junto pra não marcar outro item se a nota mudou.
export async function toggleBought(form: FormData) {
  const line = Number(form.get("line"));
  const text = String(form.get("text") ?? "");
  if (!Number.isInteger(line) || line < 0 || !text) throw new Error("item inválido");
  toggleCheck(FILE, line, text);
  refresh();
}

export async function clearBought() {
  clearDone();
  refresh();
}
