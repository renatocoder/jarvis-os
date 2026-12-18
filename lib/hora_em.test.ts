import { test } from "node:test";
import assert from "node:assert/strict";
import { FUSOS, horaEm, lugarDoPedido } from "./ferramentas/hora_em.ts";

test("hora em outro lugar reconhece só nomes da tabela e remove sufixos temporais", () => {
  for (const pedido of [
    "que horas são no Japão?", "que horas são no Japão agora", "que horas são no Japão hoje",
    "que horas são em Tóquio agora", "que hora é a do Japão agora hoje aí aqui já?",
    "Que horas são em o Japão?",
  ]) assert.deepEqual(lugarDoPedido(pedido), { nome: "Tóquio", tz: "Asia/Tokyo" }, pedido);
  for (const [pedido, nome, tz] of [
    ["que horas são em Lisboa", "Lisboa", "Europe/Lisbon"],
    ["que horas são em Nova York", "Nova York", "America/New_York"],
    ["que horas são em Paris", "Paris", "Europe/Paris"],
    ["que dia é em Sydney", "Sydney", "Australia/Sydney"],
    ["que horas são na Cidade do México", "Cidade do México", "America/Mexico_City"],
  ]) assert.deepEqual(lugarDoPedido(pedido), { nome, tz }, pedido);
});

test("agenda, música e hora local não viram lugares desconhecidos", () => {
  for (const pedido of [
    "que horas são aí?", "que horas são aqui?", "que horas são?", "que horas são agora",
    "que horas são em aí?", "que horas são em aqui agora?",
    "que horas é minha aula da faculdade", "que horas é o jogo do Flamengo",
    "que dia é a prova de cálculo", "passa a hora da música", "como está o tempo no Japão?",
    "que hora é em Narnia", "que horas é no Narnia", "que horas de Narnia",
  ]) assert.equal(lugarDoPedido(pedido), null, pedido);
  for (const pedido of ["que horas são em Narnia", "que horas são no Narnia agora", "que dia é na Narnia hoje"]) {
    assert.deepEqual(lugarDoPedido(pedido), { desconhecido: "narnia" });
  }
});

test("horaEm usa o fuso IANA, inclusive horário de verão e mudança do dia", () => {
  assert.equal(horaEm("Asia/Tokyo", "Tóquio", new Date("2026-11-01T12:00:00Z")), "Em Tóquio são 21:00 de domingo, 1 de nov.");
  assert.match(horaEm("Europe/Lisbon", "Lisboa", new Date("2026-07-15T12:00:00Z")), /são 13:00/);
  assert.match(horaEm("Europe/Lisbon", "Lisboa", new Date("2026-01-15T12:00:00Z")), /são 12:00/);
  assert.equal(horaEm("Asia/Tokyo", "Tóquio", new Date("2026-11-01T23:30:00Z")), "Em Tóquio são 08:30 de segunda-feira, 2 de nov.");
  for (const { tz } of Object.values(FUSOS)) assert.doesNotThrow(() => horaEm(tz, "Teste"));
});
