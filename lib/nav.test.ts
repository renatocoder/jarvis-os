import assert from "node:assert/strict";
import test from "node:test";
import { ativo, CELULAR, FINANCE, MAIS, MAIS_CELULAR, maisAtivo, PRINCIPAL, seloAvisos } from "./nav.ts";

test("menu: principal tem as oito áreas na ordem pedida", () => {
  assert.deepEqual(PRINCIPAL.map((item) => item.rotulo), [
    "Hoje", "Tarefas", "Faculdade", "Trabalho", "Saúde", "Dinheiro", "Estudos", "Email",
  ]);
});

test("menu: Mais agrupa seis entradas e Jarvis abre o chat sem rota", () => {
  assert.deepEqual(MAIS.map((item) => item.rotulo), ["Ultron", "Projetos", "IA", "Grafo", "Avisos", "Jarvis"]);
  const jarvis = MAIS.find((item) => item.rotulo === "Jarvis");
  assert.equal(jarvis?.acao, "chat");
  assert.equal("href" in jarvis!, false);
});

test("menu: os grupos não se repetem e preservam todas as rotas anteriores", () => {
  const entradas = [...PRINCIPAL, ...MAIS];
  assert.equal(entradas.length, 14);
  assert.equal(new Set(entradas.map((item) => item.rotulo)).size, 14);
  assert.deepEqual(entradas.flatMap((item) => "href" in item ? [item.href] : []).sort(), [
    "/", "/tarefas", "/faculdade", "/trabalho", "/ultron", "/projetos", "/email",
    "/saude", "/financeiro", "/estudos", "/ia", "/grafo", "/avisos",
  ].sort());
});

test("menu: celular tem cinco abas e cada entrada aparece uma única vez", () => {
  assert.deepEqual(CELULAR.map((item) => item.rotulo), ["Hoje", "Tarefas", "Faculdade", "Dinheiro", "Saúde"]);
  assert.ok(CELULAR.every((aba) => PRINCIPAL.some((item) => item.href === aba.href)));
  assert.deepEqual(MAIS_CELULAR.slice(0, 3).map((item) => item.rotulo), ["Trabalho", "Estudos", "Email"]);
  assert.deepEqual(MAIS_CELULAR.slice(3), MAIS);
  const entradas = [...CELULAR, ...MAIS_CELULAR].map((item) => item.rotulo);
  assert.equal(new Set(entradas).size, entradas.length);
  assert.deepEqual(entradas.sort(), [...PRINCIPAL, ...MAIS].map((item) => item.rotulo).sort());
});

test("menu: ativo reconhece a raiz, subrotas e o limite do segmento", () => {
  assert.equal(ativo("/", "/"), true);
  assert.equal(ativo("/tarefas", "/"), false);
  assert.equal(ativo("/tarefas", "/tarefas"), true);
  assert.equal(ativo("/financeiro/extrato", "/financeiro"), true);
  assert.equal(ativo("/financeiro-extra", "/financeiro"), false);
});

test("menu: Mais fica ativo apenas nas rotas do seu grupo", () => {
  for (const rota of ["/ultron", "/projetos/x", "/grafo", "/ia/x", "/avisos"]) {
    assert.equal(maisAtivo(rota), true, rota);
  }
  for (const rota of ["/", "/saude", "/trabalho", "/estudos", "/email", "/grafo-extra"]) {
    assert.equal(maisAtivo(rota), false, rota);
  }
});

test("menu: selo de avisos esconde zero e limita a contagem a 9+", () => {
  for (const [n, selo] of [[0, ""], [3, "3"], [9, "9"], [10, "9+"]] as const) {
    assert.equal(seloAvisos(n), selo);
  }
});

test("menu: submenu financeiro preserva os destinos", () => {
  assert.deepEqual(FINANCE, [
    ["/financeiro", "Visão geral"], ["/financeiro/extrato", "Extrato"],
    ["/financeiro/cartoes", "Cartões"], ["/financeiro/investimentos", "Investimentos"],
  ]);
});
