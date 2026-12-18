import { spawnSync } from "node:child_process";
import { basename, join } from "node:path";

export type ResultadoBaseline = { status: "sem-mudanca" | "comitado" | "falhou"; erro?: string };
type Opcoes = {
  script: string;
  tid?: string;
  rodar: (script: string, wt: string, json: string) => { status: number | null; stderr: string; error?: Error };
};
const ARQUIVO = "lib/rebranding-baseline.json";

export function ambienteGitIsolado(base: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  // O pre-commit de git commit -a herda um índice temporário; ele não pode vazar para a worktree da tarefa.
  const ambiente = { ...base };
  for (const nome of Object.keys(ambiente)) if (nome.startsWith("GIT_")) delete ambiente[nome];
  return ambiente;
}

export function baselineDaTarefa(wt: string, opts: Opcoes): ResultadoBaseline {
  const ambiente = ambienteGitIsolado();
  const git = (...args: string[]) => {
    const r = spawnSync("git", args, { cwd: wt, encoding: "utf8", env: ambiente });
    if (r.status !== 0) throw new Error(r.stderr || r.error?.message || `git ${args[0]} falhou`);
    return r.stdout;
  };
  try {
    const r = opts.rodar(opts.script, wt, join(wt, ARQUIVO));
    if (r.status !== 0) throw new Error(r.stderr || r.error?.message || `baseline saiu com status ${r.status}`);
    if (!git("status", "--porcelain", "--", ARQUIVO).trim()) return { status: "sem-mudanca" };
    git("add", "--", ARQUIVO);
    git("commit", "--no-verify", "-q", "--only", "-m", `flow ${opts.tid ?? basename(wt)}: baseline do rebranding`, "--", ARQUIVO);
    return { status: "comitado" };
  } catch (e) {
    let erro = e instanceof Error ? e.message : String(e);
    try {
      git("restore", "--staged", "--", ARQUIVO);
      git("checkout", "--", ARQUIVO);
    } catch (restauracao) {
      erro += `\nFalha ao restaurar baseline: ${String(restauracao)}`;
    }
    return { status: "falhou", erro: erro.slice(0, 2000) };
  }
}

// O baseline só pode criar um segundo commit se o dev tiver mudado algo.
export function aposDev<T extends ResultadoBaseline | Promise<ResultadoBaseline>>(wt: string, comitar: (wt: string) => boolean, baseline: (wt: string) => T): T | { status: "descartar" } {
  if (!comitar(wt)) return { status: "descartar" };
  return baseline(wt);
}
