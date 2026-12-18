import type { ChatMsg } from "./chat-limits.ts";

export type Tool = {
  type: "function";
  function: { name: string; description: string; parameters: Record<string, unknown> };
};
export type EntradaCerebro = {
  pedido: string;
  historico: ChatMsg[];
  summaryForAI?: string;
  lifeSummary?: string;
  resultados?: { nome: string; texto: string }[];
  tools: Tool[];
};
export type EntradaSanitizada = Omit<EntradaCerebro, "historico"> & {
  historico: Pick<ChatMsg, "role" | "content">[];
};
export type SaidaCerebro =
  | { tipo: "responder"; texto: string }
  | { tipo: "acao"; nome: string; args: Record<string, unknown> }
  | { tipo: "esclarecer"; pergunta: string };

export class CerebroErro extends Error {
  constructor(mensagem: string) {
    super(mensagem);
    this.name = "CerebroErro";
  }
}

function objetoSimples(x: unknown): Record<string, unknown> {
  if (x === null || typeof x !== "object" || Array.isArray(x)
    || (Object.getPrototypeOf(x) !== Object.prototype && Object.getPrototypeOf(x) !== null)) {
    throw new CerebroErro("Esperado um objeto simples.");
  }
  return x as Record<string, unknown>;
}

function campos(x: unknown, obrigatorios: string[], opcionais: string[] = []) {
  const objeto = objetoSimples(x);
  if (Reflect.ownKeys(objeto).some((chave) => typeof chave !== "string"
    || (!obrigatorios.includes(chave) && !opcionais.includes(chave))
    || !Object.hasOwn(Object.getOwnPropertyDescriptor(objeto, chave)!, "value"))
    || obrigatorios.some((chave) => !Object.hasOwn(objeto, chave))) {
    throw new CerebroErro("Campos ausentes ou não permitidos.");
  }
  return objeto;
}

function texto(x: unknown, campo: string, maximo = Infinity, vazio = false): string {
  if (typeof x !== "string" || (!vazio && !x.trim()) || x.length > maximo) {
    throw new CerebroErro(`Texto inválido em ${campo}.`);
  }
  return x;
}

function recusarReferencia(conteudo: string) {
  const caminho = conteudo.replaceAll("\\", "/");
  if (/\/data\/|(?:^|[^\w-])data\/[^/\s]*\.json\b|(?:^|[^\w-])(?:ia|privado)\/|\bjarvis\.db\b|Obsidian Vault/i.test(caminho)) {
    throw new CerebroErro("Entrada contém referência a dados proibidos.");
  }
}

function validarTools(x: unknown): Tool[] {
  if (!Array.isArray(x)) throw new CerebroErro("tools precisa ser uma lista.");
  const nomes = new Set<string>();
  return Array.from(x, (item) => {
    const ferramenta = campos(item, ["type", "function"]);
    const funcao = campos(ferramenta.function, ["name", "description", "parameters"]);
    const nome = texto(funcao.name, "function.name");
    if (ferramenta.type !== "function" || nomes.has(nome)) {
      throw new CerebroErro("Ferramenta inválida ou repetida.");
    }
    nomes.add(nome);
    const parametros = objetoSimples(funcao.parameters);
    let copia: Record<string, unknown>;
    try {
      copia = structuredClone(parametros);
    } catch {
      throw new CerebroErro("Parâmetros de ferramenta inválidos.");
    }
    const validada: Tool = {
      type: "function",
      function: {
        name: nome,
        description: texto(funcao.description, "description", Infinity, true),
        parameters: copia,
      },
    };
    let serializada: string;
    try {
      serializada = JSON.stringify(validada);
    } catch {
      throw new CerebroErro("Ferramenta não serializável.");
    }
    recusarReferencia(serializada);
    return validada;
  });
}

// O contexto de vida real passa de 10 KB; com 8 KB toda chamada caía no Ollama sem aviso.
const LIMITE_RESUMO = 16000;

function validarResumo(x: unknown): string {
  const resumo = texto(x, "resumo", Infinity, true);
  if (new TextEncoder().encode(resumo).length > LIMITE_RESUMO) {
    throw new CerebroErro(`Resumo excede o limite de ${LIMITE_RESUMO} bytes.`);
  }
  recusarReferencia(resumo);
  const data = /\b(?:\d{4}-\d{2}-\d{2}|\d{2}\/\d{2}(?:\/\d{4})?)\b/;
  const valor = /(?:R\$\s*)?-?\d+(?:[.,]\d{3})*[.,]\d{2}(?=\s|$|[;|"])/;
  const linhasDeExtrato = resumo.split(/\r?\n/).filter((linha) => data.test(linha) && valor.test(linha));
  if (/"(?:amount|transactions)"\s*:/i.test(resumo) || linhasDeExtrato.length >= 3) {
    throw new CerebroErro("Resumo contém um extrato bruto.");
  }
  return resumo;
}

export function validarEntrada(x: unknown): EntradaSanitizada {
  const entrada = campos(x, ["pedido", "historico", "tools"], ["summaryForAI", "lifeSummary", "resultados"]);
  const pedido = texto(entrada.pedido, "pedido", 4000);
  recusarReferencia(pedido);
  if (!Array.isArray(entrada.historico)) {
    throw new CerebroErro("Histórico precisa ser uma lista.");
  }
  const historico = Array.from(entrada.historico, (item): EntradaSanitizada["historico"][number] => {
    const mensagem = campos(item, ["role", "content"], ["images"]);
    if (mensagem.role !== "user" && mensagem.role !== "assistant") {
      throw new CerebroErro("Papel inválido no histórico.");
    }
    const content = texto(mensagem.content, "content", Infinity, true);
    recusarReferencia(content);
    return { role: mensagem.role, content: content.slice(0, 2000) };
  }).slice(-6);
  const tools = validarTools(entrada.tools);
  const sanitizada: EntradaSanitizada = { pedido, historico, tools };
  if (entrada.summaryForAI !== undefined) sanitizada.summaryForAI = validarResumo(entrada.summaryForAI);
  if (entrada.lifeSummary !== undefined) sanitizada.lifeSummary = validarResumo(entrada.lifeSummary);
  if (entrada.resultados !== undefined) {
    if (!Array.isArray(entrada.resultados) || entrada.resultados.length > 4) {
      throw new CerebroErro("Resultados precisam ser uma lista de até quatro itens.");
    }
    sanitizada.resultados = Array.from(entrada.resultados, (item) => {
      const resultado = campos(item, ["nome", "texto"]);
      const nome = texto(resultado.nome, "nome");
      recusarReferencia(nome);
      return { nome, texto: validarResumo(texto(resultado.texto, "resultado", 500)) };
    });
  }
  return sanitizada;
}

export function validarSaida(raw: unknown, tools: Tool[]): SaidaCerebro {
  const permitidas = validarTools(tools);
  let valor = raw;
  if (typeof raw === "string") {
    try {
      valor = JSON.parse(raw);
    } catch {
      throw new CerebroErro("JSON de saída inválido.");
    }
  }
  const saida = objetoSimples(valor);
  if (!Object.hasOwn(saida, "tipo")) throw new CerebroErro("Saída sem tipo.");
  const tipo = saida.tipo as SaidaCerebro["tipo"];
  switch (tipo) {
    case "responder":
      campos(saida, ["tipo", "texto"]);
      return { tipo, texto: texto(saida.texto, "texto") };
    case "acao": {
      campos(saida, ["tipo", "nome", "args"]);
      const nome = texto(saida.nome, "nome");
      if (!permitidas.some((ferramenta) => ferramenta.function.name === nome)) {
        throw new CerebroErro("Ação fora das ferramentas permitidas.");
      }
      return { tipo, nome, args: objetoSimples(saida.args) };
    }
    case "esclarecer":
      campos(saida, ["tipo", "pergunta"]);
      return { tipo, pergunta: texto(saida.pergunta, "pergunta") };
    default: {
      const impossivel: never = tipo;
      throw new CerebroErro(`Tipo de saída desconhecido: ${String(impossivel)}.`);
    }
  }
}

export interface Provedor {
  completar(entrada: EntradaSanitizada): Promise<unknown>;
}

export async function pensarOuNada(
  p: Provedor,
  entradaBruta: unknown,
  { timeoutMs = 45_000, signal }: { timeoutMs?: number; signal?: AbortSignal } = {},
): Promise<SaidaCerebro | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let abortar: (() => void) | undefined;
  try {
    if (signal?.aborted || !Number.isSafeInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > 2_147_483_647) return null;
    const entrada = validarEntrada(entradaBruta);
    // Preserva as permissões mesmo se o provedor alterar a entrada recebida.
    const tools = validarTools(entrada.tools);
    const cancelada = new Promise<null>((resolve) => {
      abortar = () => resolve(null);
      timer = setTimeout(abortar, timeoutMs);
      signal?.addEventListener("abort", abortar, { once: true });
    });
    const trabalho = async () => validarSaida(await p.completar(entrada), tools);
    return await Promise.race([trabalho(), cancelada]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
    if (abortar) signal?.removeEventListener("abort", abortar);
  }
}

export async function pensarCom(p: Provedor, entradaBruta: unknown): Promise<SaidaCerebro> {
  const entrada = validarEntrada(entradaBruta);
  // O provedor não pode ampliar as ações permitidas ao alterar a entrada recebida.
  const tools = validarTools(entrada.tools);
  try {
    return validarSaida(await p.completar(entrada), tools);
  } catch {
    return { tipo: "esclarecer", pergunta: "Não consegui entender a resposta. Pode reformular o pedido?" };
  }
}

export function criarProvedorFalso(
  respostas: readonly unknown[] | ((entrada: EntradaSanitizada) => unknown | Promise<unknown>),
): Provedor & { entradas: EntradaSanitizada[] } {
  const entradas: EntradaSanitizada[] = [];
  let indice = 0;
  return {
    entradas,
    async completar(entrada) {
      entradas.push(structuredClone(entrada));
      if (typeof respostas === "function") return respostas(entrada);
      if (indice >= respostas.length) throw new CerebroErro("Provedor falso sem respostas.");
      const resposta = respostas[indice++];
      if (resposta instanceof Error) throw resposta;
      return resposta;
    },
  };
}
