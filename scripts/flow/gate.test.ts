import { test } from "node:test";
import assert from "node:assert/strict";
import { aplicarQuarentena, arquivosFalhos, decidirRepeticao } from "./gate-quarentena.ts";

const q = { "lib/flaky.test.ts": { desde: "2026-11-01", motivo: "instável" } };
const saida = (...arqs: string[]) => arqs.map((a) => `not ok 1 - /wt/${a}\n`).join("");

test("falha só em teste da quarentena passa com aviso", () => {
  const r = aplicarQuarentena(saida("lib/flaky.test.ts"), q);
  assert.equal(r.ok, true);
  assert.match(r.aviso ?? "", /QUARENTENA/);
});
test("falha fora da quarentena (ou misturada) reprova", () => {
  assert.equal(aplicarQuarentena(saida("lib/outro.test.ts"), q).ok, false);
  assert.equal(aplicarQuarentena(saida("lib/flaky.test.ts", "lib/outro.test.ts"), q).ok, false);
  assert.equal(aplicarQuarentena("erro de tipos sem arquivo de teste", q).ok, false);
});
test("lê arquivos falhos no formato spec", () => {
  assert.deepEqual(arquivosFalhos("failing tests:\n\n/wt/lib/a.test.ts:10:1\n✖ nome (2ms)\n"), ["/wt/lib/a.test.ts"]);
});

const Q = "/wt/lib/flaky.test.ts";
const N = "/wt/lib/novo.test.ts";
const M = "/wt/lib/outro.test.ts";

test("repetição só com falha em quarentena aprova e registra o novo que passou", () => {
  assert.deepEqual(decidirRepeticao([Q, N], [Q], q), { ok: true, registrar: [N] });
});
test("repetição mantendo falha nova reprova e não registra instáveis", () => {
  assert.deepEqual(decidirRepeticao([Q, N], [Q, N], q), { ok: false, registrar: [] });
});
test("primeira rodada só em quarentena aprova sem repetição", () => {
  assert.deepEqual(decidirRepeticao([Q], null, q), { ok: true, registrar: [] });
});
test("novo que passa na repetição aprova e é registrado", () => {
  assert.deepEqual(decidirRepeticao([N], [], q), { ok: true, registrar: [N] });
});
test("arquivo diferente falhando na repetição reprova", () => {
  assert.deepEqual(decidirRepeticao([N], [M], q), { ok: false, registrar: [] });
});
test("falha sem arquivo identificado não recebe quarentena", () => {
  assert.deepEqual(decidirRepeticao([], null, q), { ok: false, registrar: [] });
  assert.equal(aplicarQuarentena("processo interrompido", q).ok, false);
});
