import { after, test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";

const root = mkdtempSync(path.join(tmpdir(), "chat-pesquisa-"));
const cwd = process.cwd();
const vaultAnterior = process.env.JARVIS_VAULT;
process.chdir(root);
process.env.JARVIS_VAULT = root;

// Importa o handler real, substituindo só as dependências de Next e as leituras privadas.
// Se o caminho de pesquisa tentar montar contexto, a chamada falha e o teste não recebe 200.
const fontes: Record<string, string> = {
  "teste:financeiro": 'export function summaryForAI() { throw new Error("EXTRATO_PRIVADO não deve ser lido"); }',
  "teste:contexto": 'export function contextForAI() { throw new Error("VAULT_PRIVADO não deve ser lido"); } export function briefingVoz() { throw new Error("briefing indevido"); }',
  "teste:cache": 'export function revalidatePath() { throw new Error("pesquisa não altera dados"); }',
};
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    const substitutos: Record<string, string> = {
      "@/lib/data.ts": "teste:financeiro", "@/lib/context.ts": "teste:contexto", "next/cache": "teste:cache",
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
after(() => {
  hooks.deregister();
  process.chdir(cwd);
  if (vaultAnterior === undefined) delete process.env.JARVIS_VAULT;
  else process.env.JARVIS_VAULT = vaultAnterior;
  rmSync(root, { recursive: true, force: true });
});

test("chat e voz pesquisam diretamente, sem histórico ou contexto, com RESULT, fontes e idempotência", async (t) => {
  const casos = [
    {
      pedido: "quem ganhou a copa de 2022", titulo: "Copa do Mundo FIFA de 2022", termosWiki: "copa 2022",
      trecho: "Trecho público: a Argentina venceu a Copa do Mundo de 2022 contra a França.",
      fonte: "https://pt.wikipedia.org/wiki/Copa%20do%20Mundo%20FIFA%20de%202022",
    },
    {
      pedido: "o que é fotossíntese", titulo: "Fotossíntese", termosWiki: "fotossintese",
      trecho: "Trecho público: a fotossíntese transforma a luz solar em energia química.",
      fonte: "https://pt.wikipedia.org/wiki/Fotoss%C3%ADntese",
    },
    {
      pedido: "pesquisa preço do Civic 2014", titulo: "Preço do Civic 2014", termosWiki: undefined,
      trecho: "Trecho público: o preço do Civic 2014 nesta consulta é de R$ 35.000,00.",
      fonte: "https://example.org/civic-2014",
    },
  ];
  let caso = casos[0];
  const chamadas: { url: string; init?: RequestInit }[] = [];
  const buscar: typeof fetch = async (input, init) => {
    const url = String(input), u = new URL(url);
    chamadas.push({ url, init });
    if (u.origin === "https://pt.wikipedia.org" && u.pathname === "/w/api.php") {
      return Response.json({ query: { search: [{ title: caso.titulo }] } });
    }
    if (url === `https://pt.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(caso.titulo)}`) {
      return Response.json({ extract: caso.trecho });
    }
    if (u.origin === "https://api.duckduckgo.com" && u.pathname === "/") return Response.json({});
    if (u.origin === "https://html.duckduckgo.com" && u.pathname === "/html/") {
      return new Response(caso.termosWiki === undefined ? `<a class="result__a" href="${caso.fonte}">${caso.titulo}</a>` : "");
    }
    if (url === caso.fonte) return new Response(`<main><p>${caso.trecho}</p></main>`);
    if (url === "http://127.0.0.1:11434/api/chat") {
      const body = JSON.parse(String(init?.body));
      assert.equal(body.messages.length, 2);
      assert.match(body.messages[1].content, /Trecho público/);
      assert.deepEqual(JSON.parse(body.messages[1].content), {
        consulta: caso.pedido, fontes: [{ titulo: caso.titulo, url: caso.fonte, trecho: caso.trecho }],
      });
      assert.doesNotMatch(String(init?.body), /HISTORICO_PRIVADO|VAULT_PRIVADO|EXTRATO_PRIVADO|Qual botão|FINANCEIRO/);
      return Response.json({ message: { content: "Resposta factual em português. Outra frase baseada na fonte." } });
    }
    throw new Error(`Rede não prevista: ${url}`);
  };
  t.mock.method(globalThis, "fetch", buscar);
  for (const cenario of casos) {
    caso = cenario;
    const { pedido } = caso;
    for (const rapido of [false, true]) {
      chamadas.length = 0;
      const reqId = randomUUID();
      const criarPedido = () => new Request("http://localhost/api/chat", { method: "POST", body: JSON.stringify({
        reqId, rapido, messages: [
          { role: "user", content: "HISTORICO_PRIVADO" }, { role: "assistant", content: "Qual botão?" },
          { role: "user", content: pedido },
        ],
      }) });
      const res = await POST(criarPedido());
      assert.equal(res.status, 200);
      const raw = await res.text();
      const marcador = "\n\u0001RESULT:";
      assert.ok(raw.startsWith(marcador));
      const texto = JSON.parse(raw.slice(marcador.length));
      assert.match(texto, /^Resposta factual/);
      assert.equal(texto, `Resposta factual em português. Outra frase baseada na fonte.\n\nFontes:\n- ${caso.titulo} — ${caso.fonte}`);
      assert.doesNotMatch(texto, /não entendi|não compreendi/i);
      const urlsEsperadas = caso.termosWiki === undefined ? [
        `https://html.duckduckgo.com/html/?q=${encodeURIComponent(pedido)}`, caso.fonte,
        "http://127.0.0.1:11434/api/chat",
      ] : [
        `https://pt.wikipedia.org/w/api.php?action=query&list=search&format=json&srlimit=1&srsearch=${encodeURIComponent(caso.termosWiki)}`,
        `https://pt.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(caso.titulo)}`,
        `https://api.duckduckgo.com/?q=${encodeURIComponent(pedido)}&format=json&no_html=1`,
        `https://html.duckduckgo.com/html/?q=${encodeURIComponent(pedido)}`,
        "http://127.0.0.1:11434/api/chat",
      ];
      assert.deepEqual(chamadas.map((c) => c.url), urlsEsperadas);
      assert.equal(chamadas.filter((c) => c.init?.method === "POST").length, 1);
      for (const c of chamadas.filter((c) => c.init?.method !== "POST")) {
        const u = new URL(c.url);
        if (u.searchParams.has("srsearch")) assert.equal(u.searchParams.get("srsearch"), caso.termosWiki);
        if (u.searchParams.has("q")) assert.equal(u.searchParams.get("q"), pedido);
        assert.equal(c.init?.body, undefined);
        assert.doesNotMatch(c.url, /HISTORICO_PRIVADO|VAULT_PRIVADO|EXTRATO_PRIVADO|Qual/);
      }
      const repetida = await POST(criarPedido());
      assert.equal(await repetida.text(), texto);
      assert.equal(chamadas.length, urlsEsperadas.length);
    }
  }
});
