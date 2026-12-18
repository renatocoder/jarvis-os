import { test } from "node:test";
import assert from "node:assert/strict";
import { calcularStatus, migrar, registrarEvento, validarEvento, type EventoLead } from "./ultron-leads.ts";
import { ErroUltron } from "./ultron.ts";

const em = "2026-11-03T12:00:00.000Z";
const enviada: EventoLead = { tipo: "enviada", em };
const respondeu: EventoLead = { tipo: "respondeu", em: "2026-11-03T13:00:00.000Z" };

test("status usa a ordem cronológica sem modificar os eventos", () => {
  assert.equal(calcularStatus([]), "sem contato");
  assert.equal(calcularStatus([enviada, respondeu]), "respondeu");
  const foraDeOrdem = Object.freeze([respondeu, enviada]);
  assert.equal(calcularStatus(foraDeOrdem), "respondeu");
  assert.deepEqual(foraDeOrdem, [respondeu, enviada]);
});

test("valida tipo, UTC, calendário, nota e allowlist de chaves", () => {
  assert.deepEqual(validarEvento({ ...enviada, nota: "  <b>texto puro</b>  " }), { ...enviada, nota: "<b>texto puro</b>" });
  assert.deepEqual(validarEvento({ tipo: "enviada", em: "2026-11-03T12:00:00Z" }), enviada);
  for (const entrada of [
    null, [], { ...enviada, tipo: "desconhecido" }, { ...enviada, extra: true },
    ...["inválido", "2026-02-30T12:00:00Z", "2026-11-03", "2026-11-03T12:00:00-03:00", "2026-11-03T24:00:00Z"].map((em) => ({ ...enviada, em })),
    ...["a".repeat(281), "linha\nnova", "\ttexto", "texto\u0000", "texto\u007f", "texto\u0085", 123, null].map((nota) => ({ ...enviada, nota })),
  ]) assert.throws(() => validarEvento(entrada), ErroUltron);
});

test("migração descarta campos extras e preserva etapa e instante antigos", () => {
  assert.deepEqual(migrar([{ slug: "demo-ficticia", status: "venda", em, extra: "descartar" }]), [
    { slug: "demo-ficticia", status: "venda", em, eventos: [] },
  ]);
  for (const entrada of [{}, [{ slug: "../demo", status: "gerada", em }], [{ slug: "demo", status: "outra", em }]]) {
    assert.throws(() => migrar(entrada), ErroUltron);
  }
});

test("registro é puro, preserva etapa e deduplica antes do bloqueio terminal", () => {
  const leads = migrar([{ slug: "demo-ficticia", status: "venda", em }]);
  const antes = structuredClone(leads);
  Object.freeze(leads[0].eventos); Object.freeze(leads[0]); Object.freeze(leads);
  const resultado = registrarEvento(leads, "demo-ficticia", enviada, "pedido-1");
  assert.equal(resultado.repetido, false);
  assert.deepEqual(leads, antes);
  assert.equal(resultado.leads[0].status, "venda");
  assert.equal(resultado.leads[0].em, em);
  assert.deepEqual(resultado.leads[0].eventos, [enviada]);
  assert.throws(() => registrarEvento(leads, "../demo", enviada), ErroUltron);
  assert.throws(() => registrarEvento(leads, "demo-ficticia", enviada, "id inválido"), ErroUltron);
  const parar: EventoLead = { tipo: "parar", em: respondeu.em };
  const parado = registrarEvento(resultado.leads, "demo-ficticia", parar, "pedido-2");
  assert.equal(calcularStatus(parado.leads[0].eventos), "parar");
  const repetido = registrarEvento(parado.leads, "demo-ficticia", parar, "pedido-2");
  assert.equal(repetido.repetido, true);
  assert.deepEqual(repetido.leads, parado.leads);
  assert.throws(() => registrarEvento(parado.leads, "demo-ficticia", { tipo: "follow_up", em: "2026-11-03T14:00:00Z" }), ErroUltron);
  assert.throws(() => calcularStatus([parar, { tipo: "follow_up", em: "2026-11-03T14:00:00Z" }]), ErroUltron);
});

test("limita a 200 eventos cronológicos e aos 20 últimos reqIds por lead", () => {
  let leads = registrarEvento([], "demo-ficticia", enviada, "pedido-0").leads;
  for (let i = 1; i <= 200; i++) {
    leads = registrarEvento(leads, "demo-ficticia", { tipo: "follow_up", em: new Date(Date.parse(em) + i * 1000).toISOString() }, `pedido-${i}`).leads;
  }
  assert.equal(leads[0].eventos.length, 200);
  assert.equal(leads[0].eventos[0].em, "2026-11-03T12:00:01.000Z");
  assert.equal(leads[0].reqIds?.length, 20);
  assert.equal(leads[0].reqIds?.[0], "pedido-181");
  assert.equal(registrarEvento(leads, "demo-ficticia", enviada, "pedido-200").repetido, true);
  const outro = registrarEvento(leads, "outra-demo", enviada, "pedido-200");
  assert.equal(outro.repetido, false);
  assert.equal(outro.leads[1].eventos.length, 1);
  const antigo = registrarEvento(leads, "demo-ficticia", { tipo: "enviada", em: "2026-11-02T12:00:00Z" });
  assert.deepEqual(antigo.leads[0].eventos, leads[0].eventos);
});
