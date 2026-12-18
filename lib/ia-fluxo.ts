// Fluxo de agentes em nós (aba /ia): transforma uma tarefa do flow em nós e setas. Puro, sem Node: o cliente também importa.
import { tipoFase, type FaseReg, type Modo } from "./ia-fases.ts";

export type FaseFluxo = "especificação" | "pesquisa" | "dev" | "gate" | "revisão" | "correção" | "aprovação";
export type EstadoFluxo = "pendente" | "rodando" | "ok" | "falhou" | "pulado";
export type NoFluxo = { id: FaseFluxo; rotulo: string; fornecedor: string; inicial: string; dur: number | null; estado: EstadoFluxo; aria: string };
export type SetaFluxo = { de: FaseFluxo; para: FaseFluxo; estado: "parada" | "rodando" | "feita"; laco: boolean };
export type Fluxo = { nos: NoFluxo[]; setas: SetaFluxo[] };

export type TarefaFluxo = {
  id: string; pedido: string; dev: string; rodando: boolean; modo: Modo; fases: FaseReg[];
  gateOk?: boolean; revisaoOk?: boolean; em?: string;
};
export type EntradaFluxo = Pick<TarefaFluxo, "fases" | "modo"> & Partial<Pick<TarefaFluxo, "dev" | "gateOk" | "revisaoOk">>;

const ORDEM: FaseFluxo[] = ["especificação", "pesquisa", "dev", "gate", "revisão", "correção", "aprovação"];
const OPCIONAIS = new Set<FaseFluxo>(["especificação", "pesquisa", "revisão", "correção"]);
const TEXTO: Record<EstadoFluxo, string> = { pendente: "pendente", rodando: "em andamento", ok: "concluído", falhou: "falhou", pulado: "pulado" };
const INICIAL: Record<string, string> = { claude: "C", codex: "X", gemini: "G", local: "L", voce: "V" };

// "pesquisa (Gemini)" não é um TipoFase do gráfico de barras; o resto reaproveita tipoFase. Nunca devolve um TipoFase fora de FaseFluxo.
function faseDe(nome: string): FaseFluxo | null {
  if (/^pesquisa/i.test(nome.trim())) return "pesquisa";
  const t = tipoFase(nome);
  return t === "especificação" || t === "dev" || t === "gate" || t === "revisão" || t === "correção" ? t : null;
}

export function formatarDur(ms: number): string {
  const s = Math.round(ms / 1000);
  return s >= 60 ? `${Math.floor(s / 60)}m${String(s % 60).padStart(2, "0")}` : `${s}s`;
}

export function montarFluxo(e: EntradaFluxo, agora: number): Fluxo {
  const regs = e.fases.flatMap((f) => { const id = faseDe(f.fase); return id ? [{ id, f }] : []; });
  const ids = ORDEM.filter((id) => id !== "correção" || regs.some((r) => r.id === "correção"));
  const dev = e.dev ?? "claude";
  const outro = dev === "codex" ? "claude" : "codex";
  const ultimo = regs.length ? ids.indexOf(regs[regs.length - 1].id) : -1;
  const encerrada = e.modo !== "rodando";
  const gateFalhou = encerrada && e.gateOk === false && regs.some((r) => r.id === "gate");
  const revFalhou = encerrada && !gateFalhou && e.gateOk !== false && e.revisaoOk === false && regs.length > 0;
  const iGate = ids.indexOf("gate");

  const estadoDe = (id: FaseFluxo, k: number): EstadoFluxo => {
    if (!regs.length) return "pendente";
    if (id === "aprovação") {
      if (gateFalhou || revFalhou) return "pendente";
      return e.modo === "aprovacao" ? "rodando" : e.modo === "fim" ? "ok" : e.modo === "falha" ? "falhou" : "pendente";
    }
    if (id === "gate" && gateFalhou) return "falhou";
    if (id === "revisão" && revFalhou) return "falhou";
    const deste = regs.filter((r) => r.id === id);
    if (deste.length) {
      const aberta = deste[deste.length - 1].f.fim === null;
      return !aberta ? "ok" : e.modo === "rodando" ? "rodando" : e.modo === "falha" ? "falhou" : "ok";
    }
    if (gateFalhou && k > iGate) return "pendente";
    if (OPCIONAIS.has(id) && (encerrada || k < ultimo)) return "pulado";
    return "pendente";
  };

  const nos: NoFluxo[] = ids.map((id, k) => {
    const deste = regs.filter((r) => r.id === id).map((r) => r.f);
    const estado = estadoDe(id, k);
    const fornecedor = deste.length ? deste[deste.length - 1].fornecedor
      : id === "especificação" ? "claude" : id === "pesquisa" ? "gemini" : id === "dev" || id === "correção" ? dev
      : id === "revisão" ? outro : id === "gate" ? "local" : "voce";
    const dur = deste.length ? deste.reduce((s, f) => s + Math.max(0, (f.fim ?? agora) - f.inicio), 0) : null;
    const texto = id === "aprovação" && estado === "rodando" ? "aguardando você" : TEXTO[estado];
    return { id, rotulo: id, fornecedor, inicial: INICIAL[fornecedor] ?? fornecedor.slice(0, 1).toUpperCase(), dur, estado, aria: `${id}: ${texto}` };
  });

  const por = (id: FaseFluxo) => nos.find((n) => n.id === id)!;
  const setas: SetaFluxo[] = nos.slice(0, -1).map((n, k) => {
    const prox = nos[k + 1];
    const estado = prox.estado === "rodando" && e.modo === "rodando" ? "rodando" : n.estado === "ok" && prox.estado !== "pendente" ? "feita" : "parada";
    return { de: n.id, para: prox.id, estado, laco: false };
  });
  if (ids.includes("correção")) setas.push({ de: "correção", para: "gate", estado: por("correção").estado === "ok" ? "feita" : "parada", laco: true });
  return { nos, setas };
}

// Tempo real do registro: `em` (ISO) ou o id `tMMDDHHMMSS` / `xMMDDHHMMSS` (Brasília, sem ano: usa o ano de `ref`). NaN se não der.
export function tempoDe(r: { id: string; em?: string }, ref = Date.now()): number {
  const iso = r.em ? Date.parse(r.em) : NaN;
  if (Number.isFinite(iso)) return iso;
  const m = /^[a-z](\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(r.id);
  if (!m) return NaN;
  const [mes, dia, h, mi, s] = m.slice(1).map(Number);
  const ano = new Date(ref).getUTCFullYear();
  const t = Date.UTC(ano, mes - 1, dia, h + 3, mi, s);
  return t > ref + 864e5 ? Date.UTC(ano - 1, mes - 1, dia, h + 3, mi, s) : t;
}

// Mais recentes primeiro, por data real (nunca pela string do id). Sem data vai para o fim.
export function ordenarRecentes<T extends { id: string; em?: string }>(regs: T[], ref = Date.now()): T[] {
  const chave = (r: T) => { const t = tempoDe(r, ref); return Number.isFinite(t) ? t : -Infinity; };
  return regs.map((r, i) => ({ r, i, t: chave(r) })).sort((a, b) => (b.t === a.t ? a.i - b.i : b.t > a.t ? 1 : -1)).map((x) => x.r);
}

// Faixas visíveis: todas as rodando; sem nenhuma rodando, a escolhida no seletor (ou a mais recente). `recentes` já vem ordenada.
export function faixasVisiveis(recentes: TarefaFluxo[], escolhida?: string): { faixas: TarefaFluxo[]; seletor: TarefaFluxo[] } {
  const rodando = recentes.filter((t) => t.rodando);
  const seletor = recentes.slice(0, 5);
  if (rodando.length) return { faixas: rodando, seletor };
  const alvo = recentes.find((t) => t.id === escolhida) ?? recentes[0];
  return { faixas: alvo ? [alvo] : [], seletor };
}
