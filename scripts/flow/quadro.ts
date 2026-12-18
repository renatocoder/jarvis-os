// Quadro das tarefas vivas do Flow: quem faz o quê e em quais arquivos, para uma tarefa não editar o que outra já mexeu.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { comTrava, gravarAtomico } from "./fila-arquivo.ts";

export type Entrada = { id: string; dev: string; area: string; pid: number; arquivos: string[] };
const RAIZ = join(homedir(), ".cache/jarvis-flow");
const arq = (raiz: string) => join(raiz, "quadro.json");
const ler = (raiz: string): Record<string, Entrada> => { try { return JSON.parse(readFileSync(arq(raiz), "utf8")); } catch { return {}; } };
const vivo = (pid: number) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code !== "ESRCH"; } };

function mexer(raiz: string, fn: (q: Record<string, Entrada>) => void) {
  comTrava(arq(raiz), () => {
    const q = ler(raiz);
    for (const [id, e] of Object.entries(q)) if (!vivo(e.pid)) delete q[id];
    fn(q);
    gravarAtomico(arq(raiz), JSON.stringify(q));
  });
}

export const registrar = (e: Omit<Entrada, "arquivos"> & { arquivos?: string[] }, raiz = RAIZ) =>
  mexer(raiz, (q) => { q[e.id] = { ...e, arquivos: e.arquivos ?? [] }; });

export function atualizarArquivos(id: string, wt: string, base: string, raiz = RAIZ) {
  const r = spawnSync("git", ["diff", "--name-only", `${base}...HEAD`], { cwd: wt, encoding: "utf8" });
  if (r.status !== 0) return;
  const arquivos = r.stdout.split("\n").filter(Boolean);
  mexer(raiz, (q) => { if (q[id]) q[id].arquivos = arquivos; });
}

export const remover = (id: string, raiz = RAIZ) => mexer(raiz, (q) => { delete q[id]; });

export function vivas(raiz = RAIZ): Entrada[] {
  let lista: Entrada[] = [];
  mexer(raiz, (q) => { lista = Object.values(q); });
  return lista;
}

export const areasEmUso = (raiz = RAIZ) => new Set(vivas(raiz).map((e) => e.area).filter(Boolean));

// Texto para o prompt do dev e da correção ("" se não há outra tarefa viva).
export function outras(id: string, raiz = RAIZ): string {
  const outras = vivas(raiz).filter((e) => e.id !== id);
  if (!outras.length) return "";
  const itens = outras.map((e) => `- ${e.id} (${e.dev}${e.area ? `, área ${e.area}` : ""}): ${e.arquivos.length ? e.arquivos.join(", ") : "ainda sem arquivos alterados"}`);
  return `OUTRAS TAREFAS EM ANDAMENTO (rodam em paralelo; seus arquivos entrarão na main antes ou depois da sua):\n${itens.join("\n")}\nNÃO edite os arquivos listados acima, em nenhuma hipótese.`;
}
