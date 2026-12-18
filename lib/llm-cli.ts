import { spawn } from "node:child_process";
import { accessSync, constants, mkdtempSync, statSync } from "node:fs";
import { rm } from "node:fs/promises";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import { CerebroErro } from "./cerebro.ts";
import type { EntradaSanitizada, Provedor } from "./cerebro.ts";

type OpcoesCli = {
  tipo: "claude" | "codex";
  bin?: string;
  timeoutMs?: number;
  maxConcorrencia?: number;
  maxSaidaBytes?: number;
  signal?: AbortSignal;
};

const PATH = "/usr/local/bin:/usr/bin:/bin";
const CONTRATO = `Responda somente com um único objeto JSON, sem markdown ou texto ao redor.
Use exatamente uma das formas de SaidaCerebro:
{"tipo":"responder","texto":"resposta não vazia"}
{"tipo":"acao","nome":"nome de uma das tools fornecidas","args":{}}
{"tipo":"esclarecer","pergunta":"pergunta não vazia"}
Não acrescente campos. Não execute ferramentas: apenas proponha a ação permitida.
O campo resultados traz o retorno das ações já feitas; use esse retorno para responder ou propor a próxima ação, sem repetir as concluídas.
A entrada sanitizada está na última linha, como JSON:
`;

function binario(opcoes: OpcoesCli): string {
  if (opcoes.bin !== undefined) {
    if (!isAbsolute(opcoes.bin)) throw new CerebroErro("O binário precisa ter caminho absoluto.");
    return opcoes.bin;
  }
  if (opcoes.tipo === "codex") {
    return join(homedir(), ".codex", "packages", "app-server-daemon", "current", "bin", "codex");
  }
  // Equivalente ao which, sem shell. O PATH do pai serve só à resolução;
  // o processo recebe exclusivamente o ambiente mínimo abaixo.
  for (const diretorio of (process.env.PATH ?? PATH).split(delimiter)) {
    if (!isAbsolute(diretorio)) continue;
    const candidato = join(diretorio, "claude");
    try {
      accessSync(candidato, constants.X_OK);
      if (statSync(candidato).isFile()) return candidato;
    } catch { /* tenta o próximo diretório */ }
  }
  throw new CerebroErro("Binário do Claude não encontrado.");
}

function erroAborto(signal?: AbortSignal): CerebroErro {
  return new CerebroErro(signal?.aborted ? "cancelado" : "tempo esgotado");
}

function extrair(tipo: OpcoesCli["tipo"], stdout: string): unknown {
  try {
    let resposta: unknown;
    if (tipo === "claude") {
      const envelope = JSON.parse(stdout);
      if (envelope?.is_error || typeof envelope?.result !== "string") throw new Error();
      resposta = envelope.result;
    } else {
      for (const linha of stdout.split(/\r?\n/).filter((linha) => linha.trim())) {
        const evento = JSON.parse(linha);
        if (evento?.type === "error" || evento?.type === "turn.failed") throw new Error();
        if (evento?.type === "item.completed" && evento.item?.type === "agent_message") {
          resposta = evento.item.text;
        }
      }
    }
    if (typeof resposta !== "string") throw new Error();
    return JSON.parse(resposta);
  } catch {
    throw new CerebroErro("JSON de saída da CLI inválido.");
  }
}

function executar(bin: string, args: string[], cwd: string, prompt: string, signal: AbortSignal,
  signalExterno: AbortSignal | undefined, maxSaidaBytes: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const filho = spawn(bin, args, {
      // Next exige NODE_ENV no tipo global; o ambiente real contém só estas três chaves.
      shell: false, cwd, env: { PATH, HOME: homedir(), LANG: "C.UTF-8" } as unknown as NodeJS.ProcessEnv,
      stdio: ["pipe", "pipe", "pipe"], detached: true,
    });
    const partes: Buffer[] = [];
    let bytes = 0;
    let falha: CerebroErro | undefined;
    let matar: ReturnType<typeof setTimeout> | undefined;
    const sinalizar = (sinal: NodeJS.Signals) => {
      if (filho.pid !== undefined) {
        try { process.kill(-filho.pid, sinal); } catch { /* grupo já encerrado */ }
      }
    };
    const interromper = (erro: CerebroErro) => {
      if (falha) return;
      falha = erro;
      sinalizar("SIGTERM");
      matar = setTimeout(() => sinalizar("SIGKILL"), 2000);
    };
    const abortar = () => interromper(erroAborto(signalExterno));
    signal.addEventListener("abort", abortar, { once: true });
    filho.on("error", () => interromper(new CerebroErro("Não foi possível executar a CLI.")));
    filho.stdin.on("error", () => interromper(new CerebroErro("Não foi possível enviar o pedido à CLI.")));
    filho.stdout.on("error", () => interromper(new CerebroErro("Não foi possível ler a saída da CLI.")));
    filho.stderr.on("error", () => interromper(new CerebroErro("Falha no processo da CLI.")));
    filho.stderr.resume(); // Drena sem guardar nem incluir no erro ou no parse.
    filho.stdout.on("data", (parte: Buffer) => {
      bytes += parte.length;
      if (bytes > maxSaidaBytes) interromper(new CerebroErro("Saída da CLI excede o limite."));
      else if (!falha) partes.push(parte);
    });
    filho.on("close", (codigo) => {
      signal.removeEventListener("abort", abortar);
      clearTimeout(matar);
      // Encerra também descendentes que tenham fechado os pipes e sobrevivido ao pai.
      sinalizar("SIGKILL");
      if (falha) reject(falha);
      else if (codigo !== 0) reject(new CerebroErro("CLI terminou sem sucesso."));
      else resolve(Buffer.concat(partes).toString("utf8"));
    });
    if (signal.aborted) abortar();
    else filho.stdin.end(prompt);
  });
}

export function criarProvedorCli(opcoes: OpcoesCli): Provedor {
  const { tipo, signal: signalExterno } = opcoes;
  const timeoutMs = opcoes.timeoutMs ?? 60_000;
  const maxConcorrencia = opcoes.maxConcorrencia ?? 2;
  const maxSaidaBytes = opcoes.maxSaidaBytes ?? 1024 * 1024;
  for (const numero of [timeoutMs, maxConcorrencia, maxSaidaBytes]) {
    if (!Number.isSafeInteger(numero) || numero <= 0) throw new CerebroErro("Limite da CLI inválido.");
  }
  if (timeoutMs > 2_147_483_647) throw new CerebroErro("Timeout da CLI inválido.");
  const bin = binario(opcoes);
  let ativas = 0;
  const fila: (() => void)[] = [];

  function entrar(signal: AbortSignal): Promise<() => void> {
    return new Promise((resolve, reject) => {
      const abortar = () => {
        const indice = fila.indexOf(iniciar);
        if (indice !== -1) fila.splice(indice, 1);
        signal.removeEventListener("abort", abortar);
        reject(erroAborto(signalExterno));
      };
      const iniciar = () => {
        signal.removeEventListener("abort", abortar);
        if (signal.aborted) { abortar(); return; }
        ativas++;
        resolve(() => {
          ativas--;
          fila.shift()?.();
        });
      };
      if (signal.aborted) { abortar(); return; }
      if (ativas < maxConcorrencia) iniciar();
      else {
        fila.push(iniciar);
        signal.addEventListener("abort", abortar, { once: true });
      }
    });
  }

  return {
    async completar(entrada: EntradaSanitizada) {
      const signal = AbortSignal.any([
        ...(signalExterno ? [signalExterno] : []), AbortSignal.timeout(timeoutMs),
      ]);
      let abortar: () => void;
      const abortada = new Promise<never>((_, reject) => {
        abortar = () => reject(erroAborto(signalExterno));
        if (signal.aborted) abortar();
        else signal.addEventListener("abort", abortar, { once: true });
      });
      const trabalho = async () => {
        const liberar = await entrar(signal);
        try {
          if (signal.aborted) throw erroAborto(signalExterno);
          const cwd = mkdtempSync("/tmp/jarvis-cerebro-");
          try {
            if (signal.aborted) throw erroAborto(signalExterno);
            const args = tipo === "claude"
              ? ["-p", "--output-format", "json", "--no-session-persistence", "--safe-mode", "--restricted",
                "--strict-mcp-config", "--mcp-config", '{"mcpServers":{}}', "--tools", "", "--setting-sources", ""]
              : ["exec", "-s", "read-only", "--skip-git-repo-check", "-C", cwd, "--json",
                "--ignore-user-config", "--ignore-rules", "--ephemeral", "-c", "project_doc_max_bytes=0",
                "-c", "features.plugins=false", "-c", "features.apps=false", "-"];
            const stdout = await executar(bin, args, cwd, CONTRATO + JSON.stringify(entrada),
              signal, signalExterno, maxSaidaBytes);
            return extrair(tipo, stdout);
          } finally {
            await rm(cwd, { recursive: true, force: true });
          }
        } finally {
          liberar();
        }
      };
      try {
        // O chamador recebe o aborto já; a vaga e o cwd ficam retidos até o grupo morrer,
        // inclusive durante os dois segundos de tolerância antes do SIGKILL.
        return await Promise.race([trabalho(), abortada]);
      } catch (erro) {
        if (erro instanceof CerebroErro) throw erro;
        throw new CerebroErro("Falha no adaptador CLI.");
      } finally {
        signal.removeEventListener("abort", abortar!);
      }
    },
  };
}
