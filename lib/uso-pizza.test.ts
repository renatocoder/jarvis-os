import assert from "node:assert/strict";
import { test } from "node:test";
import { fatiasUso } from "./uso-pizza.ts";

test("fatiasUso aplica limiar 80%, clamp, total 100 e aria-label", () => {
  const baixo = fatiasUso({ rotulo: "Gemini · 7 d", usadoPct: 79, renovaTexto: "25/10 19:30" });
  assert.equal(baixo.alerta, false);
  assert.equal(baixo.fatias[0].cor, "var(--c-accent)");
  const alto = fatiasUso({ rotulo: "Gemini · 7 d", usadoPct: 80, renovaTexto: "25/10 19:30" });
  assert.equal(alto.alerta, true);
  assert.equal(alto.fatias[0].cor, "var(--c-down)");
  assert.equal(alto.fatias[1].cor, "var(--c-muted)");
  assert.equal(alto.fatias.reduce((n, f) => n + f.valor, 0), 100);
  assert.equal(alto.ariaLabel, "Gemini · 7 d: 80% usado, renova 25/10 19:30");
  assert.deepEqual(fatiasUso({ rotulo: "x", usadoPct: -5, renovaTexto: "agora" }).fatias.map((f) => f.valor), [0, 100]);
  assert.deepEqual(fatiasUso({ rotulo: "x", usadoPct: 130, renovaTexto: "agora" }).fatias.map((f) => f.valor), [100, 0]);
  const fracionado = fatiasUso({ rotulo: "Claude · 5 h", usadoPct: 45.3, renovaTexto: "25/10 19:30" });
  assert.equal(fracionado.pct, 45);
  assert.deepEqual(fracionado.fatias.map((f) => f.valor), [45, 55]);
  assert.equal(fracionado.ariaLabel, "Claude · 5 h: 45% usado, renova 25/10 19:30");
});
