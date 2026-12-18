import { pensarOuNada, validarEntrada, type EntradaCerebro, type Provedor, type Tool } from "./cerebro.ts";
import type { ChatMsg } from "./chat-limits.ts";
import { chaveChamada } from "./chat-execucao.ts";
import type { criarExecucoes } from "./execucoes.ts";

type Deps = {
  config: string | undefined;
  provedor: () => Provedor;
  pedido: string;
  historico: ChatMsg[];
  resumos: () => { summaryForAI: string; lifeSummary: string };
  timeoutMs?: number;
  signal?: AbortSignal;
  voz?: boolean;
};

export const PROMPT_VOZ = "Responda por voz em português do Brasil, em até duas frases curtas, tratando o usuário por senhor. Sem listas nem markdown. Para ações, use as ferramentas e nunca afirme sucesso antes do resultado.";

export function respostaVoz(texto: string): string {
  return texto.trim().split(/(?<=[.!?…])\s+/).slice(0, 2).join(" ");
}

type Acoes = {
  tools: Tool[];
  reqId: string;
  registros: ReturnType<typeof criarExecucoes>;
  prepare: (nome: string, args: unknown) => unknown;
  execute: (nome: string, args: unknown, ctx?: { reqId?: string }) => Promise<string>;
  maxPassos?: number;
  timeoutTotalMs?: number;
};
type Resultado = ({ texto: string } | { fallback: true }) & { executadas: Map<string, string> };

const CONFIRMACOES = new Set([
  "Tarefa criada.", "Tarefa concluída.", "Prazo atualizado.", "Evento criado na Agenda.",
  "Item na lista.", "Esse item já está na lista.", "Sessão registrada.", "Hábito atualizado.",
  "Anotado.", "Ação concluída.", "Ação falhou.",
]);

// Valida o retorno inteiro antes de qualquer corte. Conteúdo novo do vault não ganha
// autorização só por vir de uma ferramenta: fora dos resumos, só confirmações e contagens Ultron.
function filtrarResultado(nome: string, msg: string, entrada: EntradaCerebro): string {
  try {
    validarEntrada({ pedido: "Resultado da ação", historico: [], tools: [], resultados: [{ nome, texto: msg }] });
    // Formato fechado: nunca autoriza texto livre da nota nem dados pessoais de leads.
    if ((nome === "ultron_registrar" || nome === "ultron_status") && /^(?:Já registrado\. )?Dia -?\d+ de \d+, \d+ leads, \d+ demos, \d+ contatados, \d+ respostas, \d+ vendas, receita R\$\u00a0\d{1,3}(?:\.\d{3})*,\d{2}; (?:falta 1 dia|faltam \d+ dias) para a parada \(\d{4}-\d{2}-\d{2}\)(?:; estado: parado)?\.$/.test(msg)) return msg;
    if (CONFIRMACOES.has(msg) || [entrada.summaryForAI, entrada.lifeSummary].some((resumo) => resumo?.includes(msg))) return msg;
  } catch { /* Referências privadas, extrato bruto e excesso de texto viram só status. */ }
  return "Ação concluída.";
}

async function rodarCerebro(deps: Deps, acoes?: Acoes): Promise<Resultado> {
  const executadas = new Map<string, string>();
  const fallback: Resultado = { fallback: true, executadas };
  if (deps.config !== "cli") return fallback;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let abortar: (() => void) | undefined;
  let encerrado = false;
  let resultado: Resultado = fallback;
  try {
    const timeout = acoes?.timeoutTotalMs ?? deps.timeoutMs ?? 45_000;
    const passos = acoes?.maxPassos ?? 4;
    if (!Number.isSafeInteger(timeout) || timeout <= 0 || !Number.isSafeInteger(passos) || passos <= 0 || deps.signal?.aborted) {
      throw new Error("Limite inválido ou pedido cancelado.");
    }
    const fim = performance.now() + Math.min(timeout, 45_000);
    const ativo = () => !encerrado && !deps.signal?.aborted && performance.now() < fim;
    const cancelada = new Promise<Resultado>((resolve) => {
      abortar = () => { encerrado = true; resolve(fallback); };
      timer = setTimeout(abortar, Math.ceil(fim - performance.now()));
      deps.signal?.addEventListener("abort", abortar, { once: true });
    });
    const rodar = async (): Promise<Resultado> => {
      const { summaryForAI, lifeSummary } = deps.voz ? { summaryForAI: "", lifeSummary: "" } : deps.resumos();
      const entrada: EntradaCerebro = {
        pedido: deps.voz ? `${PROMPT_VOZ}\nPedido: ${deps.pedido}` : deps.pedido,
        historico: deps.historico.slice(-6).map(({ role, content }) => ({ role, content })),
        summaryForAI, lifeSummary,
        tools: acoes?.tools ?? [],
      };
      const provedor = deps.provedor();
      const resultados: NonNullable<EntradaCerebro["resultados"]> = [];
      for (let passo = 0; passo < Math.min(passos, 4); passo++) {
        if (!ativo()) return fallback;
        const saida = await pensarOuNada(provedor, {
          ...entrada, ...(resultados.length ? { resultados } : {}),
        }, { timeoutMs: Math.max(1, Math.ceil(fim - performance.now())), signal: deps.signal });
        if (!ativo() || !saida) return fallback;
        if (saida.tipo === "responder") return { texto: saida.texto, executadas };
        if (saida.tipo === "esclarecer") return { texto: saida.pergunta, executadas };
        if (!acoes) return fallback;
        const { nome, args } = saida;
        const chave = chaveChamada({ name: nome, args });
        let msg = executadas.get(chave);
        if (msg === undefined) {
          const id = `${acoes.reqId}:c${passo}`;
          const reserva = acoes.registros.reservar(id, "acao");
          if (!reserva.nova) {
            executadas.set(chave, reserva.registro.msg);
            if (reserva.registro.status !== "succeeded") return fallback;
            msg = reserva.registro.msg;
          } else {
            let iniciou = false;
            try {
              acoes.prepare(nome, args);
              if (!ativo()) throw new Error("Pedido cancelado.");
              iniciou = true;
              // Uma ação pendente ou ambígua também bloqueia repetição no Ollama.
              executadas.set(chave, reserva.registro.msg);
              msg = await acoes.execute(nome, args, { reqId: id });
              executadas.set(chave, msg);
              acoes.registros.concluir(id, "acao", "succeeded", msg);
            } catch {
              const falha = "Ação falhou. O efeito pode ter ocorrido; não vou repetir automaticamente.";
              if (iniciou) executadas.set(chave, falha);
              acoes.registros.concluir(id, "acao", "failed", falha);
              return fallback;
            }
          }
        }
        if (!ativo()) return fallback;
        resultados.push({ nome, texto: filtrarResultado(nome, msg, entrada) });
      }
      return fallback;
    };
    resultado = await Promise.race([rodar(), cancelada]);
  } catch { /* Falhas de contexto, validação, registro e provedor usam a reserva local. */ }
  finally {
    encerrado = true;
    clearTimeout(timer);
    if (abortar) deps.signal?.removeEventListener("abort", abortar);
  }
  if ("fallback" in resultado) console.warn("[cerebro] fallback: resposta indisponível");
  return resultado;
}

export function agirComCerebro(deps: Deps & Acoes): Promise<Resultado> {
  return rodarCerebro(deps, deps);
}

export async function responderComCerebro(deps: Deps): Promise<{ texto: string } | null> {
  const resultado = await rodarCerebro(deps);
  return "texto" in resultado ? { texto: resultado.texto } : null;
}
