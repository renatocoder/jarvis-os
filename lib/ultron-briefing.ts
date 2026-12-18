import { limiteClaude, limiteCodex } from "./ia.ts";
import { listarDemos } from "./ultron-demos.ts";
import { tarefasUltron, type TarefaUltron } from "./ultron-flow.ts";
import type { Lead } from "./ultron-leads.ts";
import { lerUltron } from "./ultron.ts";

export type Alerta = { tipo: "follow_up" | "parada" | "bloqueada"; slug?: string; id?: string; texto: string };
type Cota = Partial<Record<"claude" | "codex", { h5?: number; d7?: number }>>;
type DadosBriefing = {
  ultron: ReturnType<typeof lerUltron>;
  leads: readonly Pick<Lead, "slug" | "eventos">[];
  tarefas: readonly TarefaUltron[];
};
type EntradaBriefing = DadosBriefing & { cota: Cota; agora: number };
const bloqueada = (tarefa: TarefaUltron) => /bloque|falh|não rodou|parad/i.test(tarefa.estado);

export function alertasPipeline({ ultron, leads, tarefas, agora }: DadosBriefing & { agora: number }): Alerta[] {
  const alertas: Alerta[] = [];
  for (const lead of leads) {
    const enviada = lead.eventos.reduce((ultimo, evento) => evento.tipo === "enviada" && Date.parse(evento.em) > ultimo ? Date.parse(evento.em) : ultimo, -Infinity);
    const teveRetorno = lead.eventos.some((evento) => evento.tipo !== "enviada" && Date.parse(evento.em) > enviada);
    if (Number.isFinite(enviada) && agora - enviada >= 3 * 86400000 && !teveRetorno) {
      alertas.push({ tipo: "follow_up", slug: lead.slug, texto: `${lead.slug}: envio sem follow-up há 3 dias ou mais.` });
    }
  }
  if (ultron.restantes < 4 && ultron.funil.vendas === 0) {
    alertas.push({ tipo: "parada", texto: ultron.estado === "parado" ? `plano parado · parada ${ultron.parada}.` : `Parada ${ultron.parada} em ${ultron.restantes} dias, sem venda.` });
  }
  for (const tarefa of tarefas.filter(bloqueada)) {
    alertas.push({ tipo: "bloqueada", id: tarefa.id, texto: `${tarefa.id}: tarefa bloqueada ou parada.` });
  }
  return alertas;
}

export function montarBriefing({ ultron, leads, tarefas, cota, agora }: EntradaBriefing) {
  const { leads: total, demos, contatados, respostas } = ultron.funil;
  const funil = { leads: total, demos, contatados, respostas };
  const travadas = tarefas.filter((t) => bloqueada(t) && t.idadeMin !== null && t.idadeMin > 720).map((t) => t.id);
  const cotaBaixa: string[] = [];
  for (const fornecedor of ["claude", "codex"] as const) {
    for (const janela of ["h5", "d7"] as const) {
      const usado = cota[fornecedor]?.[janela];
      if (usado !== undefined && Number.isFinite(usado) && usado >= 85 && usado <= 100) {
        cotaBaixa.push(`${fornecedor} ${janela === "h5" ? "5h" : "7d"} ${usado}%`);
      }
    }
  }
  const texto = [
    `Funil: ${total} leads · ${demos} demos · ${contatados} contatados · ${respostas} respostas.`,
    ultron.estado === "parado" ? `plano parado · parada ${ultron.parada}.` : `Parada ${ultron.parada}: ${ultron.restantes} dias restantes.`,
    `${travadas.length} tarefas bloqueadas ou paradas há mais de 12 h${travadas.length ? `: ${travadas.join(", ")}` : ""}.`,
    cotaBaixa.length ? `Cota baixa: ${cotaBaixa.join(" · ")}.` : "Cotas: sem alerta nas leituras disponíveis.",
  ];
  return { funil, restantes: ultron.restantes, parada: ultron.parada, travadas, cotaBaixa,
    alertas: alertasPipeline({ ultron, leads, tarefas, agora }), texto };
}

// As duas fontes de cota só leem arquivos locais. Erros mantêm a cota neutra.
// Página e API compartilham seu retrato para evitar releituras inconsistentes.
export function briefingUltron(agora = Date.now(), dados?: DadosBriefing) {
  const cota: Cota = { claude: {}, codex: {} };
  const percentual = (n: number) => Number.isFinite(n) && n >= 0 && n <= 100 ? n : undefined;
  try {
    const dado = limiteClaude(undefined, agora);
    if (dado.estado === "ok") for (const j of dado.janelas) cota.claude![j.chave === "five_hour" ? "h5" : "d7"] = percentual(j.usado);
  } catch { /* cota neutra: sem leitura */ }
  try {
    for (const j of limiteCodex()?.janelas ?? []) {
      const chave = j.minutos === 300 ? "h5" : j.minutos === 10080 ? "d7" : null;
      if (chave && j.renovaEm > agora) cota.codex![chave] = percentual(j.usado);
    }
  } catch { /* cota neutra: sem leitura */ }
  const retrato = dados ?? {
    ultron: lerUltron(new Date(agora).toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" }), { somenteLeitura: true }),
    leads: listarDemos().map(({ slug, eventos }) => ({ slug, eventos: eventos.map(({ tipo, em }) => ({ tipo, em })) })),
    tarefas: tarefasUltron(undefined, agora),
  };
  return montarBriefing({ ...retrato, cota, agora });
}
