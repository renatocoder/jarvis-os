import { test } from "node:test";
import assert from "node:assert/strict";
import { alertasPipeline, montarBriefing } from "./ultron-briefing.ts";
import type { Lead, TipoEvento } from "./ultron-leads.ts";
import type { TarefaUltron } from "./ultron-flow.ts";

const agora = Date.parse("2026-11-13T12:00:00Z");
const dia = 86400000;
const ultron = {
  dia: 12, prazo: 14, restantes: 3, parada: "2026-11-16", estado: "atenção", meta_demos: 5,
  funil: { leads: 8, demos: 5, contatados: 4, respostas: 2, vendas: 0, receita: 0 },
};
const base = () => ({ ultron: structuredClone(ultron), leads: [] as Lead[], tarefas: [] as TarefaUltron[], cota: {}, agora });
const evento = (tipo: TipoEvento, idade: number) => ({ tipo, em: new Date(agora - idade).toISOString() });
const lead = (eventos: Lead["eventos"], slug = "demo-teste"): Lead => ({ slug, eventos, status: "gerada", em: new Date(agora).toISOString() });
const tarefa = (id: string, estado: string, idadeMin: number | null): TarefaUltron => ({ id, estado, idadeMin, projeto: "ultron-lp", resumo: "PEDIDO_PRIVADO" });

test("briefing usa o funil e o prazo da nota, inclusive com zero leads", () => {
  const entrada = base();
  entrada.ultron.parada = "2027-02-03";
  entrada.ultron.restantes = 9;
  const briefing = montarBriefing(entrada);
  assert.deepEqual(briefing.funil, { leads: 8, demos: 5, contatados: 4, respostas: 2 });
  assert.equal(briefing.restantes, 9);
  assert.equal(briefing.parada, "2027-02-03");
  assert.ok(briefing.texto.some((linha) => linha.includes("2027-02-03") && linha.includes("9")));
  entrada.ultron.funil = { leads: 0, demos: 0, contatados: 0, respostas: 0, vendas: 0, receita: 0 };
  const vazio = montarBriefing(entrada);
  assert.deepEqual(vazio.funil, { leads: 0, demos: 0, contatados: 0, respostas: 0 });
  assert.doesNotMatch(JSON.stringify(vazio), /NaN|Infinity/);
});

test("follow-up começa exatamente em três dias e usa o último envio por data", () => {
  const casos: { eventos: Lead["eventos"]; alerta: boolean }[] = [
    { eventos: [evento("enviada", 3 * dia - 60000)], alerta: false },
    { eventos: [evento("enviada", 3 * dia)], alerta: true },
    ...(["follow_up", "respondeu", "parar"] as const).map((tipo) => ({ eventos: [evento("enviada", 5 * dia), evento(tipo, dia)], alerta: false })),
    { eventos: [], alerta: false },
    { eventos: [evento("follow_up", dia)], alerta: false },
    { eventos: [evento("enviada", dia), evento("enviada", 5 * dia)], alerta: false },
    { eventos: [evento("enviada", 3 * dia), evento("follow_up", 4 * dia), evento("enviada", 5 * dia)], alerta: true },
  ];
  for (const caso of casos) {
    const alertas = alertasPipeline({ ...base(), leads: [lead(caso.eventos)] }).filter((a) => a.tipo === "follow_up");
    assert.equal(alertas.length, caso.alerta ? 1 : 0, JSON.stringify(caso.eventos));
    if (caso.alerta) assert.deepEqual(alertas[0], { tipo: "follow_up", slug: "demo-teste", texto: "demo-teste: envio sem follow-up há 3 dias ou mais." });
  }
});

test("parada alerta abaixo de quatro dias, sem venda, e identifica plano parado", () => {
  const entrada = base();
  entrada.ultron.restantes = 4;
  assert.equal(alertasPipeline(entrada).some((a) => a.tipo === "parada"), false);
  entrada.ultron.restantes = 3;
  assert.equal(alertasPipeline(entrada).some((a) => a.tipo === "parada"), true);
  entrada.ultron.funil.vendas = 1;
  assert.equal(alertasPipeline(entrada).some((a) => a.tipo === "parada"), false);
  entrada.ultron.funil.vendas = 0;
  entrada.ultron.estado = "parado";
  entrada.ultron.restantes = 0;
  assert.match(alertasPipeline(entrada).find((a) => a.tipo === "parada")!.texto, /plano parado/);
  assert.ok(montarBriefing(entrada).texto.some((linha) => linha.includes("plano parado")));
});

test("travadas exigem mais de 720 minutos e estado bloqueado ou parado", () => {
  const entrada = { ...base(), tarefas: [
    tarefa("limite", "bloqueada", 720), tarefa("antiga", "bloqueada", 721),
    tarefa("ativa", "rodando", 2000), tarefa("sem-idade", "bloqueada", null),
    tarefa("falha", "falhou", 721), tarefa("nao-rodou", "não rodou", 721), tarefa("parada", "parada", 721),
  ] };
  const briefing = montarBriefing(entrada);
  assert.deepEqual(briefing.travadas, ["antiga", "falha", "nao-rodou", "parada"]);
  assert.deepEqual(briefing.alertas.filter((a) => a.tipo === "bloqueada").map((a) => a.id), ["limite", "antiga", "sem-idade", "falha", "nao-rodou", "parada"]);
});

test("cota baixa começa em 85% nas duas janelas e nos dois fornecedores", () => {
  assert.deepEqual(montarBriefing({ ...base(), cota: { claude: { h5: 84 } } }).cotaBaixa, []);
  assert.deepEqual(montarBriefing({ ...base(), cota: { claude: { h5: 85 }, codex: { d7: 90 } } }).cotaBaixa, ["claude 5h 85%", "codex 7d 90%"]);
  assert.deepEqual(montarBriefing({ ...base(), cota: { claude: { d7: 88 }, codex: { h5: 99 } } }).cotaBaixa, ["claude 7d 88%", "codex 5h 99%"]);
  assert.deepEqual(montarBriefing(base()).cotaBaixa, []);
  assert.deepEqual(montarBriefing({ ...base(), cota: { claude: { h5: NaN, d7: Infinity }, codex: { h5: 101 } } }).cotaBaixa, []);
});

test("briefing só expõe contagens, slugs e ids; preserva todas as entradas", () => {
  const pessoal = { ...lead([{ ...evento("enviada", 5 * dia), nota: "NOTA_PRIVADA" }]), nome: "NOME_PRIVADO", whatsapp: "61999999999", marca: { titulo: "MARCA_PRIVADA" } };
  const entrada = { ...base(), leads: [pessoal], tarefas: [tarefa("tarefa-123", "bloqueada PEDIDO_NO_ESTADO", 721)], cota: { claude: { h5: 88 } } };
  const antes = structuredClone(entrada);
  const briefing = montarBriefing(entrada);
  assert.deepEqual(entrada, antes);
  const json = JSON.stringify(briefing);
  assert.doesNotMatch(json, /NOTA_PRIVADA|NOME_PRIVADO|61999999999|MARCA_PRIVADA|PEDIDO_PRIVADO|PEDIDO_NO_ESTADO/);
  assert.match(json, /demo-teste/);
  assert.match(json, /tarefa-123/);
  assert.ok(briefing.texto.some((linha) => linha.includes("claude 5h 88%")));
});
