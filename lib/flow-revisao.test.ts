import { test } from "node:test";
import assert from "node:assert/strict";
import { revisarEmEtapas, type EtapaRevisao, type P2Registrado } from "../scripts/flow/revisao.ts";

const sha = "a".repeat(40);
const diff = "diff --git a/lib/exemplo.ts b/lib/exemplo.ts\n+mudança";
const bom = { ok: true, texto: JSON.stringify({ veredito: "OK", achados: [] }) };
const problema = (id: string, prioridade = "P2", descricao = "Causa verificável") => ({
  ok: true, texto: JSON.stringify({ veredito: "PROBLEMAS", achados: [{ id, prioridade, descricao }] }),
});
const opcoes = { pedido: "Validar a entrada", sha, diff, atual: () => true };

test("conformidade precede qualidade e cada etapa mantém seu veredito", async () => {
  const chamadas: EtapaRevisao[] = [];
  const r = await revisarEmEtapas({ ...opcoes, especificacao: "Rejeitar entrada vazia",
    revisar: async (etapa, prompt) => {
      chamadas.push(etapa);
      assert.ok(prompt.includes(opcoes.pedido));
      assert.ok(prompt.includes("Rejeitar entrada vazia"));
      assert.ok(prompt.includes(sha));
      assert.ok(prompt.includes(diff));
      assert.ok(prompt.includes(etapa === "conformidade" ? "requisitos ausentes" : "bugs reais"));
      return bom;
    },
  });
  assert.deepEqual(chamadas, ["conformidade", "qualidade"]);
  assert.equal(r.ok, true);
  assert.match(r.texto, /^OK\nconformidade: OK\nqualidade: OK$/);
  assert.deepEqual(r.etapas.map((e) => [e.etapa, e.veredito, e.parecer]), [
    ["conformidade", "OK", "OK"], ["qualidade", "OK", "OK"],
  ]);
});

test("conformidade reprovada impede qualidade; qualidade reprovada impede aprovação", async () => {
  for (const falha of ["conformidade", "qualidade"]) {
    const chamadas: EtapaRevisao[] = [];
    const r = await revisarEmEtapas({ ...opcoes, revisar: async (etapa) => {
      chamadas.push(etapa);
      return etapa === falha ? problema("lib/exemplo.ts:entrada-sem-validacao", "P1") : bom;
    } });
    assert.equal(r.ok, false);
    assert.equal(r.etapas.at(-1)?.veredito, "PROBLEMAS");
    assert.equal(chamadas.length, falha === "conformidade" ? 1 : 2);
    if (falha === "conformidade") assert.match(r.texto, /qualidade: NÃO EXECUTADA/);
  }
});

test("P2 repetido entre rodadas não reabre e preserva o parecer original", async () => {
  const id = "lib/exemplo.ts:caso-limite";
  const primeira = await revisarEmEtapas({ ...opcoes, revisar: async (etapa) => etapa === "qualidade" ? problema(id) : bom });
  assert.equal(primeira.ok, true);
  assert.equal(primeira.historicoP2.length, 1);
  // Simula estado salvo/recarregado após correção ou rebase: SHA e redação podem mudar.
  const historicoP2: P2Registrado[] = JSON.parse(JSON.stringify(primeira.historicoP2));
  const segunda = await revisarEmEtapas({ ...opcoes, sha: "b".repeat(40), historicoP2,
    revisar: async (etapa, prompt) => {
      if (etapa === "qualidade") {
        assert.ok(prompt.includes(id));
        return problema(` ${id.toUpperCase()} `, "P2", "Outra redação, mesma causa em outra linha");
      }
      return bom;
    },
  });
  assert.equal(segunda.ok, true);
  assert.equal(segunda.etapas[1].parecer, "PROBLEMAS");
  assert.equal(segunda.etapas[1].veredito, "OK");
  assert.equal(segunda.etapas[1].achados[0].repetido, true);
  assert.match(segunda.texto, /repetido; não reabre/);
  assert.deepEqual(segunda.historicoP2, historicoP2);
});

test("P2 repetido de conformidade libera qualidade sem dispensá-la", async () => {
  const primeira = await revisarEmEtapas({ ...opcoes, revisar: async () => problema("lib/exemplo.ts:requisito") });
  const chamadas: EtapaRevisao[] = [];
  const r = await revisarEmEtapas({ ...opcoes, historicoP2: primeira.historicoP2, revisar: async (etapa) => {
    chamadas.push(etapa);
    return etapa === "conformidade" ? problema("lib/exemplo.ts:requisito") : problema("lib/exemplo.ts:bug", "P1");
  } });
  assert.deepEqual(chamadas, ["conformidade", "qualidade"]);
  assert.equal(r.etapas[0].veredito, "OK");
  assert.equal(r.ok, false);
});

test("histórico de P2 sobrevive a rodada sem achados e fica isolado por tarefa", async () => {
  const historicoP2: P2Registrado[] = [{ etapa: "qualidade", id: "lib/exemplo.ts:antigo", descricao: "Causa antiga" }];
  const limpa = await revisarEmEtapas({ ...opcoes, historicoP2, revisar: async () => bom });
  assert.equal(limpa.ok, true);
  assert.deepEqual(limpa.historicoP2, historicoP2);
  const revisar = async (etapa: EtapaRevisao) => etapa === "qualidade" ? problema("lib/exemplo.ts:antigo") : bom;
  const retomada = await revisarEmEtapas({ ...opcoes, historicoP2: limpa.historicoP2, revisar });
  const outraTarefa = await revisarEmEtapas({ ...opcoes, revisar });
  assert.equal(retomada.ok, true);
  assert.equal(retomada.etapas[1].achados[0].repetido, true);
  assert.equal(outraTarefa.ok, true);
  assert.equal(outraTarefa.etapas[1].achados[0].repetido, false);
});

test("só P2 novo => OK, informativo e registrado; P1 => PROBLEMAS", async () => {
  const r = await revisarEmEtapas({ ...opcoes, revisar: async (etapa) => etapa === "conformidade" ? bom : problema("lib/exemplo.ts:detalhe") });
  assert.equal(r.ok, true);
  assert.match(r.texto, /^OK\n/);
  assert.match(r.texto, /\[P2\] lib\/exemplo.ts:detalhe.*informativo; não bloqueia/);
  assert.deepEqual(r.historicoP2.map((a) => a.id), ["lib/exemplo.ts:detalhe"]);
  const p1 = await revisarEmEtapas({ ...opcoes, revisar: async (etapa) => etapa === "conformidade" ? bom : problema("lib/exemplo.ts:detalhe", "P1") });
  assert.equal(p1.ok, false);
  assert.match(p1.texto, /^PROBLEMAS\n/);
});

test("P2 obrigatório pelo pedido bloqueia; P0/P1 repetidos continuam bloqueando", async () => {
  const historicoP2: P2Registrado[] = [{ etapa: "qualidade", id: "lib/exemplo.ts:antigo", descricao: "Causa antiga" }];
  const obrigatorio = { ok: true, texto: JSON.stringify({ veredito: "PROBLEMAS", achados: [
    { id: "lib/exemplo.ts:exigido", prioridade: "P2", descricao: "Exigido no pedido", obrigatorio: true },
  ] }) };
  const o = await revisarEmEtapas({ ...opcoes, historicoP2, revisar: async (etapa) => etapa === "conformidade" ? bom : obrigatorio });
  assert.equal(o.ok, false);
  for (const prioridade of ["P0", "P1"]) {
    const r = await revisarEmEtapas({ ...opcoes, historicoP2, revisar: async (etapa) => etapa === "conformidade" ? bom : problema("lib/exemplo.ts:antigo", prioridade) });
    assert.equal(r.ok, false);
    assert.equal(r.etapas[1].achados[0].repetido, false);
  }
  const mistura = await revisarEmEtapas({ ...opcoes, historicoP2, revisar: async (etapa) => etapa === "conformidade" ? bom : {
    ok: true, texto: JSON.stringify({ veredito: "PROBLEMAS", achados: [
      { id: "lib/exemplo.ts:antigo", prioridade: "P2", descricao: "Causa antiga" },
      { id: "lib/exemplo.ts:novo", prioridade: "P2", descricao: "Causa nova" },
    ] }),
  } });
  assert.equal(mistura.ok, true);
  assert.deepEqual(mistura.etapas[1].achados.map((a) => a.repetido), [true, false]);
  assert.equal(historicoP2.length, 1); // O histórico recebido não é alterado.
});

test("parecer ausente, contraditório, inválido ou subprocesso falho nunca aprova", async () => {
  const invalidos = ["", "OK", "{}", "null", '{"veredito":"OK","achados":[{}]}',
    '{"veredito":"PROBLEMAS","achados":[]}',
    JSON.stringify({ veredito: "PROBLEMAS", achados: [{ id: "x", prioridade: "P3", descricao: "bug" }] }),
    JSON.stringify({ veredito: "PROBLEMAS", achados: [{ id: " ", prioridade: "P2", descricao: "bug" }] }),
    JSON.stringify({ veredito: "PROBLEMAS", achados: [
      { id: "x", prioridade: "P2", descricao: "bug" }, { id: " X ", prioridade: "P2", descricao: "outro" },
    ] }),
  ];
  for (const resposta of [...invalidos.map((texto) => ({ ok: true, texto })), { ...bom, ok: false }]) {
    const r = await revisarEmEtapas({ ...opcoes, revisar: async (etapa) => etapa === "conformidade" ? bom : resposta });
    assert.equal(r.ok, false);
    assert.equal(r.etapas[1].veredito, "FALHOU");
    assert.deepEqual(r.historicoP2, []);
  }
  const r = await revisarEmEtapas({ ...opcoes, revisar: async () => { throw new Error("timeout"); } });
  assert.equal(r.ok, false);
  assert.equal(r.etapas[0].veredito, "FALHOU");
});

test("HEAD alterado antes, entre ou durante as etapas invalida a rodada e seus P2", async () => {
  for (const mudarNaConsulta of [1, 2, 3, 4]) {
    let consultas = 0;
    const r = await revisarEmEtapas({ ...opcoes, atual: () => ++consultas < mudarNaConsulta,
      revisar: async (etapa) => etapa === "conformidade" ? bom : problema("lib/exemplo.ts:bug"),
    });
    assert.equal(r.ok, false);
    assert.match(r.texto, /HEAD mudou/);
    assert.deepEqual(r.historicoP2, []);
  }
});

test("diff vazio ou excessivo e HEAD inválido bloqueiam antes de chamar o revisor", async () => {
  for (const patch of [{ diff: "" }, { diff: "x".repeat(150001) }, { sha: "" }]) {
    const r = await revisarEmEtapas({ ...opcoes, ...patch, revisar: async () => assert.fail("não deve chamar revisor") });
    assert.equal(r.ok, false);
    assert.deepEqual(r.etapas, []);
  }
});
