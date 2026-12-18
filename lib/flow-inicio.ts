import { spawn } from "node:child_process";
import { closeSync, mkdirSync, openSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { UUID } from "./execucoes.ts";

// Palavras que a CLI do Flow trata como comando quando vêm sozinhas no primeiro argumento.
export const COMANDOS_RESERVADOS = ["aprovar", "recusar", "publicar", "limpar"];

export function validarPedidoFlow(pedido: string, nivel: string, dev: string, projeto: string, projetos: string[]) {
  const normalizado = pedido.trim();
  if (COMANDOS_RESERVADOS.includes(normalizado.toLowerCase())) throw new Error("Pedido do Flow inválido: descreva a tarefa, não use um comando reservado.");
  if (normalizado.length < 5 || normalizado.length > 1500 || normalizado.includes("\0") || !projetos.includes(projeto)
    || !/^(auto|[PMG])$/.test(nivel) || !/^(auto|claude|codex)$/.test(dev)) throw new Error("Pedido do Flow inválido.");
  return normalizado;
}

export async function iniciarFlow(pedido: string, nivel: string, dev: string, projeto: string, op: {
  root: string; cli: string; env: NodeJS.ProcessEnv; projetos: string[]; reqId?: string; automatico?: boolean;
}, deps = { spawn, mkdirSync, openSync, closeSync }): Promise<{ encaminhado: boolean; id: string }> {
  const id = op.reqId ?? randomUUID();
  pedido = validarPedidoFlow(pedido, nivel, dev, projeto, op.projetos);
  if (!UUID.test(id)) throw new Error("Identificador inválido.");
  let log: number | undefined;
  try {
    deps.mkdirSync(join(op.root, "logs"), { recursive: true, mode: 0o700 });
    log = deps.openSync(join(op.root, "logs", `${id}.log`), "a", 0o600);
    const processo = deps.spawn(process.execPath, [op.cli, pedido, "--projeto", projeto, "--nivel", nivel, "--dev", dev,
      "--req-id", id, ...(op.automatico ? ["--automatico"] : [])],
    { cwd: process.cwd(), detached: true, stdio: ["ignore", log, log], env: op.env, shell: false });
    return await new Promise((resolve) => {
      processo.once("error", () => resolve({ encaminhado: false, id }));
      processo.once("spawn", () => { processo.unref(); resolve({ encaminhado: true, id }); });
    });
  } catch { return { encaminhado: false, id }; }
  finally { if (log !== undefined) deps.closeSync(log); }
}
