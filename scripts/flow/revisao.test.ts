import { test } from "node:test";
import assert from "node:assert/strict";
import { revisarEmEtapas, type AchadoRegistrado } from "./revisao.ts";

const SHA = "a".repeat(40);
const P1 = { id: "lib/x.ts:sem-validacao", prioridade: "P1", descricao: "falta validar" };
const rodar = (achados: object[], extra: object = {}) => revisarEmEtapas({
  pedido: "p", diff: "diff", sha: SHA, atual: () => true,
  revisar: async () => ({ ok: true, texto: JSON.stringify(achados.length ? { veredito: "PROBLEMAS", achados } : { veredito: "OK", achados: [] }) }),
  ...extra,
});

test("P1 repetido entre rodadas é reincidente; o novo não é", async () => {
  const r1 = await rodar([P1], { rodada: 1 });
  assert.equal(r1.ok, false);
  assert.equal(r1.etapas[0].achados[0].reincidente, false);
  assert.equal(r1.historicoAchados.length, 1);
  const r2 = await rodar([P1], { rodada: 2, historicoAchados: r1.historicoAchados });
  assert.equal(r2.etapas[0].achados[0].reincidente, true);
  assert.match(r2.texto, /reincidente/);
  assert.equal(r2.historicoAchados[0].rodada, 1);
});

test("P1 resolvido sai da lista e é informado", async () => {
  const antes: AchadoRegistrado[] = [{ etapa: "conformidade", ...P1, prioridade: "P1", rodada: 1 }];
  const r = await rodar([], { rodada: 2, historicoAchados: antes });
  assert.equal(r.ok, true);
  assert.deepEqual(r.historicoAchados, []);
  assert.equal(r.resolvidos.length, 1);
  assert.match(r.texto, /Resolvido desde a rodada 1/);
});
