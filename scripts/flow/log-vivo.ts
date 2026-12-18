import { closeSync, constants, fchmodSync, fstatSync, mkdirSync, chmodSync, openSync, writeSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const LIMITE_LOG = 2 * 1024 * 1024;
export const AVISO_TRUNCADO = "\n[log truncado em 2 MB]\n";
const LOGS = join(homedir(), ".cache/jarvis-flow/logs");
const LIMITE_CONTEUDO = LIMITE_LOG - Buffer.byteLength(AVISO_TRUNCADO);
const LIMITE_LINHA = LIMITE_LOG;

function nomeSensivel(nome: string): boolean {
  const normal = nome.replace(/([a-z0-9])([A-Z])/g, "$1_$2").replace(/-/g, "_").toLowerCase();
  return /^(?:authorization|proxy_authorization|cookie|set_cookie|password|passwd|passphrase|secret|token|pin|credentials|auth)$/.test(normal)
    || /(?:^|_)(?:api_key|access_key|private_key)$/.test(normal)
    || /_(?:key|token|secret|password|passwd|passphrase|pin|auth|cookie)$/.test(normal);
}

function limparTexto(linha: string): string {
  // Atribuições de .env e campos sensíveis, sem confundir comparações de código.
  linha = linha.replace(/(["'])([A-Za-z_][\w-]*)\1(\s*:\s*)("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\s,}\]]+)/g,
    (todo, aspas: string, nome: string, separador: string) => nomeSensivel(nome) ? `${aspas}${nome}${aspas}${separador}"[removido]"` : todo);
  linha = linha.replace(/(?<![\w.-])([A-Za-z_][A-Za-z0-9_]*)([ \t]*=[ \t]*)(?![=\s])("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\s"'`,;}]+)/g,
    (todo, nome: string, separador: string, valor: string, posicao: number, texto: string) => {
      const antes = texto.slice(texto.lastIndexOf("\n", posicao - 1) + 1, posicao);
      const env = /^[ \t]*(?:export[ \t]+)?$/.test(antes) && /^[A-Z_][A-Z0-9_]*$/.test(nome);
      if (!nomeSensivel(nome) && nome !== "KEY" && !env) return todo;
      const aspas = /^["']/.test(valor) ? valor[0] : "";
      return `${nome}${separador}${aspas}[removido]${aspas}`;
    });
  return linha
    .replace(/(\b(?:proxy-)?authorization\s*:\s*)("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|(?:Basic|Bearer)\s+[^\s"'\\,;}]+|[^\s"'\\,;}]+)/gi, "$1[removido]")
    .replace(/\b(?:sk-|ghp_|gho_|github_pat_|AIza|xox[bp]-)[A-Za-z0-9_-]+/g, "[removido]")
    .replace(/\bBearer\s+[^\s"'\\,;}]+/gi, "Bearer [removido]")
    .replace(/\beyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, "[removido]")
    .replace(/(?<![\w/.-])[A-Za-z0-9+/_-]{32,}={0,2}(?![\w/.-])/g, (valor) => {
      // SHAs são necessários para acompanhar o HEAD e a aprovação. Valores em
      // campos sensíveis já foram removidos, mesmo que tenham formato de SHA.
      if (/^[0-9a-f]{40}$/i.test(valor) || /^\/(?:[\w.-]+\/)+[\w.-]+$/.test(valor)) return valor;
      return "[removido]";
    });
}

export function limparSegredos(linha: string): string {
  // Preserva a estrutura de eventos JSON, incluindo strings com JSON/.env dentro.
  const limpar = (valor: unknown): unknown => {
    if (typeof valor === "string") return limparSegredos(valor);
    if (Array.isArray(valor)) return valor.map(limpar);
    if (valor && typeof valor === "object") return Object.fromEntries(Object.entries(valor).map(([nome, conteudo]) => [nome, nomeSensivel(nome) ? "[removido]" : limpar(conteudo)]));
    return valor;
  };
  try {
    const json: unknown = JSON.parse(linha);
    if (json && typeof json === "object") return JSON.stringify(limpar(json));
  } catch { /* linha comum ou JSON incompleto */ }
  return limparTexto(linha);
}

// Cada canal tem seu próprio resto: stderr não pode partir um segredo de stdout.
export function criarLogVivo(tid: string, fase: string, dir = LOGS) {
  let fd: number | undefined;
  let bytes = 0;
  let parado = false;
  const restos = { stdout: "", stderr: "" };
  const descartando = { stdout: false, stderr: false };
  try {
    if (tid.length !== 20 || !/^t\d{10}-[0-9a-f]{8}$/.test(tid)) throw new Error("Id inválido");
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    chmodSync(dir, 0o700);
    fd = openSync(join(dir, `${tid}.log`), constants.O_WRONLY | constants.O_CREAT | constants.O_APPEND | constants.O_NOFOLLOW, 0o600);
    fchmodSync(fd, 0o600);
    bytes = fstatSync(fd).size;
    parado = bytes >= LIMITE_CONTEUDO;
  } catch { parado = true; } // Falha no log nunca muda o resultado do processo.

  const gravar = (texto: string) => {
    if (parado || fd === undefined) return;
    try {
      const dados = Buffer.from(texto);
      const cabe = Math.max(0, LIMITE_CONTEUDO - bytes);
      const parte = dados.subarray(0, cabe);
      let escritos = 0;
      while (escritos < parte.length) escritos += writeSync(fd, parte, escritos, parte.length - escritos);
      bytes += parte.length;
      if (bytes >= LIMITE_CONTEUDO) { writeSync(fd, AVISO_TRUNCADO); parado = true; }
    } catch { parado = true; }
  };
  const hora = new Date().toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo" });
  gravar(`\n── ${limparSegredos(fase)} · ${hora} ──\n`);
  return {
    escrever(trecho: string, canal: keyof typeof restos = "stdout") {
      if (parado) return;
      if (descartando[canal]) {
        const fim = trecho.indexOf("\n");
        if (fim < 0) return;
        trecho = trecho.slice(fim + 1);
        descartando[canal] = false;
      }
      const linhas = (restos[canal] + trecho).split("\n");
      restos[canal] = linhas.pop() ?? "";
      for (const linha of linhas) gravar(linha.length > LIMITE_LINHA ? "[linha longa omitida]\n" : limparSegredos(linha) + "\n");
      if (restos[canal].length > LIMITE_LINHA) {
        restos[canal] = "";
        descartando[canal] = true;
        gravar("[linha longa omitida]\n");
      }
    },
    fechar() {
      for (const resto of Object.values(restos)) if (resto) gravar(limparSegredos(resto) + "\n");
      restos.stdout = restos.stderr = "";
      parado = true;
      if (fd !== undefined) { try { closeSync(fd); } catch { /* já fechado */ } fd = undefined; }
    },
  };
}
