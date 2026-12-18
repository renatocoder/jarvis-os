import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { agendaHoje, type ItemHoje } from "./hoje.ts";

const item = (inicio: string | null, extra: Partial<ItemHoje> = {}): ItemHoje => ({
  id: inicio ?? "dia", tipo: "evento", inicio, fim: null, titulo: "Item", feito: false, ref: "ref", ...extra,
});

test("17 itens: destaque, três próximos e treze restantes", () => {
  const itens = Array.from({ length: 17 }, (_, i) => item(`${String(i + 6).padStart(2, "0")}:00`, { fim: `${String(i + 7).padStart(2, "0")}:00` }));
  const r = agendaHoje(itens, "06:30");
  assert.equal(r.agora, itens[0]);
  assert.equal(r.proximos.length, 3);
  assert.equal(r.restantes, 13);
});
test("ordena entrada por horário sem alterar a lista", () => {
  const itens = [item("12:00"), item("10:00"), item("11:00"), item("09:00")];
  const r = agendaHoje(itens, "08:00");
  assert.equal(r.agora?.inicio, "09:00");
  assert.deepEqual(r.proximos.map((i) => i.inicio), ["10:00", "11:00", "12:00"]);
  assert.equal(itens[0].inicio, "12:00");
});
test("sem bloco em andamento destaca o próximo com hora", () => {
  assert.equal(agendaHoje([item(null), item("10:00")], "09:00").agora?.inicio, "10:00");
});
test("lista vazia", () => {
  assert.deepEqual(agendaHoje([], "09:00"), { agora: null, proximos: [], restantes: 0 });
});
test("prova mantém o tipo usado pelo selo e não recebe marcador", () => {
  const r = agendaHoje([item("08:00", { fim: "09:00" }), item("10:00", { tipo: "prova" })], "08:30");
  assert.equal(r.proximos[0].tipo, "prova");
  const page = readFileSync(new URL("../app/page.tsx", import.meta.url), "utf8");
  assert.match(page, /item.tipo === "prova"[^\n]*>Prova<\/span>/);
  assert.match(page, /item.tipo !== "rotina" && item.tipo !== "tarefa"\) return null/);
});
test("sem horário vai ao fim de próximos em ordem estável, nunca ao destaque", () => {
  const a = item(null, { id: "a" });
  const b = item(null, { id: "b" });
  const r = agendaHoje([a, item("10:00"), b, item("09:00")], "08:00");
  assert.equal(r.agora?.inicio, "09:00");
  assert.deepEqual(r.proximos.map((i) => i.id), ["10:00", "a", "b"]);
});
test("às 23h evento de dia inteiro não é Agora", () => {
  const evento = item(null);
  assert.deepEqual(agendaHoje([evento], "23:00"), { agora: null, proximos: [evento], restantes: 0 });
});
test("rotina feita continua atual até terminar", () => {
  const rotina = item("08:00", { tipo: "rotina", fim: "09:00", feito: true });
  assert.equal(agendaHoje([rotina], "08:30").agora, rotina);
  assert.equal(agendaHoje([rotina], "09:10").agora, null);
});
test("rotina sem fim termina na próxima rotina, não na tarefa intermediária", () => {
  const rotina = item("08:00", { tipo: "rotina" });
  assert.equal(agendaHoje([rotina, item("09:00", { tipo: "tarefa" }), item("10:00", { tipo: "rotina" })], "09:30").agora, rotina);
});
test("tarefas e provas abertas com horário passado continuam nos próximos e na contagem", () => {
  const tarefa = item("08:00", { tipo: "tarefa" });
  const prova = item("09:00", { tipo: "prova" });
  const tarefaComFim = item("10:00", { tipo: "tarefa", fim: "11:00" });
  const outraProva = item("11:00", { tipo: "prova" });
  const feita = item("07:00", { tipo: "tarefa", feito: true });
  const r = agendaHoje([outraProva, tarefaComFim, prova, tarefa, feita], "12:00");
  assert.equal(r.agora, null);
  assert.deepEqual(r.proximos, [tarefa, prova, tarefaComFim]);
  assert.equal(r.restantes, 1);
});
test("Hoje respeita as classes e cores da marca fora de Agora", () => {
  const page = readFileSync(new URL("../app/page.tsx", import.meta.url), "utf8");
  const semAgora = page.replace(/\{\/\* INICIO AGORA \*\/\}[\s\S]*?\{\/\* FIM AGORA \*\/\}/, "");
  const classes = semAgora.matchAll(/className=(?:"([^"]*)"|\{`([\s\S]*?)`\})/g);
  for (const match of classes) assert.ok(!(/rounded-/.test(match[1] ?? match[2]) && /\bborder\b/.test(match[1] ?? match[2])));
  assert.doesNotMatch(page, /bg-ink|#[0-9a-fA-F]{3,8}\b/);
});
