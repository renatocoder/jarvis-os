import assert from "node:assert/strict";
import { test } from "node:test";
import { integrarAutomatico, type DependenciasAutonomo, type EstadoAutonomo } from "./autonomo.ts";
import { integrarAutomaticoAoVivo } from "./autonomo-vivo.ts";

const A = "a".repeat(40), B = "b".repeat(40), C = "c".repeat(40), D = "d".repeat(40);
function preparar(caso: string) {
  const t: EstadoAutonomo = { base: A, ramoBase: "refs/heads/main", gateOk: true, revisaoOk: true, gateSha: B, revisaoSha: B };
  const eventos: unknown[] = [];
  let head = B, principal = caso === "sem rebase" ? A : C;
  const d: DependenciasAutonomo = {
    head: () => head, principal: () => principal, ramo: () => "refs/heads/main", limpo: () => true, ancestral: () => true,
    rebase: () => { eventos.push("rebase"); head = D; return true; },
    validar: () => {
      eventos.push("validar");
      if (caso === "exceção") throw new Error("gate falhou");
      if (caso === "movimento") principal = B;
      if (caso === "head mudou") head = B;
      return { gateOk: caso !== "gate novo falhou", gateSha: caso === "prova velha" ? B : D, revisaoOk: true, revisaoSha: D };
    },
    merge: (sha) => { eventos.push(["merge", sha]); return caso !== "merge falhou"; },
    salvar: (estado) => { eventos.push({ ...estado }); },
  };
  if (caso === "repetida") t.automaticoTentado = true;
  if (caso === "gate antigo") t.gateSha = A;
  if (caso === "revisão antiga") t.revisaoSha = A;
  if (caso === "sem revisão") t.revisaoOk = false;
  if (caso === "sujo") d.limpo = () => false;
  if (caso === "branch errada") d.ramo = () => "refs/heads/outra";
  if (caso === "base divergiu") d.ancestral = () => false;
  if (caso === "conflito") d.rebase = () => { eventos.push("rebase"); return false; };
  return { t, d, eventos };
}

test("integração ao vivo preserva decisões, estados duráveis e ordem da versão síncrona", async () => {
  for (const caso of ["sem rebase", "rebase", "repetida", "gate antigo", "revisão antiga", "sem revisão", "sujo", "branch errada", "base divergiu", "conflito", "gate novo falhou", "prova velha", "movimento", "head mudou", "merge falhou", "exceção"]) {
    const sincrono = preparar(caso), vivo = preparar(caso);
    const esperado = integrarAutomatico(sincrono.t, sincrono.d);
    const resultado = await integrarAutomaticoAoVivo(vivo.t, { ...vivo.d, validar: async (...args) => {
      await Promise.resolve();
      return vivo.d.validar(...args);
    } });
    assert.deepEqual(resultado, esperado, caso);
    assert.deepEqual(vivo.t, sincrono.t, caso);
    assert.deepEqual(vivo.eventos, sincrono.eventos, caso);
    assert.equal((await integrarAutomaticoAoVivo(vivo.t, { ...vivo.d, validar: async (...args) => vivo.d.validar(...args) })).integrado, false, caso);
  }
});

test("durante a espera, provas antigas estão invalidadas e nenhum merge acontece", async () => {
  const { t, d, eventos } = preparar("rebase");
  await integrarAutomaticoAoVivo(t, { ...d, validar: async (...args) => {
    await Promise.resolve();
    assert.equal(t.automaticoTentado, true);
    assert.equal(t.gateOk, false);
    assert.equal(t.revisaoOk, false);
    assert.equal(t.gateSha, undefined);
    assert.equal(t.revisaoSha, undefined);
    assert.ok(!eventos.some((e) => Array.isArray(e) && e[0] === "merge"));
    return d.validar(...args);
  } });
});
