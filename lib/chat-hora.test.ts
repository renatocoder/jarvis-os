import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = mkdtempSync(join(tmpdir(), "chat-hora-"));
const cwd = process.cwd();
const anteriores = { JARVIS_VAULT: process.env.JARVIS_VAULT, JARVIS_CEREBRO: process.env.JARVIS_CEREBRO };
process.chdir(root);
process.env.JARVIS_VAULT = root;
delete process.env.JARVIS_CEREBRO;

// Handler e ações reais, com contexto fictício e rede substituída nos testes.
const fontes: Record<string, string> = {
  "teste:hora-financeiro": `
    export const estado = { leituras: 0 };
    export function summaryForAI() { estado.leituras++; return "FINANCEIRO_FICTICIO"; }
  `,
  "teste:hora-contexto": `
    export const estado = { leituras: 0 };
    export function contextForAI() { estado.leituras++; return "AGENDA_FICTICIA: aula às 14h, prova às 16h."; }
    export function briefingVoz() { throw new Error("briefing indevido"); }
  `,
  "teste:hora-cache": 'export function revalidatePath() { throw new Error("consulta não altera dados"); }',
};
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    const substitutos: Record<string, string> = {
      "@/lib/data.ts": "teste:hora-financeiro", "@/lib/context.ts": "teste:hora-contexto", "next/cache": "teste:hora-cache",
    };
    if (substitutos[specifier]) return { url: substitutos[specifier], shortCircuit: true };
    if (specifier.startsWith("@/")) return nextResolve(new URL(`../${specifier.slice(2)}`, import.meta.url).href, context);
    return nextResolve(specifier, context);
  },
  load(url, context, nextLoad) {
    if (fontes[url]) return { format: "module", source: fontes[url], shortCircuit: true };
    return nextLoad(url, context);
  },
});
const { POST } = await import("../app/api/chat/route.ts");
const { ACOES } = await import("./acoes.ts");
const moduloFinanceiro = "teste:hora-financeiro", moduloContexto = "teste:hora-contexto";
const financeiro = await import(moduloFinanceiro) as { estado: { leituras: number } };
const contexto = await import(moduloContexto) as { estado: { leituras: number } };
after(() => {
  hooks.deregister();
  process.chdir(cwd);
  for (const [chave, valor] of Object.entries(anteriores)) {
    if (valor === undefined) delete process.env[chave];
    else process.env[chave] = valor;
  }
  rmSync(root, { recursive: true, force: true });
});

const requisicao = (pedido: string, voz = false, images?: string[], reqId = randomUUID()) => new Request("http://localhost/api/chat", {
  method: "POST", body: JSON.stringify({ reqId, voz, messages: [{ role: "user", content: pedido, ...(images ? { images } : {}) }] }),
});
const resultado = (raw: string): string => {
  const marcador = "\n\u0001RESULT:";
  assert.ok(raw.startsWith(marcador), raw);
  return JSON.parse(raw.slice(marcador.length));
};

test("chat e voz respondem fusos antes de montar contexto, sem rede, com idempotência", async (t) => {
  t.mock.method(globalThis, "fetch", async () => { throw new Error("consulta de fuso não usa rede"); });
  for (const voz of [false, true]) {
    for (const pedido of ["que horas são no Japão?", "que horas são no Japão agora", "que horas são no Japão hoje", "que horas são em Tóquio agora"]) {
      const reqId = randomUUID();
      const res = await POST(requisicao(pedido, voz, undefined, reqId));
      assert.equal(res.status, 200);
      const texto = resultado(await res.text());
      assert.match(texto, /^Em Tóquio são \d{2}:\d{2} de /);
      assert.equal(await (await POST(requisicao(pedido, voz, undefined, reqId))).text(), texto);
    }
    const desconhecido = await POST(requisicao("que horas são em Narnia", voz));
    assert.equal(resultado(await desconhecido.text()), "Não sei o fuso de Narnia, diga o nome de uma cidade grande.");
  }
  assert.equal(contexto.estado.leituras, 0);
  assert.equal(financeiro.estado.leituras, 0);
});

test("aula, prova e hora local chegam ao modelo com o contexto anterior; imagem também segue o fluxo anterior", async (t) => {
  const pedidos = ["que horas é minha aula da faculdade", "que dia é a prova de cálculo", "que horas são aí?", "que horas são?", "que horas são agora"];
  let chamadas = 0;
  t.mock.method(globalThis, "fetch", async (input: string | URL | Request, init?: RequestInit) => {
    assert.equal(String(input), "http://127.0.0.1:11434/api/chat");
    const body = JSON.parse(String(init?.body));
    assert.match(body.messages[0].content, /AGENDA_FICTICIA/);
    assert.equal(body.model, body.messages.at(-1).images ? (process.env.OLLAMA_VISION_MODEL ?? "gemma3:4b") : (process.env.OLLAMA_MODEL ?? "qwen2.5:7b"));
    chamadas++;
    return new Response(JSON.stringify({ message: { content: "Resposta pelo contexto pessoal." }, done: true }) + "\n");
  });
  for (const pedido of pedidos) {
    const res = await POST(requisicao(pedido));
    assert.equal(res.status, 200);
    assert.equal(await res.text(), "Resposta pelo contexto pessoal.");
  }
  const imagem = await POST(requisicao("que horas são no Japão?", false, ["/9j/2Q=="]));
  assert.equal(await imagem.text(), "Resposta pelo contexto pessoal.");
  assert.equal(chamadas, pedidos.length + 1);
});

test("jogo do Flamengo continua na pesquisa, sem virar fuso desconhecido", async (t) => {
  const antes = contexto.estado.leituras;
  t.mock.method(ACOES.pesquisar_web, "run", (args: Record<string, unknown>) => {
    assert.equal(args.consulta, "que horas é o jogo do Flamengo");
    return "O jogo começa às 20h.";
  });
  t.mock.method(globalThis, "fetch", async () => { throw new Error("rede real indevida"); });
  for (const voz of [false, true]) {
    const res = await POST(requisicao("que horas é o jogo do Flamengo", voz));
    assert.equal(resultado(await res.text()), "O jogo começa às 20h.");
  }
  assert.equal(contexto.estado.leituras, antes);
});
