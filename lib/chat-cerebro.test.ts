import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { EntradaSanitizada, Provedor } from "./cerebro.ts";

const root = mkdtempSync(join(tmpdir(), "chat-cerebro-"));
const cwd = process.cwd();
const anteriores = {
  JARVIS_VAULT: process.env.JARVIS_VAULT,
  JARVIS_CEREBRO: process.env.JARVIS_CEREBRO,
  JARVIS_CEREBRO_CLI: process.env.JARVIS_CEREBRO_CLI,
};
process.chdir(root);
process.env.JARVIS_VAULT = root;

// Handler real, com fontes privadas e CLI substituídas; nenhuma CLI ou rede real.
const substitutos: Record<string, string> = {
  "@/lib/data.ts": "teste:cerebro-financeiro",
  "@/lib/context.ts": "teste:cerebro-contexto",
  "@/lib/llm-cli.ts": "teste:cerebro-cli",
  "@/lib/acoes.ts": "teste:cerebro-acoes",
  "@/lib/ia.ts": "teste:cerebro-flow",
  "next/cache": "teste:cerebro-cache",
};
const fontes: Record<string, string> = {
  "teste:cerebro-flow": `
    export const estadoFlow = { chamadas: 0 };
    export function projects() { return ["jarvis", "webapp"]; }
    export function validarPedidoFlow(pedido) { return pedido; }
    export async function startFlow() { estadoFlow.chamadas++; return { encaminhado: true, id: "teste" }; }
  `,
  "teste:cerebro-financeiro": `
    export let leituras = 0;
    export function summaryForAI() { leituras++; return "Gastos no mês: R$ 120,00"; }
  `,
  "teste:cerebro-contexto": `
    export let leituras = 0;
    export function contextForAI() { leituras++; return "Estudar hoje."; }
    export function briefingVoz() { return "Seu briefing."; }
  `,
  "teste:cerebro-cli": `
    import { criarProvedorFalso } from ${JSON.stringify(new URL("./cerebro.ts", import.meta.url).href)};
    export const estado = { criacoes: [], resposta: null, falharCriacao: false,
      provedor: criarProvedorFalso(() => {
        const resposta = Array.isArray(estado.resposta) ? estado.resposta.shift() : estado.resposta;
        if (resposta instanceof Error) throw resposta;
        return resposta;
      }) };
    export function criarProvedorCli(opcoes) {
      estado.criacoes.push(opcoes);
      if (estado.falharCriacao) throw new Error("SEGREDO_PESSOAL");
      return estado.provedor;
    }
  `,
  "teste:cerebro-acoes": `
    export const estadoAcoes = { habilitar: false, prepares: 0, execucoes: 0 };
    export function toolsPara() {
      return estadoAcoes.habilitar ? [{ type: "function", function: {
        name: "criar_tarefa", description: "Criar tarefa", parameters: { type: "object" }
      } }] : [];
    }
    export function prepare(nome, args) {
      if (nome === "pesquisar_web") return;
      if (!estadoAcoes.habilitar || nome !== "criar_tarefa" || typeof args?.titulo !== "string") throw new Error("Ação indevida");
      estadoAcoes.prepares++;
    }
    export async function execute(nome) {
      if (nome === "pesquisar_web") return "Pesquisa pública.";
      estadoAcoes.execucoes++;
      return "Tarefa criada.";
    }
  `,
  "teste:cerebro-cache": `
    export const estadoCache = { permitir: false, invalidacoes: [] };
    export function revalidatePath(...args) {
      if (!estadoCache.permitir) throw new Error("Resposta não altera dados");
      estadoCache.invalidacoes.push(args);
    }
  `,
};
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (substitutos[specifier]) return { url: substitutos[specifier], shortCircuit: true };
    if (specifier.startsWith("@/")) return nextResolve(new URL(`../${specifier.slice(2)}`, import.meta.url).href, context);
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (fontes[url]) return { format: "module", source: fontes[url], shortCircuit: true };
    return nextLoad(url, context);
  },
});
const { POST, runtime } = await import("../app/api/chat/route.ts");
const { POST: assistantPost } = await import("../app/api/assistant/route.ts");
const { estadoFlow } = await import(substitutos["@/lib/ia.ts"]) as { estadoFlow: { chamadas: number } };
const { execucoes } = await import("./execucoes.ts");
const { estado } = await import(substitutos["@/lib/llm-cli.ts"]) as { estado: {
  criacoes: { tipo: string; timeoutMs: number; signal: AbortSignal }[];
  resposta: unknown;
  falharCriacao: boolean;
  provedor: Provedor & { entradas: EntradaSanitizada[] };
} };
const financeiro = await import(substitutos["@/lib/data.ts"]) as { leituras: number };
const contexto = await import(substitutos["@/lib/context.ts"]) as { leituras: number };
const { estadoAcoes } = await import(substitutos["@/lib/acoes.ts"]) as { estadoAcoes: {
  habilitar: boolean; prepares: number; execucoes: number;
} };
const { estadoCache } = await import(substitutos["next/cache"]) as { estadoCache: {
  permitir: boolean; invalidacoes: unknown[][];
} };
after(() => {
  hooks.deregister();
  process.chdir(cwd);
  for (const [chave, valor] of Object.entries(anteriores)) {
    if (valor === undefined) delete process.env[chave];
    else process.env[chave] = valor;
  }
  rmSync(root, { recursive: true, force: true });
});

test("rota do chat: cérebro opcional, reserva silenciosa e caminhos excluídos", async (t) => {
  assert.equal(runtime, "nodejs");
  let chamadasOllama = 0;
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request) => {
    assert.equal(String(input), "http://127.0.0.1:11434/api/chat");
    chamadasOllama++;
    return new Response(JSON.stringify({ message: { content: "Resposta do Ollama." }, done: true }) + "\n");
  });
  const logs: unknown[][] = [];
  t.mock.method(console, "warn", (...args: unknown[]) => { logs.push(args); });
  const casos = [
    { nome: "responder", config: "cli", resposta: { tipo: "responder", texto: "oi" }, texto: "oi", cli: 1, ollama: 0 },
    { nome: "esclarecer", config: "cli", resposta: { tipo: "esclarecer", pergunta: "Qual dia?" }, texto: "Qual dia?", cli: 1, ollama: 0 },
    { nome: "falha", config: "cli", resposta: new Error("SEGREDO_PESSOAL"), cli: 1, ollama: 1 },
    { nome: "JSON inválido", config: "cli", resposta: "SEGREDO_PESSOAL", cli: 1, ollama: 1 },
    { nome: "ação", config: "cli", resposta: { tipo: "acao", nome: "criar_tarefa", args: {} }, cli: 1, ollama: 1 },
    { nome: "campo extra", config: "cli", resposta: { tipo: "responder", texto: "oi", extra: true }, cli: 1, ollama: 1 },
    { nome: "falha de criação", config: "cli", falharCriacao: true, cli: 1, ollama: 1 },
    { nome: "sem config", config: undefined, cli: 0, ollama: 1 },
    { nome: "outra config", config: "ollama", cli: 0, ollama: 1 },
    { nome: "voz", config: "cli", rapido: true, cli: 0, ollama: 1 },
    { nome: "cérebro por voz", config: "cli", voz: true, rapido: true,
      resposta: { tipo: "responder", texto: "Às ordens, senhor. Como posso ajudar? Esta terceira frase não deve ser falada." },
      texto: "Às ordens, senhor. Como posso ajudar?", cli: 1, ollama: 0 },
    { nome: "cérebro no briefing por voz", config: "cli", voz: true, pedido: "meu dia",
      resposta: { tipo: "esclarecer", pergunta: "Qual compromisso, senhor?" }, texto: "Qual compromisso, senhor?", cli: 1, ollama: 0 },
    { nome: "briefing de voz", config: "cli", rapido: true, pedido: "meu dia", texto: "Seu briefing.", cli: 0, ollama: 0 },
    { nome: "visão", config: "cli", images: ["IMAGEM_PRIVADA"], cli: 0, ollama: 1 },
    { nome: "pesquisa", config: "cli", pedido: "o que é fotossíntese", texto: '\n\u0001RESULT:"Pesquisa pública."', cli: 0, ollama: 0 },
  ];
  for (const caso of casos) {
    await t.test(caso.nome, async () => {
      if (caso.config === undefined) delete process.env.JARVIS_CEREBRO;
      else process.env.JARVIS_CEREBRO = caso.config;
      delete process.env.JARVIS_CEREBRO_CLI;
      chamadasOllama = 0;
      estado.criacoes.length = 0;
      estado.provedor.entradas.length = 0;
      estado.resposta = caso.resposta;
      estado.falharCriacao = caso.falharCriacao ?? false;
      const leiturasAntes = [financeiro.leituras, contexto.leituras];
      const reqId = randomUUID();
      const dados = { reqId, rapido: caso.rapido, voz: caso.voz, messages: [
        { role: "user", content: "SEGREDO_PESSOAL: histórico antigo", images: ["IMAGEM_PRIVADA"] },
        ...Array.from({ length: 6 }, (_, i) => ({ role: "assistant", content: `mensagem ${i}` })),
        { role: "user", content: caso.pedido ?? "Olá", images: caso.images },
      ] };
      const criarPedido = () => new Request("http://localhost/api/chat", { method: "POST", body: JSON.stringify(dados) });
      const req = criarPedido();
      const res = await POST(req);
      assert.equal(res.status, 200);
      assert.match(res.headers.get("content-type") ?? "", /^text\/plain/);
      assert.equal(res.headers.get("cache-control"), "no-store");
      const texto = await res.text();
      assert.equal(texto, caso.texto ?? "Resposta do Ollama.");
      assert.doesNotMatch(texto, /SEGREDO_PESSOAL|fallback|reformular/);
      assert.equal(chamadasOllama, caso.ollama);
      assert.equal(estado.criacoes.length, caso.cli);
      if (caso.cli) {
        assert.equal(estado.criacoes[0].tipo, "claude");
        assert.equal(estado.criacoes[0].timeoutMs, caso.voz ? 15_000 : 45_000);
        assert.equal(estado.criacoes[0].signal, req.signal);
      }
      if (estado.provedor.entradas.length) {
        assert.deepEqual(estado.provedor.entradas[0], {
          pedido: caso.voz ? `${(await import("./cerebro-chat.ts")).PROMPT_VOZ}\nPedido: ${caso.pedido ?? "Olá"}` : "Olá",
          historico: dados.messages.slice(1, -1), tools: [],
          summaryForAI: caso.voz ? "" : "Gastos no mês: R$ 120,00", lifeSummary: caso.voz ? "" : "Estudar hoje.",
        });
      }
      assert.doesNotMatch(JSON.stringify(estado.provedor.entradas), /SEGREDO_PESSOAL|IMAGEM_PRIVADA|images/);
      if (caso.nome === "pesquisa" || caso.nome === "briefing de voz" || caso.voz) {
        assert.deepEqual([financeiro.leituras, contexto.leituras], leiturasAntes);
      }
      const registro = execucoes.reservar(reqId, "chat");
      assert.equal(registro.nova, false);
      assert.equal(registro.registro.status, "succeeded");
      const repetida = await POST(criarPedido());
      assert.equal(await repetida.text(), registro.registro.msg);
      assert.equal(chamadasOllama, caso.ollama);
      assert.equal(estado.criacoes.length, caso.cli);
    });
  }
  assert.ok(logs.length > 0);
  assert.ok(logs.every((args) => args.length === 1 && args[0] === "[cerebro] fallback: resposta indisponível"));
});

test("voz: timeout após ação cai no Ollama sem repetir, mesmo reqId retorna o registro", async (t) => {
  process.env.JARVIS_CEREBRO = "cli";
  estadoAcoes.habilitar = true;
  estadoCache.permitir = true;
  t.after(() => { estadoAcoes.habilitar = false; estadoCache.permitir = false; });
  const agendar = globalThis.setTimeout;
  // Acelera apenas o prazo de voz; exercita o timeout real do loop, sem esperar 15 s.
  t.mock.method(globalThis, "setTimeout", ((fn: (...args: unknown[]) => void, ms?: number, ...args: unknown[]) =>
    agendar(fn, ms !== undefined && ms >= 14_900 && ms <= 15_000 ? 30 : ms, ...args)) as typeof setTimeout);
  t.mock.method(console, "warn", () => {});
  const acao = { tipo: "acao", nome: "criar_tarefa", args: { titulo: "Comprar pão" } };
  let passo = 0;
  const provedorAntes = estado.provedor;
  estado.provedor = { entradas: [], async completar(entrada) {
    this.entradas.push(structuredClone(entrada));
    if (passo++ === 0) return acao;
    return new Promise<never>(() => {});
  } };
  t.after(() => { estado.provedor = provedorAntes; });
  estado.falharCriacao = false;
  estadoAcoes.prepares = 0;
  estadoAcoes.execucoes = 0;
  const leiturasAntes = [financeiro.leituras, contexto.leituras];
  let ollama = 0;
  t.mock.method(globalThis, "fetch", async (_input: string | URL | Request, init?: RequestInit) => {
    ollama++;
    const corpo = JSON.parse(String(init?.body));
    assert.match(corpo.messages[0].content, /Ações já iniciadas neste pedido/);
    assert.equal(corpo.messages.length, 8);
    assert.doesNotMatch(JSON.stringify(corpo), /SEGREDO_ANTIGO|summaryForAI|contextForAI/);
    return new Response(JSON.stringify({ message: { tool_calls: [{ function: { name: acao.nome, arguments: acao.args } }] }, done: true }) + "\n");
  });
  const reqId = randomUUID();
  const criarPedido = () => new Request("http://localhost/api/chat", { method: "POST", body: JSON.stringify({ reqId, voz: true, rapido: true, messages: [
    { role: "user", content: "SEGREDO_ANTIGO" },
    ...Array.from({ length: 6 }, (_, i) => ({ role: "assistant", content: `mensagem ${i}` })),
    { role: "user", content: "Crie uma tarefa para comprar pão" },
  ] }) });
  const res = await POST(criarPedido());
  assert.equal(await res.text(), '\n\u0001RESULT:"Tarefa criada."');
  assert.equal(estadoAcoes.execucoes, 1);
  assert.equal(estadoAcoes.prepares, 1);
  assert.equal(ollama, 1);
  assert.equal(financeiro.leituras, leiturasAntes[0]);
  assert.equal(contexto.leituras, leiturasAntes[1] + 1); // Só o fallback local consulta a rotina.
  assert.equal(estado.provedor.entradas.length, 2);
  for (const entrada of estado.provedor.entradas) {
    assert.equal(entrada.historico.length, 6);
    assert.equal(entrada.summaryForAI, "");
    assert.equal(entrada.lifeSummary, "");
  }
  assert.equal(await (await POST(criarPedido())).text(), "Tarefa criada.");
  assert.equal(estadoAcoes.execucoes, 1);
  assert.equal(ollama, 1);
});

test("rota do chat: ações do cérebro emitem RESULT, revalidam e não repetem no Ollama", async (t) => {
  process.env.JARVIS_CEREBRO = "cli";
  estadoAcoes.habilitar = true;
  estadoCache.permitir = true;
  t.after(() => { estadoAcoes.habilitar = false; estadoCache.permitir = false; });
  const acao = { tipo: "acao", nome: "criar_tarefa", args: { titulo: "Comprar pão" } };
  let chamadasOllama = 0;
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    assert.equal(String(input), "http://127.0.0.1:11434/api/chat");
    chamadasOllama++;
    const dados = JSON.parse(String(init?.body));
    assert.match(dados.messages[0].content, /Ações já iniciadas neste pedido/);
    assert.match(dados.messages[0].content, /Tarefa criada\./);
    return new Response(JSON.stringify({ message: { content: "", tool_calls: [{
      function: { name: acao.nome, arguments: acao.args },
    }] }, done: true }) + "\n");
  });
  t.mock.method(console, "warn", () => {});
  for (const falhar of [false, true]) {
    await t.test(falhar ? "falha depois do efeito usa a reserva no fallback" : "ação seguida de resposta", async () => {
      chamadasOllama = 0;
      estadoAcoes.prepares = 0;
      estadoAcoes.execucoes = 0;
      estadoCache.invalidacoes.length = 0;
      estado.criacoes.length = 0;
      estado.provedor.entradas.length = 0;
      estado.falharCriacao = false;
      estado.resposta = [acao, falhar ? new Error("SEGREDO_PESSOAL") : { tipo: "responder", texto: "Tarefa pronta." }];
      const reqId = randomUUID();
      const criarPedido = () => new Request("http://localhost/api/chat", { method: "POST", body: JSON.stringify({
        reqId, messages: [{ role: "user", content: "Crie uma tarefa para comprar pão" }],
      }) });
      const res = await POST(criarPedido());
      assert.equal(res.status, 200);
      const texto = await res.text();
      assert.equal(texto, `\n\u0001RESULT:${JSON.stringify(falhar ? "Tarefa criada." : "Tarefa pronta.")}`);
      assert.doesNotMatch(texto, /SEGREDO_PESSOAL|fallback|erro/i);
      assert.equal(estadoAcoes.prepares, 1);
      assert.equal(estadoAcoes.execucoes, 1);
      assert.equal(chamadasOllama, falhar ? 1 : 0);
      assert.equal(estado.criacoes.length, 1);
      assert.equal(estado.provedor.entradas.length, 2);
      assert.deepEqual(estado.provedor.entradas[1].resultados, [{ nome: acao.nome, texto: "Tarefa criada." }]);
      assert.ok(estadoCache.invalidacoes.length > 0);
      assert.ok(estadoCache.invalidacoes.every((args) => args[0] === "/" && args[1] === "layout"));
      assert.equal(execucoes.reservar(`${reqId}:c0`, "acao").registro.status, "succeeded");
      const repetida = await POST(criarPedido());
      assert.equal(await repetida.text(), falhar ? "Tarefa criada." : "Tarefa pronta.");
      assert.equal(estadoAcoes.execucoes, 1);
      assert.equal(chamadasOllama, falhar ? 1 : 0);
      assert.equal(estado.criacoes.length, 1);
    });
  }
});

test("assistant: pessoais nunca abrem Flow; idempotência cobre rota, Flow e estados ambíguos", async (t) => {
  process.env.JARVIS_CEREBRO = "cli";
  estado.falharCriacao = false;
  estado.resposta = { tipo: "responder", texto: "Vou cuidar da tarefa." };
  estado.criacoes.length = 0;
  estado.provedor.entradas.length = 0;
  estadoFlow.chamadas = 0;
  t.mock.method(globalThis, "fetch", async () => assert.fail("Cérebro e atalho técnico dispensam classificadores"));
  const criarPedido = (reqId: string, pedido: string) => new Request("http://localhost/api/assistant", { method: "POST", body: JSON.stringify({
    reqId, pedido, messages: [{ role: "assistant", content: "Qual tarefa?" }],
  }) });
  for (const pedido of ["cria uma tarefa no app", "adiciona uma tarefa no projeto da faculdade", "cria uma tarefa de projeto"]) {
    const reqId = randomUUID();
    const req = criarPedido(reqId, pedido);
    assert.deepEqual(await (await assistantPost(req)).json(), { rota: "chat" });
    assert.equal(estado.criacoes.at(-1)?.timeoutMs, 20_000);
    assert.equal(estado.criacoes.at(-1)?.signal, req.signal);
    const chamadas = estado.criacoes.length;
    assert.deepEqual(await (await assistantPost(criarPedido(reqId, pedido))).json(), { rota: "chat" });
    assert.equal(estado.criacoes.length, chamadas);
  }
  assert.equal(estadoFlow.chamadas, 0);
  for (const entrada of estado.provedor.entradas) {
    assert.equal(entrada.summaryForAI, "");
    assert.equal(entrada.lifeSummary, "");
    assert.deepEqual(entrada.tools, []);
  }
  const reqId = randomUUID();
  const tecnico = "crie um endpoint no app Jarvis";
  assert.equal((await (await assistantPost(criarPedido(reqId, tecnico))).json()).rota, "flow");
  assert.equal((await (await assistantPost(criarPedido(reqId, tecnico))).json()).rota, "flow");
  assert.equal(estadoFlow.chamadas, 1);
  for (const tipo of ["rota", "flow"]) {
    for (const status of ["running", "failed"] as const) {
      const id = randomUUID();
      execucoes.reservar(id, tipo);
      if (status === "failed") execucoes.concluir(id, tipo, status, "Efeito ambíguo; consulte o estado.");
      await assistantPost(criarPedido(id, tecnico));
      assert.equal(estadoFlow.chamadas, 1, `${tipo}/${status} não repete`);
    }
  }
});
