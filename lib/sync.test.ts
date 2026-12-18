import { test } from "node:test";
import assert from "node:assert/strict";

process.env.JARVIS_DB = ":memory:";
const { forecastBillMonth } = await import("./sync.ts");

test("previsão da fatura vira mês ou usa o mapa", () => {
  for (const value of ["2026-11-10", "2026-11-10T00:00:00.000Z", "2026-11"]) {
    assert.equal(forecastBillMonth(value, "2026-12"), "2026-11");
  }
  assert.equal(forecastBillMonth(undefined, "2026-12"), "2026-12");
  assert.equal(forecastBillMonth("lixo", "2026-12"), "2026-12");
  assert.equal(forecastBillMonth("lixo", undefined), null);
  assert.equal(forecastBillMonth(undefined, undefined), null);
});
