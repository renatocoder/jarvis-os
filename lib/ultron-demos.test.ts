import { after, afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const root = mkdtempSync(join(tmpdir(), "ultron-demos-"));
const dist = join(root, "dist"), dados = join(root, "data"), flow = join(root, "flow"), vault = join(root, "vault");
const anterior = process.env.JARVIS_VAULT;
process.env.JARVIS_VAULT = vault;
const { listarDemos, marcarLead, registrarEventoLead, lerLeads, sincronizarFunil, resolverDemo, contadoresDemos } = await import("./ultron-demos.ts");
const { tarefasUltron } = await import("./ultron-flow.ts");
const { atualizarUltron, ErroUltron } = await import("./ultron.ts");

// Executa a rota/action reais, trocando só os diretórios e a fronteira do cache.
const demosUrl = new URL("./ultron-demos.ts", import.meta.url).href;
const rotaUrl = import.meta.resolve("../app/api/ultron/demo/[slug]/route.ts");
const actionUrl = new URL("../app/ultron/actions.ts", import.meta.url).href;
const apiUrl = new URL("../app/api/ultron/route.ts", import.meta.url).href;
const briefingUrl = new URL("./ultron-briefing.ts", import.meta.url).href;
const modulo = (codigo: string) => ({ url: `data:text/javascript,${encodeURIComponent(codigo)}`, shortCircuit: true as const });
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL === briefingUrl && specifier === "./ia.ts") return modulo("export const limiteClaude = () => ({ estado: 'ausente', janelas: [] }); export const limiteCodex = () => null;");
    if (context.parentURL === rotaUrl && specifier.endsWith("/lib/ultron-demos.ts")) {
      return modulo(`import { resolverDemo as resolver } from ${JSON.stringify(demosUrl)}; export const resolverDemo = (slug, arquivo) => resolver(slug, arquivo, ${JSON.stringify(dist)});`);
    }
    if (context.parentURL === actionUrl && specifier === "next/cache") return modulo("export function revalidatePath() {}");
    if (context.parentURL === actionUrl && specifier.endsWith("/lib/ultron-demos.ts")) {
      return modulo(`import { marcarLead as marcar, registrarEventoLead as registrar, sincronizarFunil as sincronizar } from ${JSON.stringify(demosUrl)};
        export const marcarLead = (slug, status) => marcar(slug, status, ${JSON.stringify(dist)}, ${JSON.stringify(dados)});
        export const registrarEventoLead = (slug, evento, _dist, _dados, reqId) => registrar(slug, evento, ${JSON.stringify(dist)}, ${JSON.stringify(dados)}, reqId);
        export const sincronizarFunil = () => sincronizar(${JSON.stringify(dist)}, ${JSON.stringify(dados)});`);
    }
    if (context.parentURL === apiUrl && specifier === "next/server") return modulo("export async function connection() {}");
    if (context.parentURL === apiUrl && specifier.endsWith("/lib/ultron-demos.ts")) {
      return modulo(`import { listarDemos as listar } from ${JSON.stringify(demosUrl)}; export const listarDemos = () => listar(${JSON.stringify(dist)}, ${JSON.stringify(dados)});`);
    }
    if (context.parentURL === apiUrl && specifier.endsWith("/lib/ultron-flow.ts")) return modulo("export const tarefasUltron = () => [];");
    return nextResolve(specifier, context);
  },
});
const { GET } = await import("../app/api/ultron/demo/[slug]/route.ts");
const { marcarDemo, registrarEventoDemo } = await import("../app/ultron/actions.ts");
const { GET: consultarUltron } = await import("../app/api/ultron/route.ts");
hooks.deregister();

beforeEach(() => {
  for (const pasta of [dist, dados, flow, vault]) mkdirSync(pasta, { recursive: true });
});
afterEach(() => {
  for (const arquivo of readdirSync(root)) rmSync(join(root, arquivo), { recursive: true, force: true });
});
after(() => {
  rmSync(root, { recursive: true, force: true });
  if (anterior === undefined) delete process.env.JARVIS_VAULT;
  else process.env.JARVIS_VAULT = anterior;
});

function demo(slug: string) {
  const pasta = join(dist, slug);
  mkdirSync(pasta);
  writeFileSync(join(pasta, "index.html"), '<!doctype html><html><body><img src="./logo.svg"><h1>Demo</h1></body></html>');
  return pasta;
}
const listar = () => listarDemos(dist, dados);
const marcar = (slug: string, status: Parameters<typeof marcarLead>[1]) => marcarLead(slug, status, dist, dados);
const sincronizar = () => sincronizarFunil(dist, dados);
const requisicao = (slug: string, arquivo?: string) => GET(
  new Request(`http://localhost/api/ultron/demo/${encodeURIComponent(slug)}${arquivo === undefined ? "" : `?arquivo=${encodeURIComponent(arquivo)}`}`),
  { params: Promise.resolve({ slug }) },
);

test("lista demos, deriva nomes, usa o dia em Brasília e lê mensagem/marca opcionais", () => {
  const com = demo("barba-brasilia"), sem = demo("studio-corte");
  writeFileSync(join(com, "whatsapp.txt"), "Olá! Preparei sua demo.");
  writeFileSync(join(com, "marca.json"), JSON.stringify({ nome: "Barba", cor: "azul" }));
  const em = new Date("2026-11-02T01:00:00Z");
  utimesSync(com, em, em); utimesSync(sem, em, em);
  assert.deepEqual(listar(), [
    { slug: "barba-brasilia", nome: "Barba Brasilia", data: "2026-11-01", whatsapp: "Olá! Preparei sua demo.", marca: { nome: "Barba", cor: "azul" }, status: "gerada", eventos: [], statusContato: "sem contato" },
    { slug: "studio-corte", nome: "Studio Corte", data: "2026-11-01", whatsapp: "", marca: null, status: "gerada", eventos: [], statusContato: "sem contato" },
  ]);
  assert.deepEqual(listarDemos(join(root, "ausente"), dados), []);
});

test("ignora entradas inseguras e trata marca corrompida como ausente", () => {
  const pasta = demo("valida"), fora = join(root, "dist-evil");
  mkdirSync(fora);
  symlinkSync(fora, join(dist, "externa"));
  mkdirSync(join(dist, "A B"));
  mkdirSync(join(dist, "x".repeat(65)));
  writeFileSync(join(dist, "solto"), "arquivo");
  writeFileSync(join(pasta, "marca.json"), "{corrompido");
  assert.deepEqual(listar().map((d) => [d.slug, d.marca]), [["valida", null]]);
  assert.equal(resolverDemo("../x", "index.html", dist), null);
});

test("metadados por symlink não são lidos", () => {
  const pasta = demo("valida"), fora = join(root, "mensagem.txt");
  writeFileSync(fora, "não ler");
  symlinkSync(fora, join(pasta, "whatsapp.txt"));
  symlinkSync(fora, join(pasta, "marca.json"));
  assert.equal(listar()[0].whatsapp, "");
  assert.equal(listar()[0].marca, null);
});

test("marcar valida etapa e slug antes de criar o arquivo e persiste o formato novo", () => {
  demo("barba");
  for (const [slug, status] of [["barba", "inválido"], ["inexistente", "contatada"], ["../barba", "contatada"], ["barba/x", "contatada"]]) {
    assert.throws(() => marcar(slug, status as Parameters<typeof marcar>[1]), ErroUltron);
  }
  const arquivo = join(dados, "ultron-leads.json");
  assert.equal(existsSync(arquivo), false);
  assert.equal(marcar("barba", "contatada").repetido, false);
  const texto = readFileSync(arquivo, "utf8");
  const salvo = JSON.parse(texto);
  assert.deepEqual(Object.keys(salvo[0]).sort(), ["em", "eventos", "slug", "status"]);
  assert.deepEqual(salvo[0].eventos, []);
  assert.equal(salvo[0].slug, "barba");
  assert.equal(salvo[0].status, "contatada");
  assert.ok(Number.isFinite(Date.parse(salvo[0].em)));
  assert.equal(marcar("barba", "contatada").repetido, true);
  assert.equal(readFileSync(arquivo, "utf8"), texto);
  assert.deepEqual(readdirSync(dados), ["ultron-leads.json"]);
  assert.equal(listar()[0].status, "contatada");
});

const emEvento = "2026-11-03T15:00:00.000Z";
const evento = { tipo: "enviada", em: emEvento, nota: "  Nota fictícia  " };
const registrar = (slug: string, entrada: unknown = evento, reqId?: string) => registrarEventoLead(slug, entrada, dist, dados, reqId);

test("migra arquivo antigo na gravação, descarta extras e usa permissão 0600", () => {
  demo("demo-ficticia");
  const arquivo = join(dados, "ultron-leads.json"), em = "2026-11-02T15:00:00.000Z";
  writeFileSync(arquivo, JSON.stringify([{ slug: "demo-ficticia", status: "venda", em, extra: "descartar" }]));
  assert.deepEqual(lerLeads(dados), [{ slug: "demo-ficticia", status: "venda", em, eventos: [] }]);
  assert.equal(registrar("demo-ficticia").repetido, false);
  const salvo = JSON.parse(readFileSync(arquivo, "utf8"));
  assert.deepEqual(salvo, [{ slug: "demo-ficticia", status: "venda", em, eventos: [{ tipo: "enviada", em: emEvento, nota: "Nota fictícia" }] }]);
  assert.equal(statSync(arquivo).mode & 0o777, 0o600);
  assert.equal(listar()[0].statusContato, "enviada");
  assert.equal(listar()[0].status, "venda");
  assert.deepEqual(readdirSync(dados), ["ultron-leads.json"]);
});

test("eventos não alteram contadores e marcarLead preserva eventos e reqIds", () => {
  demo("demo-ficticia");
  const antes = sincronizar().funil;
  registrar("demo-ficticia", { tipo: "respondeu", em: emEvento }, "pedido-1");
  assert.deepEqual(sincronizar().funil, antes);
  const historico = lerLeads(dados)[0];
  marcar("demo-ficticia", "demo vista");
  assert.deepEqual(lerLeads(dados)[0].eventos, historico.eventos);
  assert.deepEqual(lerLeads(dados)[0].reqIds, historico.reqIds);
  assert.equal(registrar("demo-ficticia", evento, "pedido-1").repetido, true);
  assert.equal(listar()[0].statusContato, "respondeu");
  assert.equal(listar()[0].status, "demo vista");
});

test("recusa slug inexistente, travessia, symlink e evento inválido sem alterar arquivo", () => {
  demo("demo-ficticia");
  registrar("demo-ficticia");
  symlinkSync(join(dist, "demo-ficticia"), join(dist, "atalho"));
  const arquivo = join(dados, "ultron-leads.json"), antes = readFileSync(arquivo, "utf8");
  for (const slug of ["ausente", "../demo-ficticia", "atalho"]) {
    assert.throws(() => registrar(slug), (erro) => erro instanceof ErroUltron && erro.message === "Demo não encontrada.");
    assert.equal(readFileSync(arquivo, "utf8"), antes);
  }
  for (const invalido of [{ ...evento, extra: "não" }, { ...evento, tipo: "outro" }, { ...evento, nota: "a".repeat(281) }]) {
    assert.throws(() => registrar("demo-ficticia", invalido), ErroUltron);
    assert.equal(readFileSync(arquivo, "utf8"), antes);
  }
});

test("JSON corrompido ou histórico inválido não é sobrescrito", () => {
  demo("demo-ficticia");
  const arquivo = join(dados, "ultron-leads.json");
  for (const texto of ["{corrompido", "{}", JSON.stringify([{ slug: "demo-ficticia", status: "gerada", em: emEvento, eventos: [{ ...evento, extra: true }] }])]) {
    writeFileSync(arquivo, texto);
    assert.throws(() => lerLeads(dados), ErroUltron);
    assert.throws(() => registrar("demo-ficticia"), ErroUltron);
    assert.throws(() => marcar("demo-ficticia", "venda"), ErroUltron);
    assert.equal(readFileSync(arquivo, "utf8"), texto);
    assert.deepEqual(readdirSync(dados), ["ultron-leads.json"]);
  }
});

test("reqId repetido não regrava; parar é terminal e aceita repetição da requisição", () => {
  demo("demo-ficticia");
  const parar = { tipo: "parar", em: emEvento };
  assert.equal(registrar("demo-ficticia", parar, "pedido-parar").repetido, false);
  const arquivo = join(dados, "ultron-leads.json"), antes = readFileSync(arquivo, "utf8");
  assert.equal(registrar("demo-ficticia", parar, "pedido-parar").repetido, true);
  assert.equal(lerLeads(dados)[0].eventos.length, 1);
  assert.equal(readFileSync(arquivo, "utf8"), antes);
  assert.throws(() => registrar("demo-ficticia", { tipo: "follow_up", em: "2026-11-04T15:00:00Z" }), ErroUltron);
  assert.equal(readFileSync(arquivo, "utf8"), antes);
});

test("201º evento remove o mais antigo e mantém no máximo 20 reqIds no arquivo", () => {
  demo("demo-ficticia");
  for (let i = 0; i <= 200; i++) {
    registrar("demo-ficticia", { tipo: "follow_up", em: new Date(Date.parse(emEvento) + i * 1000).toISOString() }, `pedido-${i}`);
  }
  const lead = lerLeads(dados)[0];
  assert.equal(lead.eventos.length, 200);
  assert.equal(lead.eventos[0].em, "2026-11-03T15:00:01.000Z");
  assert.deepEqual(lead.reqIds, Array.from({ length: 20 }, (_, i) => `pedido-${i + 181}`));
});

test("action registra sem mudar o funil e retorna só confirmação ou erro", async () => {
  demo("demo-ficticia");
  const funil = sincronizar().funil;
  assert.deepEqual(await registrarEventoDemo("demo-ficticia", "enviada", "Nota fictícia", "evento-1"), { repetido: false, mensagem: "Evento registrado." });
  assert.equal((await registrarEventoDemo("demo-ficticia", "enviada", "Nota fictícia", "evento-1")).repetido, true);
  assert.deepEqual(sincronizar().funil, funil);
  assert.equal(lerLeads(dados)[0].eventos.length, 1);
  assert.ok((await registrarEventoDemo("../demo-ficticia", "enviada", "", "evento-2")).erro);
  assert.ok((await registrarEventoDemo("demo-ficticia", "enviada", "\nnota", "evento-2")).erro);
  assert.ok((await registrarEventoDemo("demo-ficticia", "enviada", "", "")).erro);
  assert.equal(lerLeads(dados)[0].eventos.length, 1);
});

test("API inclui somente slug, statusContato e eventos dos leads com no-store", async () => {
  demo("demo-ficticia");
  registrar("demo-ficticia", evento, "evento-api");
  const resposta = await consultarUltron();
  assert.equal(resposta.status, 200);
  assert.equal(resposta.headers.get("cache-control"), "no-store");
  assert.deepEqual((await resposta.json()).leads, [{ slug: "demo-ficticia", statusContato: "enviada", eventos: [{ tipo: "enviada", em: emEvento, nota: "Nota fictícia" }] }]);
  writeFileSync(join(dados, "ultron-leads.json"), "{corrompido");
  const indisponivel = await consultarUltron();
  assert.equal(indisponivel.status, 503);
  assert.equal(indisponivel.headers.get("cache-control"), "no-store");
});

test("contadores são cumulativos, inclusive demo vista e venda", () => {
  for (const slug of ["nova", "contato", "resposta", "vista", "vendida"]) demo(slug);
  marcar("contato", "contatada"); marcar("resposta", "respondeu");
  marcar("vista", "demo vista"); marcar("vendida", "venda");
  assert.deepEqual(contadoresDemos(listar()), { demos: 5, contatados: 4, respostas: 3, vendas: 1 });
});

test("sincronização usa valores absolutos em um lote e repete sem regravar a nota", () => {
  demo("vendida"); marcar("vendida", "venda");
  atualizarUltron({ campo: "leads", valor: 9 });
  const primeira = sincronizar();
  assert.equal(primeira.repetido, false);
  assert.deepEqual(primeira.funil, { leads: 9, demos: 1, contatados: 1, respostas: 1, vendas: 1, receita: 0 });
  const arquivo = join(vault, "trabalho/ultron/funil.md"), nota = readFileSync(arquivo, "utf8");
  assert.match(nota, /^req_ids: demos-[\da-f]{32}$/m);
  const segunda = sincronizar();
  assert.equal(segunda.repetido, true);
  assert.deepEqual(segunda.funil, primeira.funil);
  assert.equal(readFileSync(arquivo, "utf8"), nota);
});

test("action devolve repetido e não soma contatos/respostas de novo", async () => {
  demo("barba");
  assert.equal((await marcarDemo("barba", "contatada")).repetido, false);
  assert.equal((await marcarDemo("barba", "contatada")).repetido, true);
  assert.equal((await marcarDemo("barba", "respondeu")).repetido, false);
  assert.equal((await marcarDemo("barba", "respondeu")).repetido, true);
  assert.equal(sincronizar().funil.contatados, 1);
  assert.equal(sincronizar().funil.respostas, 1);
  assert.ok((await marcarDemo("../barba", "respondeu")).erro);
});

test("hash de um retrato antigo não bloqueia a correção dos contadores", () => {
  demo("barba");
  assert.equal(sincronizar().funil.contatados, 0);
  marcar("barba", "contatada");
  assert.equal(sincronizar().funil.contatados, 1);
  marcar("barba", "gerada");
  assert.equal(sincronizar().funil.contatados, 0);
  assert.equal(sincronizar().repetido, true);
  marcar("barba", "contatada");
  assert.equal(sincronizar().funil.contatados, 1);
  assert.equal(sincronizar().repetido, true);
  atualizarUltron({ campo: "contatados", valor: 8 });
  assert.equal(sincronizar().funil.contatados, 1);
  rmSync(join(dist, "barba"), { recursive: true });
  assert.equal(sincronizar().funil.demos, 0);
});

test("resolver recusa travessia, codificação, symlinks e prefixo irmão", () => {
  const pasta = demo("barba"), irmao = join(root, "dist-evil");
  mkdirSync(irmao); writeFileSync(join(irmao, "index.html"), "fora");
  symlinkSync(irmao, join(dist, "externa"));
  symlinkSync(join(irmao, "index.html"), join(pasta, "logo.svg"));
  assert.equal(resolverDemo("barba", "index.html", dist), join(pasta, "index.html"));
  for (const slug of ["..", "%2e%2e", "../dist-evil", "externa", "A B", "barba/x"]) {
    assert.equal(resolverDemo(slug, "index.html", dist), null, slug);
  }
  for (const arquivo of ["..", "%2e%2e", "../index.html", "logo.svg", "whatsapp.txt", "marca.json", "style.css", "toString"]) {
    assert.equal(resolverDemo("barba", arquivo, dist), null, arquivo);
  }
  rmSync(join(pasta, "index.html"));
  symlinkSync(join(irmao, "index.html"), join(pasta, "index.html"));
  assert.equal(resolverDemo("barba", "index.html", dist), null);
});

test("rota serve HTML e logo com MIME explícito, sem cache e com sandbox", async () => {
  const pasta = demo("barba");
  writeFileSync(join(pasta, "logo.svg"), '<svg xmlns="http://www.w3.org/2000/svg"></svg>');
  const html = await requisicao("barba");
  assert.equal(html.status, 200);
  assert.equal(html.headers.get("content-type"), "text/html; charset=utf-8");
  assert.equal(html.headers.get("cache-control"), "no-store");
  assert.equal(html.headers.get("x-content-type-options"), "nosniff");
  const csp = "frame-ancestors 'self' http://127.0.0.1:3100 http://localhost:3100; sandbox allow-scripts";
  assert.equal(html.headers.get("content-security-policy"), csp);
  assert.match(await html.text(), /src="data:image\/svg\+xml;base64,/);
  const logo = await requisicao("barba", "logo.svg");
  assert.equal(logo.status, 200);
  assert.equal(logo.headers.get("content-type"), "image/svg+xml");
  assert.equal(logo.headers.get("content-security-policy"), csp);
  assert.match(await logo.text(), /<svg/);
  for (const [slug, arquivo] of [["../dist-evil", "index.html"], ["barba", "whatsapp.txt"], ["barba", "style.css"], ["ausente", "index.html"]]) {
    const res = await requisicao(slug, arquivo);
    assert.equal(res.status, 404);
    assert.equal(await res.text(), "Não encontrado.");
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    assert.equal(res.headers.get("content-security-policy"), csp);
  }
});

test("Flow inclui marcador vivo do Ultron com tid e elimina duplicatas", () => {
  const agora = Date.parse("2026-11-02T15:00:00Z");
  const marcador = { projeto: "ultron-lp", pedido: "Gerar landing", tid: "t9", pid: process.pid, inicio: agora - 120000, fase: "dev codex" };
  writeFileSync(join(flow, "rodando-codex-t9"), JSON.stringify(marcador));
  writeFileSync(join(flow, "t9.json"), JSON.stringify({ projeto: "ultron-lp", pedido: "Duplicada" }));
  writeFileSync(join(flow, "rodando-codex-t8"), JSON.stringify({ ...marcador, projeto: "jarvis", tid: "t8" }));
  writeFileSync(join(flow, "rodando-invalido.json"), JSON.stringify({ projeto: "ultron-lp", pedido: "Sem PID" }));
  assert.deepEqual(tarefasUltron(flow, agora), [{ id: "t9", tid: "t9", projeto: "ultron-lp", estado: "rodando", resumo: "Gerar landing", idadeMin: 2 }]);
});
