// Fases do flow (gravadas por scripts/flow/flow.ts) e contas dos gráficos da aba /ia. Sem Node: o cliente também importa.
export type FaseReg = { fase: string; fornecedor: string; inicio: number; fim: number | null };
export type TipoFase = "preparando" | "especificação" | "dev" | "gate" | "revisão" | "correção";
export const TIPOS: TipoFase[] = ["preparando", "especificação", "dev", "gate", "revisão", "correção"];

// "preparando" e "correção (...)" têm tipo próprio; nada cai em dev por engano.
const REGEX: [TipoFase, RegExp][] = [
  ["preparando", /^preparando/i], ["especificação", /^especifica/i], ["dev", /^dev\b/i],
  ["gate", /^gate/i], ["revisão", /^revis/i], ["correção", /^corre/i],
];
export const tipoFase = (nome: string): TipoFase | null => REGEX.find(([, r]) => r.test(nome.trim()))?.[0] ?? null;

export type Segmento = { tipo: TipoFase; fornecedor: string; inicio: number; fim: number | null; dur: number };
// Fase em andamento (fim: null) conta até `agora`.
export function segmentos(fases: FaseReg[], agora: number): Segmento[] {
  return fases.flatMap((f) => {
    const tipo = tipoFase(f.fase);
    return tipo ? [{ tipo, fornecedor: f.fornecedor, inicio: f.inicio, fim: f.fim, dur: Math.max(0, (f.fim ?? agora) - f.inicio) }] : [];
  });
}
export const duracao = (fases: FaseReg[], agora: number) => segmentos(fases, agora).reduce((s, x) => s + x.dur, 0);
// Escala comum: todas as barras dividem pela maior duração (nunca pela da própria tarefa).
export const maiorDuracao = (tarefas: FaseReg[][], agora: number) => Math.max(1, ...tarefas.map((t) => duracao(t, agora)));

export type Etapa = "pedido" | "especificação" | "dev" | "gate" | "revisão" | "aprovação";
export const ETAPAS: Etapa[] = ["pedido", "especificação", "dev", "gate", "revisão", "aprovação"];
export const etapaDe = (nome: string): Etapa | null => {
  const t = tipoFase(nome);
  return t === "preparando" ? "pedido" : t === "correção" ? "dev" : t;
};

export type EstadoNo = "feito" | "ativo" | "futuro" | "falha";
export type No = { etapa: Etapa; estado: EstadoNo; fornecedor: string | null; dur: number | null };
export type Modo = "rodando" | "aprovacao" | "fim" | "falha";
// Estado de cada nó do pipeline. "L" = última fase registrada (a mais recente na lista).
// rodando: fase aberta (fim === null) fica ativa; entre fases (nenhuma aberta) tudo até L fica concluído.
// aprovacao: "aprovação" ativa, todos os anteriores concluídos. fim: tudo concluído.
// falha: o nó L (ou `falhaEm`) fica vermelho, antes dele concluído, depois futuro.
export function estadoNos(fases: FaseReg[], modo: Modo, agora: number, falhaEm?: Etapa): No[] {
  const regs = fases.flatMap((f) => { const e = etapaDe(f.fase); return e ? [{ e, f }] : []; });
  const ult = regs.length ? ETAPAS.indexOf(regs[regs.length - 1].e) : -1;
  const aberta = regs.length > 0 && regs[regs.length - 1].f.fim === null;
  const alvo = modo === "falha" ? (falhaEm ? ETAPAS.indexOf(falhaEm) : ult) : -1;
  return ETAPAS.map((etapa, k) => {
    const deste = regs.filter((r) => r.e === etapa).map((r) => r.f);
    const estado: EstadoNo =
      modo === "fim" ? "feito"
      : modo === "aprovacao" ? (k < ETAPAS.length - 1 ? "feito" : "ativo")
      : modo === "falha" ? (k < alvo ? "feito" : k === alvo ? "falha" : "futuro")
      : aberta && k === ult ? "ativo" : k <= ult ? "feito" : "futuro";
    return {
      etapa, estado,
      fornecedor: deste.length ? deste[deste.length - 1].fornecedor : null,
      dur: deste.length ? deste.reduce((s, f) => s + Math.max(0, (f.fim ?? agora) - f.inicio), 0) : null,
    };
  });
}
