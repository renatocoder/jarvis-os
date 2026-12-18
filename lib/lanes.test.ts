// npm test — itens sobrepostos dividem a largura (grade de horas do calendário).
import { test } from "node:test";
import assert from "node:assert/strict";
import { lanes } from "./life.ts";

test("sobrepostos dividem a largura; separados ocupam tudo", () => {
  const r = lanes([{ s: 600, e: 660 }, { s: 630, e: 700 }, { s: 640, e: 650 }, { s: 720, e: 780 }]);
  assert.deepEqual(r.map((x) => [x.s, x.col, x.n]), [[600, 0, 3], [630, 1, 3], [640, 2, 3], [720, 0, 1]]);
  // A coluna que liberou é reaproveitada dentro do mesmo grupo.
  assert.deepEqual(lanes([{ s: 0, e: 100 }, { s: 10, e: 20 }, { s: 30, e: 40 }]).map((x) => [x.col, x.n]), [[0, 2], [1, 2], [1, 2]]);
});
