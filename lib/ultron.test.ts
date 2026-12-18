import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";

const root = mkdtempSync(path.join(tmpdir(), "ultron-"));
const flowRoot = path.join(root, "flow");
const arquivo = path.join(root, "trabalho/ultron/funil.md");
const vaultAnterior = process.env.JARVIS_VAULT;
process.env.JARVIS_VAULT = root;
const u = await import("./ultron.ts");
const { tarefasUltron } = await import("./ultron-flow.ts");

// Simula só as fronteiras HTTP/cache do Next. A rota e a action usam os módulos
// reais de dados; o Flow da rota é ligado à raiz temporária, nunca à fila pessoal.
const rota = new URL("../app/api/ultron/route.ts", import.meta.url).href;
const actionUrl = new URL("../app/ultron/actions.ts", import.meta.url).href;
const flowUrl = new URL("./ultron-flow.ts", import.meta.url).href;
const briefingUrl = new URL("./ultron-briefing.ts", import.meta.url).href;
const modulo = (codigo: string) => ({ url: `data:text/javascript,${encodeURIComponent(codigo)}`, shortCircuit: true as const });
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL === briefingUrl && specifier === "./ia.ts") return modulo("export const limiteClaude = () => ({ estado: 'ausente', janelas: [] }); export const limiteCodex = () => null;");
    if (context.parentURL === rota && specifier === "next/server") return modulo("export async function connection() {}");
    if (context.parentURL === actionUrl && specifier === "next/cache") return modulo("export function revalidatePath() {}");
    if (context.parentURL === rota && specifier === "../../../lib/ultron-flow.ts") {
      return modulo(`import { tarefasUltron as ler } from ${JSON.stringify(flowUrl)}; export const tarefasUltron = () => ler(${JSON.stringify(flowRoot)});`);
    }
    return nextResolve(specifier, context);
  },
});
const { GET } = await import("../app/api/ultron/route.ts");
const { registrarUltron } = await import("../app/ultron/actions.ts");
hooks.deregister();

const inicial = "---\ninicio: 2026-11-02\nprazo_dias: 14\nmeta_demos: 5\nleads: 0\ndemos: 0\ncontatados: 0\nrespostas: 0\nvendas: 0\nreceita: 0.00\n---\n";
const ler = () => readFileSync(arquivo, "utf8");
const iniciar = () => u.lerUltron("2026-11-02");
const venda = (valor: unknown, reqId: string) => u.atualizarUltron([
  { campo: "vendas", delta: 1, reqId }, { campo: "receita", delta: valor, reqId },
]);

beforeEach(() => {
  rmSync(path.join(root, "trabalho"), { recursive: true, force: true });
  rmSync(flowRoot, { recursive: true, force: true });
  mkdirSync(flowRoot, { recursive: true });
});
after(() => {
  rmSync(root, { recursive: true, force: true });
  if (vaultAnterior === undefined) delete process.env.JARVIS_VAULT;
  else process.env.JARVIS_VAULT = vaultAnterior;
});

test("cria somente o frontmatter conhecido, com os zeros, e preserva a nota na releitura", () => {
  assert.equal(existsSync(arquivo), false);
  const dados = iniciar();
  assert.equal(ler(), inicial);
  assert.deepEqual(dados.funil, { leads: 0, demos: 0, contatados: 0, respostas: 0, vendas: 0, receita: 0 });
  assert.equal(dados.meta_demos, 5);
  iniciar();
  assert.equal(ler(), inicial);
});

test("leitura do briefing não cria nota e preserva uma nota existente", () => {
  assert.deepEqual(u.lerUltron("2026-11-02", { somenteLeitura: true }).funil, { leads: 0, demos: 0, contatados: 0, respostas: 0, vendas: 0, receita: 0 });
  assert.equal(existsSync(arquivo), false);
  iniciar();
  const antes = ler();
  u.lerUltron("2026-11-13", { somenteLeitura: true });
  assert.equal(ler(), antes);
});

test("dia civil, prazo, dias restantes e parada não dependem de timestamps", () => {
  assert.deepEqual(iniciar(), {
    dia: 1, prazo: 14, restantes: 14, parada: "2026-11-16", estado: "no prazo", meta_demos: 5,
    funil: { leads: 0, demos: 0, contatados: 0, respostas: 0, vendas: 0, receita: 0 },
  });
  const fim = u.lerUltron("2026-11-15");
  assert.equal(fim.dia, 14);
  assert.equal(fim.restantes, 1);
  assert.equal(fim.parada, "2026-11-16");
  assert.equal(u.lerUltron("2026-11-17").restantes, 0);
});

test("atenção começa no dia 10 e parada na data limite; uma venda mantém no prazo", () => {
  assert.equal(u.lerUltron("2026-11-10").estado, "no prazo");
  assert.equal(u.lerUltron("2026-11-11").estado, "atenção");
  assert.equal(u.lerUltron("2026-11-15").estado, "atenção");
  assert.equal(u.lerUltron("2026-11-16").estado, "parado");
  u.atualizarUltron({ campo: "vendas", delta: 1 });
  assert.equal(u.lerUltron("2026-11-13").estado, "no prazo");
  assert.equal(u.lerUltron("2026-11-16").estado, "no prazo");
});

test("data padrão respeita a virada do dia em Brasília", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-11-16T02:59:59Z") });
  t.after(() => t.mock.timers.reset());
  assert.equal(u.lerUltron().dia, 14);
  assert.equal(u.lerUltron().estado, "atenção");
  t.mock.timers.setTime(Date.parse("2026-11-16T03:00:00Z"));
  assert.equal(u.lerUltron().dia, 15);
  assert.equal(u.lerUltron().estado, "parado");
});

test("validação recusa pedidos sem alterar um byte da nota", () => {
  iniciar();
  for (const pedido of [
    { campo: "leads", delta: 1.5 }, { campo: "leads", valor: -1 }, { campo: "leads", valor: "abc" },
    { campo: "inicio", valor: 1 }, { campo: "nome", valor: 1 }, { campo: "leads", valor: 1, delta: 1 },
    { campo: "leads" }, { campo: "leads", delta: -1 }, { campo: "leads", delta: Infinity },
    { campo: "leads", valor: NaN }, { campo: "leads", valor: Number.MAX_SAFE_INTEGER + 1 },
    { campo: "leads", delta: 1, reqId: "id\ntelefone" }, { campo: "leads", delta: 1, reqId: "" },
    { campo: "leads", delta: 1, reqId: "a".repeat(65) },
  ]) {
    const antes = ler();
    assert.throws(() => u.atualizarUltron(pedido), u.ErroUltron);
    assert.equal(ler(), antes);
  }
  u.atualizarUltron({ campo: "leads", valor: Number.MAX_SAFE_INTEGER });
  const antes = ler();
  assert.throws(() => u.atualizarUltron({ campo: "leads", delta: 1 }), u.ErroUltron);
  assert.equal(ler(), antes);
});

test("pedido inválido também não cria uma nota ausente", () => {
  assert.throws(() => u.atualizarUltron({ campo: "telefone", valor: 1 }), u.ErroUltron);
  assert.equal(existsSync(arquivo), false);
});

test("LGPD: chaves de dados pessoais são recusadas mesmo com campo numérico válido", () => {
  iniciar();
  for (const extra of [{ telefone: "61999999999" }, { nome: "Pessoa teste" }, { email: "teste@example.invalid" }]) {
    const antes = ler();
    assert.throws(() => u.atualizarUltron({ campo: "leads", delta: 1, ...extra }), u.ErroUltron);
    assert.equal(ler(), antes);
  }
  assert.doesNotMatch(ler(), /61999|telefone|nome|email|Pessoa teste/);
});

test("receita soma centavos exatos nas vendas e persiste duas casas", () => {
  iniciar();
  venda(0.1, "venda-1");
  venda(0.2, "venda-2");
  assert.match(ler(), /^receita: 0\.30$/m);
  assert.equal(iniciar().funil.receita, 0.3);
  assert.equal(iniciar().funil.vendas, 2);
  for (const valor of [19.999, "19.999", Infinity, NaN, -1, "abc", "", "0x10", "1\ntelefone: 61999"]) {
    const antes = ler();
    assert.throws(() => u.atualizarUltron({ campo: "receita", valor }), u.ErroUltron);
    assert.equal(ler(), antes);
  }
  u.atualizarUltron({ campo: "receita", valor: 150 });
  assert.match(ler(), /^receita: 150\.00$/m);
  u.atualizarUltron({ campo: "receita", delta: "0.29" });
  assert.match(ler(), /^receita: 150\.29$/m);
});

test("venda inválida não incrementa o contador nem consome o reqId", () => {
  iniciar();
  const antes = ler();
  assert.throws(() => venda(19.999, "venda-invalida"), u.ErroUltron);
  assert.equal(ler(), antes);
  assert.equal(venda(20, "venda-invalida").repetido, false);
  assert.equal(iniciar().funil.vendas, 1);
  assert.equal(iniciar().funil.receita, 20);
});

test("idempotência preserva nota e funil; lote de venda também não duplica", () => {
  iniciar();
  const pedido = { campo: "contatados", delta: 1, reqId: "contato-1" };
  assert.equal(u.atualizarUltron(pedido).repetido, false);
  const antes = ler();
  const repetido = u.atualizarUltron(pedido);
  assert.equal(repetido.repetido, true);
  assert.equal(repetido.funil.contatados, 1);
  assert.equal(ler(), antes);
  venda(12.34, "venda-unica");
  const notaVenda = ler();
  assert.equal(venda(12.34, "venda-unica").repetido, true);
  assert.equal(ler(), notaVenda);
  assert.equal(iniciar().funil.vendas, 1);
  assert.equal(iniciar().funil.receita, 12.34);
});

test("req_ids mantém somente os últimos vinte identificadores", () => {
  for (let i = 0; i < 21; i++) u.atualizarUltron({ campo: "leads", delta: 1, reqId: `r-${i}` });
  assert.match(ler(), new RegExp(`^req_ids: ${Array.from({ length: 20 }, (_, i) => `r-${i + 1}`).join(",")}$`, "m"));
  assert.equal(iniciar().funil.leads, 21);
});

test("Flow lê pendentes e histórico dos dois projetos, sem exigir Git ou worktree", () => {
  const agora = Date.parse("2026-11-02T15:00:00Z");
  const id = "t1102115800-aabbccdd";
  writeFileSync(path.join(flowRoot, `${id}.json`), JSON.stringify({ projeto: "ultron-lp", pedido: "A".repeat(100) }));
  writeFileSync(path.join(flowRoot, "outro.json"), JSON.stringify({ projeto: "jarvis", pedido: "Outro" }));
  writeFileSync(path.join(flowRoot, "rodando-teste.json"), JSON.stringify({ projeto: "ultron-lp", pedido: "Marcador" }));
  writeFileSync(path.join(flowRoot, "invalido.json"), "{");
  writeFileSync(path.join(flowRoot, "lista.json"), "[]");
  writeFileSync(path.join(flowRoot, "historico.jsonl"), [
    { id: "concluida", projeto: "ultron-videos", pedido: "Clips", resultado: "aprovada", em: "2026-11-02T14:55:00Z" },
    ...Array.from({ length: 12 }, (_, i) => ({ id: `outra-${i}`, projeto: "jarvis", pedido: "Outro", resultado: "aprovada" })),
    { id: "sem-data", projeto: "ultron-lp", pedido: "Demo", resultado: "recusada" },
  ].map((x) => JSON.stringify(x)).join("\n") + "\n{");
  const tarefas = tarefasUltron(flowRoot, agora);
  assert.equal(tarefas.length, 3);
  assert.deepEqual(tarefas.find((t) => t.id === id), { id, projeto: "ultron-lp", estado: "pendente", resumo: "A".repeat(80), idadeMin: 2 });
  assert.deepEqual(tarefas.find((t) => t.id === "concluida"), { id: "concluida", projeto: "ultron-videos", estado: "aprovada", resumo: "Clips", idadeMin: 5 });
  assert.equal(tarefas.find((t) => t.id === "sem-data")?.idadeMin, null);
  assert.deepEqual(tarefasUltron(path.join(root, "ausente"), agora), []);
});

test("Flow usa em antes do ID e mostra uma só ocorrência de cada tarefa", () => {
  const id = "t1102115800-deadbeef";
  writeFileSync(path.join(flowRoot, `${id}.json`), JSON.stringify({ projeto: "ultron-lp", pedido: "Demo", em: "2026-11-02T14:59:00Z" }));
  writeFileSync(path.join(flowRoot, "historico.jsonl"), JSON.stringify({ id, projeto: "ultron-lp", pedido: "Demo", resultado: "falhou" }));
  const tarefas = tarefasUltron(flowRoot, Date.parse("2026-11-02T15:00:00Z"));
  assert.equal(tarefas.length, 1);
  assert.equal(tarefas[0].estado, "pendente");
  assert.equal(tarefas[0].idadeMin, 1);
});

test("GET responde 200 com o resumo e as tarefas, usando somente dados temporários", async () => {
  const id = "t1102115800-12345678";
  writeFileSync(path.join(flowRoot, `${id}.json`), JSON.stringify({ projeto: "ultron-lp", pedido: "Landing" }));
  const res = await GET();
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("cache-control"), "no-store");
  const dados = await res.json();
  assert.equal(typeof dados.dia, "number");
  assert.deepEqual(dados.funil, { leads: 0, demos: 0, contatados: 0, respostas: 0, vendas: 0, receita: 0 });
  assert.equal(dados.tarefas[0].id, id);
  assert.deepEqual(dados.briefing.funil, { leads: 0, demos: 0, contatados: 0, respostas: 0 });
  assert.equal(dados.briefing.restantes, dados.restantes);
  assert.equal(dados.briefing.parada, dados.parada);
  assert.deepEqual(dados.briefing.cotaBaixa, []);
  assert.equal(existsSync(arquivo), false);
});

test("action registra contatos, respostas e venda com valor brasileiro; repetir não duplica", async () => {
  const formulario = (campo: string, valor: string, reqId: string) => {
    const form = new FormData();
    form.set("campo", campo); form.set("valor", valor); form.set("reqId", reqId);
    return form;
  };
  assert.equal((await registrarUltron(null, formulario("contatados", "2", "contatos"))).erro, undefined);
  assert.equal((await registrarUltron(null, formulario("respostas", "1", "respostas"))).erro, undefined);
  const form = formulario("vendas", "19,90", "venda-form");
  assert.equal((await registrarUltron(null, form)).erro, undefined);
  assert.equal((await registrarUltron(null, form)).mensagem, "Este registro já foi contabilizado.");
  assert.deepEqual(iniciar().funil, { leads: 0, demos: 0, contatados: 2, respostas: 1, vendas: 1, receita: 19.9 });
  assert.match(ler(), /^receita: 19\.90$/m);
  const antes = ler();
  for (const invalido of [formulario("vendas", "19,999", "invalido"), formulario("contatados", "1.5", "invalido"), formulario("nome", "1", "invalido")]) {
    assert.ok((await registrarUltron(null, invalido)).erro);
    assert.equal(ler(), antes);
  }
  form.set("telefone", "61999999999");
  assert.ok((await registrarUltron(null, form)).erro);
  assert.equal(ler(), antes);
});
