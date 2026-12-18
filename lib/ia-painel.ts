import type { Etapa, Modo } from "./ia-fases.ts";

export type Coluna = "fila" | "andamento" | "aprovacao" | "bloqueadas" | "aprovadas" | "recusadas";
export type ColunaKanban = { id: Coluna; rotulo: string; tarefas: CartaoTarefa[] };
export type CartaoTarefa = { id: string; nivel: string; dev: string; pedido: string };
export type TarefaRodando = { dev: string; pedido: string; fases?: { fornecedor: string; fim: number | null }[] | null; tid?: string };
type EstadoPendente = { gateOk?: boolean; revisaoOk?: boolean; nivel?: string; bloqueio?: string; automatico?: boolean };
export type TarefaPendente = EstadoPendente & { id: string; pedido: string; nivel: string; dev: string; fases?: unknown[] };
export type TarefaHistorico = { id: string; resultado: string; pedido: string; nivel: string; dev: string; bloqueio?: string };
export type SessaoAgente = { state: string };

// Na execução automática, validações ainda podem ser refeitas; o bloqueio explícito encerra a espera.
export function estadoTarefaPendente(t: EstadoPendente): { modo: Modo; falhaEm?: Etapa } {
  const falhaEm = t.gateOk === false ? "gate" : t.nivel !== "P" && t.revisaoOk === false ? "revisão" : "aprovação";
  if (t.bloqueio) return { modo: "falha", falhaEm };
  if (t.automatico) return { modo: "rodando" };
  if (t.gateOk === false || (t.nivel !== "P" && t.revisaoOk === false)) return { modo: "falha", falhaEm };
  return { modo: "aprovacao" };
}

export function colunaTarefa(t: { origem: "rodando"; fases?: { fornecedor: string; fim: number | null }[] | null } | ({ origem: "task"; fases?: unknown[] } & EstadoPendente) | { origem: "historico"; resultado: string; bloqueio?: string }): Coluna {
  if (t.origem === "rodando") return t.fases?.length ? "andamento" : "fila";
  if (t.origem === "task") {
    const { modo } = estadoTarefaPendente(t);
    return modo === "falha" ? "bloqueadas" : modo === "rodando" ? "andamento" : "aprovacao";
  }
  if (t.resultado === "recusada") return "recusadas";
  if (t.bloqueio || /não publicada|falhou|não rodou|bloque/i.test(t.resultado)) return "bloqueadas";
  return t.resultado.startsWith("aprovada") ? "aprovadas" : "bloqueadas";
}

const rotulos: Record<Coluna, string> = {
  fila: "Na fila", andamento: "Em andamento", aprovacao: "Aguardando aprovação", bloqueadas: "Bloqueadas ou com falha", aprovadas: "Aprovadas", recusadas: "Recusadas",
};
const cortar = (pedido: string) => pedido.length > 80 ? `${pedido.slice(0, 80)}…` : pedido;

export function montarKanban(running: TarefaRodando[], tasks: TarefaPendente[], hist: TarefaHistorico[]): ColunaKanban[] {
  const colunas = Object.keys(rotulos) as Coluna[];
  const saida = new Map(colunas.map((id) => [id, { id, rotulo: rotulos[id], tarefas: [] as CartaoTarefa[] }]));
  const idsAtivos = new Set([...tasks.map((t) => t.id), ...running.map((r) => r.tid ?? r.dev)]);
  const vistos = new Set<string>();
  const inserir = (coluna: Coluna, tarefa: CartaoTarefa) => saida.get(coluna)!.tarefas.push({ ...tarefa, pedido: cortar(tarefa.pedido) });
  for (const r of running) inserir(colunaTarefa({ origem: "rodando", fases: r.fases }), { id: r.tid ?? r.dev, nivel: "—", dev: r.dev, pedido: r.pedido });
  for (const t of tasks) inserir(colunaTarefa({ ...t, origem: "task" }), { id: t.id, nivel: t.nivel, dev: t.dev, pedido: t.pedido });
  for (const h of hist) {
    if (idsAtivos.has(h.id) || vistos.has(h.id)) continue;
    vistos.add(h.id);
    inserir(colunaTarefa({ ...h, origem: "historico" }), { id: h.id, nivel: h.nivel, dev: h.dev, pedido: h.pedido });
  }
  return colunas.map((id) => saida.get(id)!);
}

export type StatusAgente = "Trabalhando" | "Esperando" | "Precisa de você" | "Parado";
export function corPonto(estado: StatusAgente): string {
  if (estado === "Precisa de você") return "var(--c-accent)";
  if (estado === "Trabalhando") return "var(--c-up)";
  if (estado === "Esperando") return "var(--c-muted)";
  return "color-mix(in srgb, var(--c-muted) 55%, transparent)";
}
export function statusAgente(nome: "claude" | "codex" | "gemini", running: TarefaRodando[], tasks: TarefaPendente[], sessoes: SessaoAgente[]): StatusAgente {
  if (tasks.some((t) => t.dev === nome) || (nome === "claude" && sessoes.some((s) => s.state === "waiting"))) return "Precisa de você";
  if (running.some((r) => r.dev === nome || r.fases?.some((f) => f.fim === null && f.fornecedor === nome))) return "Trabalhando";
  if (nome === "claude" && sessoes.length > 0) return "Esperando";
  return "Parado";
}
