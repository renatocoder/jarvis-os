// Mede o controle.html de verdade num Chromium (dados falsos): sem rolagem horizontal da página e botões de ação com 44 px+.
// Sem Chromium no sistema, o teste é PULADO com aviso (nunca passa em silêncio). Defina CONTROLE_CHROME para apontar um binário.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";

const TELAS = join(import.meta.dirname, "../../desktop/telas");
const ID = (n: number) => `t110400000${n}-abcdef1${n}`;

function chromium(): string | null {
  const candidatos = [process.env.CONTROLE_CHROME, process.env.EA_CHROME, "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome", "/usr/bin/google-chrome-stable"];
  const base = join(homedir(), ".cache", "ms-playwright");
  if (existsSync(base)) for (const d of readdirSync(base).filter((n) => /^chromium-\d+$/.test(n)).sort().reverse()) candidatos.push(join(base, d, "chrome-linux64", "chrome"));
  return candidatos.find((c) => c && existsSync(c)) ?? null;
}

const pedidoLongo = "Ajustar a tela de controle para mostrar o resultado completo da revisão cruzada com {item.nome} e uma_palavra_enorme_sem_espacos_para_forcar_quebra_em_telas_pequenas ".repeat(2);
const tarefas = [
  { estado: "aprovacao", projeto: "jarvis" }, { estado: "falhou", projeto: "webapp" }, { estado: "recusada", projeto: "jarvis" },
  { estado: "interrompida", projeto: "ultron-lp" }, { estado: "rodando", projeto: "jarvis" },
].map((t, i) => ({ id: ID(i), pedido: pedidoLongo, nivel: "M", dev: "claude", em: Date.now(), motivo: "", pipeline: [{ id: "dev", estado: "ok", fornecedor: "claude", inicial: "C", dur: 1000 }], ...t }));

const respostas: Record<string, unknown> = {
  "/dados/orquestrador": { agora: Date.now(), tarefas, agentes: [], log: { id: tarefas[0].id, texto: "log" } },
  "/dados/flow/operacao": { autoAprovar: true, filaPausada: false, aprovacoes: [{ id: tarefas[0].id, sha: "abc1234def5678", pedido: "x", projeto: "jarvis" }] },
  "/dados/flow/projetos": ["jarvis", "webapp"], "/dados/projetos": [], "/dados/ultron": { tarefas: [] },
  "/dados/central": { sistema: {} }, "/dados/painel": {}, "/dados/voz": { daemon: false }, "/api/avisos": { itens: [] },
};

test("controle.html: sem rolagem horizontal em 390/900/1440 px e botões de ação com 44 px+", async (t) => {
  const exe = chromium();
  if (!exe) {
    const aviso = "Chromium não encontrado: medição visual do controle.html NÃO executada (defina CONTROLE_CHROME)";
    console.warn(aviso); t.skip(aviso); return;
  }
  const { chromium: pw } = await import("playwright-core");
  const srv = createServer((req, res) => {
    const caminho = (req.url ?? "").split("?")[0];
    const arquivo = caminho === "/controle.html" ? "controle.html" : caminho === "/obsidiana.css" ? "obsidiana.css" : caminho === "/menu.js" ? "menu.js" : "";
    if (arquivo) {
      res.setHeader("Content-Type", arquivo.endsWith(".css") ? "text/css" : arquivo.endsWith(".js") ? "text/javascript" : "text/html; charset=utf-8");
      res.end(readFileSync(join(TELAS, arquivo))); return;
    }
    res.setHeader("Content-Type", "application/json");
    if (caminho in respostas) res.end(JSON.stringify(respostas[caminho])); else { res.statusCode = 404; res.end("{}"); }
  });
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
  const porta = (srv.address() as { port: number }).port;
  const browser = await pw.launch({ executablePath: exe, headless: true });
  try {
    for (const largura of [390, 900, 1440]) {
      const page = await browser.newPage({ viewport: { width: largura, height: 900 } });
      await page.goto(`http://127.0.0.1:${porta}/controle.html`);
      await page.waitForFunction(() => document.querySelectorAll("#tarefas tr").length >= 5 && document.querySelectorAll("#tarefas .acoes button").length >= 3, null, { timeout: 15000 });
      const m = await page.evaluate(() => ({
        scroll: document.documentElement.scrollWidth, inner: window.innerWidth,
        alturas: [...document.querySelectorAll("#tarefas .acoes button, .acoes #op-auto, .acoes #op-fila, .acoes #op-reiniciar")].map((b) => b.getBoundingClientRect().height),
      }));
      assert.ok(m.scroll <= m.inner, `${largura}px: scrollWidth ${m.scroll} > innerWidth ${m.inner}`);
      assert.ok(m.alturas.length >= 6, `${largura}px: botões de ação não renderizaram (${m.alturas.length})`);
      assert.ok(m.alturas.every((h) => h >= 44), `${largura}px: botão com altura menor que 44 px: ${m.alturas.join(",")}`);
      await page.close();
    }
  } finally {
    await browser.close();
    srv.close();
  }
});

test("central.html: cartões cabem em 390/900/1440 px e controles têm alvo de 44 px", async (t) => {
  const exe = chromium();
  if (!exe) {
    const aviso = "Chromium não encontrado: medição visual da central.html NÃO executada (defina CONTROLE_CHROME)";
    console.warn(aviso);t.skip(aviso);return;
  }
  const { chromium: pw } = await import("playwright-core");
  const agora = Date.now();
  const dados: Record<string, unknown> = {
    "/dados/central": { rotina: [], sistema: { cpu: 25, ram: 70, disco: 50,
      gpu: { used_percentage: 40, memory_used: 12345, memory_total: 24576 },
      processos: Array.from({ length: 5 }, (_, i) => ({ nome: "processo_com_nome_muito_longo_".repeat(5) + i, mb: 10240 - i })),
    } },
    "/dados/cotas": { janelas: [
      ...["claude", "codex"].flatMap((fornecedor) => ["5h", "7d"].map((janela) => ({ fornecedor, janela }))),
      { fornecedor: "gemini", janela: "7d" }, { fornecedor: "Claude/GPT (agy)", janela: "7d" },
    ].map((j, i) => ({ ...j, usado: i === 0 ? 100 : 90, lidaEm: agora, renovaEm: agora + 27 * 3600_000, estado: "ok" })) },
    "/dados/voz": { daemon: false }, "/api/avisos": { itens: [], naoLidos: 0 },
  };
  const srv = createServer((req, res) => {
    const caminho = (req.url ?? "").split("?")[0];
    if (["/central.html", "/obsidiana.css", "/menu.js"].includes(caminho)) {
      res.setHeader("Content-Type", caminho.endsWith(".css") ? "text/css" : caminho.endsWith(".js") ? "text/javascript" : "text/html; charset=utf-8");
      res.end(readFileSync(join(TELAS, caminho.slice(1))));return;
    }
    res.setHeader("Content-Type", "application/json");res.end(JSON.stringify(dados[caminho] ?? {}));
  });
  await new Promise<void>((ok) => srv.listen(0, "127.0.0.1", ok));
  const browser = await pw.launch({ executablePath: exe, headless: true });
  try {
    for (const largura of [390, 900, 1440]) {
      const page = await browser.newPage({ viewport: { width: largura, height: 900 } });
      await page.goto(`http://127.0.0.1:${(srv.address() as { port: number }).port}/central.html`);
      await page.waitForFunction(() => document.querySelectorAll("#cotas .medida").length === 6 && document.querySelectorAll("#processos li").length === 5);
      for (const dialogo of [false, true]) {
        if (dialogo) await page.locator("#pedido-rapido button").click();
        const m = await page.evaluate(() => ({
          scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth,
          alvos: [...document.querySelectorAll("a, button, input, textarea")].filter((e) => e.getClientRects().length).map((e) => {
            const r = e.getBoundingClientRect();return { largura: r.width, altura: r.height };
          }),
        }));
        assert.ok(m.scroll <= m.client, `${largura}px: scrollWidth ${m.scroll} > clientWidth ${m.client}`);
        assert.ok(m.alvos.length > 5);
        assert.ok(m.alvos.every((r) => r.largura >= 44 && r.altura >= 44), `${largura}px: alvo menor que 44 px`);
      }
      await page.close();
    }
  } finally { await browser.close();srv.close(); }
});
