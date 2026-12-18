import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { envLimpo, FLOW_ROOT, history, lerJsonSeguro, runningFlows } from "./ia.ts";
import { tempoDe } from "./ia-fluxo.ts";

type Registro = Record<string, unknown>;
export type TarefaProjeto = { id: string; estado: string; resumo: string; idadeMin: number | null };
export type CommitProjeto = { sha: string; data: string; assunto: string };
export type GateProjeto = "ok" | "falhou" | "sem dado";

function instante(id: string, em: unknown, agora: number): number {
  if (em !== undefined && em !== null && em !== "") return typeof em === "string" ? Date.parse(em) : NaN;
  return tempoDe({ id: id.replace(/-[\da-f]+$/, "") }, agora);
}

export function idadeMin(id: string, em: unknown, agora = Date.now()): number | null {
  const inicio = instante(id, em, agora);
  return Number.isFinite(inicio) ? Math.max(0, Math.floor((agora - inicio) / 60000)) : null;
}

function unicos(registros: Registro[]): Registro[] {
  const vistos = new Set<string>();
  return registros.filter((r) => {
    if (typeof r.id !== "string" || vistos.has(r.id)) return false;
    vistos.add(r.id);
    return true;
  });
}

function recentes(registros: Registro[], agora: number): Registro[] {
  const data = (r: Registro) => {
    const t = instante(String(r.id), r.em, agora);
    return Number.isFinite(t) ? t : -Infinity;
  };
  return [...registros].sort((a, b) => data(a) === data(b) ? 0 : data(a) > data(b) ? -1 : 1);
}

export function statusGate(registros: Registro[], agora = Date.now()): GateProjeto {
  const ultimo = recentes(unicos(registros), agora)[0];
  return ultimo?.gateOk === true ? "ok" : ultimo?.gateOk === false ? "falhou" : "sem dado";
}

export function agruparPorProjeto(registros: Registro[], nomes: string[], agora = Date.now()) {
  const validos = unicos(registros.filter((r) => typeof r.id === "string" && typeof r.pedido === "string" && typeof r.resultado === "string"));
  return nomes.map((nome) => {
    // O Flow também assume jarvis nos registros anteriores ao campo projeto.
    const doProjeto = recentes(validos.filter((r) => (r.projeto ?? "jarvis") === nome), agora);
    const tarefas: TarefaProjeto[] = doProjeto.map((r) => ({
      id: r.id as string, estado: r.resultado as string, resumo: (r.pedido as string).slice(0, 80),
      idadeMin: idadeMin(r.id as string, r.em, agora),
    }));
    return { nome, tarefas, gate: statusGate(doProjeto, agora) };
  });
}

export function formatarCommit(saida: string): CommitProjeto | null {
  const m = /^([\da-f]{4,40})\|([^|]+)\|(.+)$/.exec(saida.trim());
  if (!m || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})$/.test(m[2]) || !Number.isFinite(Date.parse(m[2]))) return null;
  return { sha: m[1], data: m[2], assunto: m[3] };
}

// Só lê a fila: não calcula diff, não limpa marcadores e não depende do histórico.
export function lerRegistrosProjetos(root = FLOW_ROOT, agora = Date.now()): Registro[] {
  if (!existsSync(root)) return [];
  const pendentes = readdirSync(root).filter((f) => f.endsWith(".json") && !f.startsWith("rodando-")).sort().reverse().flatMap((f) => {
    try {
      const item = lerJsonSeguro(readFileSync(join(root, f), "utf8"));
      return item ? [{ ...item, id: f.slice(0, -5), resultado: "pendente" }] : [];
    } catch { return []; }
  });
  const rodando = runningFlows(root, agora, false).filter((r) => typeof r.tid === "string").map((r) => ({
    ...r, id: r.tid, resultado: "rodando", em: Number.isFinite(r.minutos) ? new Date(agora - r.minutos * 60000).toISOString() : undefined,
  }));
  let historico: Registro[] = [];
  try {
    const resultado = history(Number.MAX_SAFE_INTEGER, root);
    if (!resultado.erro) historico = resultado.itens;
  } catch { /* Histórico indisponível: mantém as tarefas rodando e pendentes. */ }
  return [...rodando, ...pendentes, ...historico];
}

const executar = promisify(execFile);
export async function ultimoCommit(dir: string): Promise<CommitProjeto | null> {
  try {
    const { stdout } = await executar("git", ["-C", dir, "log", "-1", "--format=%h|%cI|%s"], {
      encoding: "utf8", timeout: 5000, maxBuffer: 64 * 1024, env: envLimpo(),
    });
    return formatarCommit(stdout);
  } catch { return null; }
}

export async function projetosCentral(root = FLOW_ROOT, arquivo = join(process.cwd(), ["scripts", "flow", "projetos.json"].join("/")), agora = Date.now()) {
  let texto: string;
  try { texto = readFileSync(arquivo, "utf8"); } catch { return []; }
  const config = lerJsonSeguro(texto);
  if (!config) return [];
  const projetos = agruparPorProjeto(lerRegistrosProjetos(root, agora), Object.keys(config), agora);
  return Promise.all(projetos.map(async (projeto) => {
    try {
      const entrada = config[projeto.nome] as { dir?: unknown } | null;
      const dir = typeof entrada?.dir === "string" ? entrada.dir : "";
      const expandido = dir === "~" ? homedir() : dir.startsWith("~/") ? join(homedir(), dir.slice(2)) : dir;
      return { ...projeto, commit: expandido ? await ultimoCommit(expandido) : null };
    } catch { return { ...projeto, commit: null }; }
  }));
}
