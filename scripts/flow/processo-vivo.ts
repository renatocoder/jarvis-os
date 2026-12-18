import { spawn, type SpawnOptions } from "node:child_process";
import { criarLogVivo } from "./log-vivo.ts";

export const LIMITE_SAIDA = 64 << 20;
type Opcoes = SpawnOptions & { maxBuffer?: number; logDir?: string };

export async function shAoVivo(tid: string, fase: string, cmd: string, args: string[], o: Opcoes = {}): Promise<{ status: number | null; stdout: string; stderr: string; error?: Error }> {
  const { timeout, maxBuffer = LIMITE_SAIDA, logDir, ...opcoes } = o;
  const log = criarLogVivo(tid, fase, logDir);
  let stdout = "", stderr = "", bytes = 0;
  let error: Error | undefined;
  return new Promise((resolve) => {
    try {
      const filho = spawn(cmd, args, { ...opcoes, shell: false, stdio: ["ignore", "pipe", "pipe"] });
      filho.stdout?.setEncoding("utf8");
      filho.stderr?.setEncoding("utf8");
      const receber = (texto: string, canal: "stdout" | "stderr") => {
        if (error) return;
        const dados = Buffer.from(texto);
        const cabe = Math.max(0, maxBuffer - bytes);
        // Não guardar um caractere UTF-8 pela metade ao atingir o limite.
        let fim = Math.min(dados.length, cabe);
        while (fim > 0 && fim < dados.length && (dados[fim] & 0xc0) === 0x80) fim--;
        const parte = dados.toString("utf8", 0, fim);
        bytes += fim;
        if (canal === "stdout") stdout += parte; else stderr += parte;
        log.escrever(parte, canal);
        if (dados.length > cabe) {
          error = Object.assign(new Error("Saída do processo excedeu o limite de memória"), { code: "ENOBUFS" });
          filho.kill("SIGTERM");
        }
      };
      filho.stdout?.on("data", (texto: string) => receber(texto, "stdout"));
      filho.stderr?.on("data", (texto: string) => receber(texto, "stderr"));
      const timer = timeout ? setTimeout(() => {
        error ??= Object.assign(new Error("Tempo limite do processo excedido"), { code: "ETIMEDOUT" });
        filho.kill("SIGTERM");
      }, timeout) : undefined;
      filho.once("error", (erro) => { error ??= erro; });
      filho.once("close", (status) => {
        clearTimeout(timer);
        log.fechar();
        resolve({ status: error ? null : status, stdout, stderr, error });
      });
    } catch (erro) {
      log.fechar();
      resolve({ status: null, stdout, stderr, error: erro instanceof Error ? erro : new Error(String(erro)) });
    }
  });
}
