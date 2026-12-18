"use server";
import { refresh } from "next/cache";
import { db, upsert } from "@/lib/db.ts";
import { localDay } from "@/lib/format";

// Saldo dos cofrinhos digitado à mão: o Mercado Pago não manda isso pelo Open Finance.
// Fica na própria tabela investments (id "manual-…"), então já entra nos totais; o sync não mexe nele.
export async function saveCofrinhos(form: FormData) {
  const now = localDay();
  const entries = [...form.entries()].map(([k, v]) => [k, String(v)] as const);
  const newName = String(form.get("new_name") ?? "").trim();
  if (newName) entries.push([`c:${newName}`, String(form.get("new_value") ?? "") || "0"]);
  for (const [key, raw] of entries) {
    if (!key.startsWith("c:")) continue;
    const name = key.slice(2).trim();
    const v = String(raw).trim().replace(/\./g, "").replace(",", ".");
    const id = `manual-${name}`;
    if (!v) db.prepare("DELETE FROM investments WHERE id = ?").run(id);
    else if (Number.isFinite(Number(v)) && Number(v) >= 0)
      upsert("investments", [{ id, item_id: "manual", type: "COFRINHO", subtype: null, name, balance: Number(v), profit: null, date: now }]);
  }
  refresh();
}
