import { execFile as execFileCb } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { promisify } from "node:util";

const execFile = promisify(execFileCb);
export const CACHE_PADRAO = join(homedir(), ".cache/jarvis-flow/gemini-limites.json");
export type GrupoGemini = { nome: "Gemini" | "Claude/GPT (agy)"; restantePct: number; renovaEm: number };
export type CacheGemini = { em: number; grupos: GrupoGemini[] };

export function parseUso(saida: string): GrupoGemini[] {
  const nomes: Record<string, GrupoGemini["nome"]> = { "Gemini Models": "Gemini", "Claude and GPT models": "Claude/GPT (agy)" };
  return saida.split(/\r?\n/).flatMap((linha) => {
    const [grupo, rotulo, percentual, iso, ...extra] = linha.split("\t");
    const nome = nomes[grupo];
    if (!nome || extra.length || !rotulo?.includes("Weekly Limit Remaining") || !/^\d{1,3}%$/.test(percentual ?? "")) return [];
    const restantePct = Number(percentual.slice(0, -1));
    const renovaEm = Date.parse(iso ?? "");
    return Number.isInteger(restantePct) && restantePct >= 0 && restantePct <= 100 && Number.isFinite(renovaEm) ? [{ nome, restantePct, renovaEm }] : [];
  });
}

export function lerCache(arquivo = CACHE_PADRAO): CacheGemini | null {
  try {
    const dado = JSON.parse(readFileSync(arquivo, "utf8"));
    return typeof dado.em === "number" && Number.isFinite(dado.em) && Array.isArray(dado.grupos) ? dado as CacheGemini : null;
  } catch { return null; }
}

export function gravarCache(arquivo: string, dado: CacheGemini): void {
  const dir = dirname(arquivo);
  mkdirSync(dir, { recursive: true });
  const temporario = join(dir, `.gemini-limites.${process.pid}.tmp`);
  writeFileSync(temporario, JSON.stringify(dado));
  renameSync(temporario, arquivo);
}

async function executarPadrao(timeout: number): Promise<string> {
  let dir: string | undefined;
  try {
    dir = mkdtempSync(join(tmpdir(), "agy-"));
    const resultado = await execFile(join(homedir(), ".local/bin/agy"), ["-p", "/usage"], { cwd: dir, timeout, maxBuffer: 1 << 20 });
    return resultado.stdout;
  } finally {
    if (dir) rmSync(dir, { recursive: true, force: true });
  }
}

export async function atualizar(executor?: () => Promise<string>, arquivo = CACHE_PADRAO, timeout = 30_000): Promise<boolean> {
  try {
    const saida = await (executor ? executor() : executarPadrao(timeout));
    const em = Date.now();
    const grupos = parseUso(saida);
    if (!grupos.length) return false;
    gravarCache(arquivo, { em, grupos });
    return true;
  } catch { return false; }
}

export const idadeMin = (cache: CacheGemini, agora = Date.now()) => Math.floor((agora - cache.em) / 60_000);
