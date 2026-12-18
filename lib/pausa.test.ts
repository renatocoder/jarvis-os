import { test } from "node:test";
import assert from "node:assert/strict";
import { sessaoDoDia } from "./pausa.ts";

test("sessão do dia, de segunda 05/10/2026 a domingo 11/10/2026", () => {
  const nomes = ["05", "06", "07", "08", "09", "10", "11"].map((d) => sessaoDoDia(`2026-10-${d}`).nome);
  assert.deepEqual(nomes, [
    "Foco Matinal",
    "Respiração Guiada",
    "Descompressão",
    "Atenção Plena",
    "Respiração Guiada",
    "Foco Matinal",
    "Descompressão",
  ]);
});
