import assert from "node:assert/strict";
import { redact, prompt } from "./extract.mjs";
// fixtures montadas em runtime pra não parecerem segredo de verdade no gate
const fake = ["sk", "-", "a".repeat(24)].join("");
const tok = ["ghp", "_", "b".repeat(24)].join("");
const cpf = ["123", "456", "789"].join(".") + "-09";
const s = redact(`key ${fake} e GITHUB_TOKEN=${tok} e cpf ${cpf}`);
assert.ok(!s.includes(fake) && !s.includes(tok) && !s.includes(cpf), s);
assert.match(prompt([{ id: "u1", role: "user", text: "oi" }]), /\[u1\] Usuário: oi/);

import test from "node:test";
import { chunk, extract } from "./extract.mjs";
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { main } from "./cli.mjs";
import { sessions } from "./reader.mjs";
import { getOffset } from "./cursor.mjs";
import { reconcile } from "./reconcile.mjs";

const mkTurns = (n, len = 10) => Array.from({ length: n }, (_, i) => ({ id: `t${i + 1}`, role: i % 2 ? "assistant" : "user", text: `turno ${i + 1} ` + "x".repeat(len) }));

function fakeOllama(respond) {
  const real = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (_url, init) => {
    const content = JSON.parse(init.body).messages[0].content;
    calls.push(content);
    return { ok: true, json: async () => ({ message: { content: JSON.stringify(respond(content, calls.length)) } }) };
  };
  return { calls, restore: () => { globalThis.fetch = real; } };
}

test("chunk fatia por 6 turnos ou 6000 caracteres", () => {
  assert.deepEqual(chunk(mkTurns(23)).map((b) => b.length), [6, 6, 6, 5]);
  assert.deepEqual(chunk(mkTurns(4, 4000)).map((b) => b.length), [1, 1, 1, 1]);
  assert.deepEqual(chunk([]), []);
});

test("prompt de extração não transforma regra geral em tarefa", () => {
  const text = prompt([{ id: "u1", role: "user", text: "Correções pequenas dentro de chat-sync/ podem ser mandadas direto" }]);
  assert.match(text, /Não transforme regras gerais, instruções ao assistente ou orientações de como trabalhar em tarefas/);
});

test("sessão longa vira vários blocos e o resultado é juntado", async () => {
  const f = fakeOllama((content, n) => ({ projeto: n === 2 ? "jarvis" : null, fatos: [{ texto: `fato do bloco ${n}`, fonte: `t${(n - 1) * 6 + 1}` }], decisoes: [], tarefas: [] }));
  try {
    const out = await extract(mkTurns(23));
    assert.equal(f.calls.length, 4);
    assert.ok(f.calls[0].includes("[t1]") && !f.calls[0].includes("[t7]"));
    assert.ok(f.calls[3].includes("[t19]") && f.calls[3].includes("[t23]"));
    assert.deepEqual(out.fatos.map((i) => i.fonte), ["t1", "t7", "t13", "t19"]);
    assert.equal(out.projeto, "jarvis");
  } finally { f.restore(); }
});

test("dedupe entre blocos por texto normalizado e descarta fonte fora do bloco", async () => {
  const f = fakeOllama((content, n) => n === 1
    ? { fatos: [{ texto: "Mora em Fortaleza", fonte: "t1" }, { texto: "Inventado", fonte: "t99" }], decisoes: [], tarefas: [{ texto: "Pagar boleto", estado: "nova", fonte: "t2" }] }
    : { fatos: [{ texto: "  MORA em   fortaleza ", fonte: "t7" }, { texto: "Fonte de outro bloco", fonte: "t1" }], decisoes: [], tarefas: [{ texto: "pagar  BOLETO", estado: "nova", fonte: "t8" }] });
  try {
    const out = await extract(mkTurns(12));
    assert.equal(f.calls.length, 2);
    assert.deepEqual(out.fatos.map((i) => i.texto), ["Mora em Fortaleza"]);
    assert.equal(out.tarefas.length, 1);
  } finally { f.restore(); }
});

test("falha de um bloco é registrada e preserva os blocos anteriores e seguintes", async () => {
  const real = globalThis.fetch;
  let calls = 0;
  const logs = [];
  globalThis.fetch = async (_url, init) => {
    assert.ok(init.signal instanceof AbortSignal);
    const n = ++calls;
    if (n === 2) return { ok: false, status: 500 };
    return { ok: true, json: async () => ({ message: { content: JSON.stringify({ fatos: [{ texto: `Fato ${n}`, fonte: `t${(n - 1) * 6 + 1}` }] }) } }) };
  };
  try {
    const out = await extract(mkTurns(18), { log: (line) => logs.push(line) });
    assert.equal(calls, 3);
    assert.deepEqual(out.fatos.map((i) => i.texto), ["Fato 1", "Fato 3"]);
    assert.deepEqual(out.falhas, [{ bloco: 2, erro: "Ollama respondeu 500" }]);
    assert.match(logs[0], /bloco 2\/3 falhou.*500/);
  } finally { globalThis.fetch = real; }
});

test("timeout cancela só o bloco lento e continua a sessão", async () => {
  const real = globalThis.fetch;
  let calls = 0;
  let signal;
  globalThis.fetch = async (_url, init) => {
    if (++calls > 1) return { ok: true, json: async () => ({ message: { content: '{"fatos":[{"texto":"Continuou","fonte":"t7"}]}' } }) };
    signal = init.signal;
    return new Promise((resolve, reject) => {
      // Mantém o teste vivo: o timer de AbortSignal.timeout é unref no Node.
      const guard = setTimeout(() => reject(new Error("timeout não cancelou o fetch")), 1000);
      signal.addEventListener("abort", () => { clearTimeout(guard); reject(signal.reason); }, { once: true });
    });
  };
  try {
    const out = await extract(mkTurns(12), { timeoutMs: 5, log: () => {} });
    assert.equal(signal.aborted, true);
    assert.equal(out.falhas.length, 1);
    assert.match(out.falhas[0].erro, /timeout/i);
    assert.deepEqual(out.fatos.map((i) => i.texto), ["Continuou"]);
  } finally { globalThis.fetch = real; }
});

test("deduplica fatos, decisões e tarefas por acentos, caixa e espaços", async () => {
  const f = fakeOllama((_content, n) => ({
    fatos: [{ texto: n === 1 ? "Prefere café" : " PREFERE   CAFE ", fonte: n === 1 ? "t1" : "t7" }],
    decisoes: [{ texto: n === 1 ? "Usar solução local" : " USAR SOLUCAO  LOCAL ", fonte: n === 1 ? "t2" : "t8" }],
    tarefas: [{ texto: n === 1 ? "Revisar relatório" : " revisar RELATORIO ", fonte: n === 1 ? "t3" : "t9", estado: "nova" }],
  }));
  try {
    const out = await extract(mkTurns(12));
    for (const kind of ["fatos", "decisoes", "tarefas"]) assert.equal(out[kind].length, 1);
  } finally { f.restore(); }
});

test("tarefas sempre recebem pasta válida, com fallback pela matéria", async () => {
  const tarefas = [
    { texto: "Estudar cálculo", materia: "Cálculo" },
    { texto: "Comprar caderno" },
    { texto: "Arrumar mesa", pasta: "ia" },
    { texto: "Entregar relatório", pasta: "trabalho", materia: "Estágio" },
    { texto: "Ler artigo", pasta: "inválida", materia: "Pesquisa" },
    { texto: "Revisar agenda", pasta: "pessoal", materia: "Cálculo" },
    { texto: "Revisar prova", pasta: "facul" },
  ].map((item) => ({ ...item, fonte: "t1" }));
  const f = fakeOllama(() => ({ tarefas }));
  try {
    assert.match(prompt(mkTurns(1)), /"materia".*opcional/);
    const out = await extract(mkTurns(1));
    assert.deepEqual(out.tarefas.map((item) => item.pasta), ["facul", "pessoal", "pessoal", "trabalho", "facul", "pessoal", "facul"]);
  } finally { f.restore(); }
});

async function runFixture(turnCounts = [1]) {
  const root = await mkdtemp(path.join(os.tmpdir(), "chat-sync-run-"));
  const vault = path.join(root, "vault");
  const projects = path.join(root, "projects");
  await mkdir(vault);
  await mkdir(path.join(projects, "projeto"), { recursive: true });
  for (const [index, count] of turnCounts.entries()) {
    const lines = mkTurns(count).map((turn) => JSON.stringify({ type: turn.role, uuid: turn.id, message: { content: turn.text } }));
    await writeFile(path.join(projects, "projeto", `sessao-${index}.jsonl`), lines.length ? lines.join("\n") + "\n" : "");
  }
  const logs = [];
  const env = { JARVIS_VAULT: vault, CHAT_SYNC_DB: path.join(root, "estado", "cursor.db") };
  const options = { env, home: path.join(root, "casa"), listSessions: () => sessions(projects), log: (line) => logs.push(line) };
  return { root, vault, env, logs, options, clean: () => rm(root, { recursive: true, force: true }) };
}

const taskExtraction = (texto = "Organizar arquivos") => ({ tarefas: [{ texto, fonte: "t1", estado: "nova" }] });

test("run dry-run usa vault temporário e não grava vault nem banco do cursor", async () => {
  const f = await runFixture();
  const ollama = fakeOllama(() => taskExtraction());
  try {
    assert.equal(await main(["run"], f.options), 0);
    assert.deepEqual(await readdir(f.vault), []);
    assert.deepEqual((await readdir(f.root)).sort(), ["projects", "vault"]);
    assert.equal(getOffset("sessao-0", f.env.CHAT_SYNC_DB), 0);
    assert.equal(f.logs.length, 1);
    assert.match(f.logs[0], /dry-run; 1 turnos; 1 operações.*cursor mantido/);
  } finally { ollama.restore(); await f.clean(); }
});

test("run --apply honra --vault acima de JARVIS_VAULT e avança só depois da aplicação", async () => {
  const f = await runFixture();
  const copy = path.join(f.root, "copia");
  await mkdir(copy);
  const ollama = fakeOllama(() => {
    assert.equal(getOffset("sessao-0", f.env.CHAT_SYNC_DB), 0);
    return taskExtraction();
  });
  try {
    assert.equal(await main(["run", "--apply", "--vault", copy], f.options), 0);
    assert.match(await readFile(path.join(copy, "tarefas/pessoal/Organizar arquivos.md"), "utf8"), /# Organizar arquivos/);
    assert.deepEqual(await readdir(f.vault), []);
    assert.equal(getOffset("sessao-0", f.env.CHAT_SYNC_DB), f.options.listSessions()[0].size);
    assert.match(f.logs[0], /1 alterações.*cursor avançado/);
    assert.equal(await main(["run", "--apply", "--vault", copy], f.options), 0);
    assert.equal(f.logs.at(-1), "nada novo");
    assert.equal(ollama.calls.length, 1);
  } finally { ollama.restore(); await f.clean(); }
});

test("run --apply usa JARVIS_VAULT quando --vault não é passado", async () => {
  const f = await runFixture();
  const ollama = fakeOllama(() => taskExtraction());
  try {
    assert.equal(await main(["run", "--apply"], f.options), 0);
    assert.match(await readFile(path.join(f.vault, "tarefas/pessoal/Organizar arquivos.md"), "utf8"), /status: aberta/);
    assert.ok(getOffset("sessao-0", f.env.CHAT_SYNC_DB) > 0);
  } finally { ollama.restore(); await f.clean(); }
});

test("falha na gravação mantém o cursor mesmo depois de outra operação aplicada", async () => {
  const f = await runFixture();
  await mkdir(path.join(f.vault, "sobre-mim.md")); // provoca EISDIR ao aplicar o fato
  const ollama = fakeOllama((content) => content.startsWith("Extraia")
    ? { ...taskExtraction(), fatos: [{ texto: "Prefere café", fonte: "t1" }] }
    : { selecionados: [{ id: "fato:0", destino: "sobre_mim" }] });
  try {
    assert.equal(await main(["run", "--apply"], f.options), 1);
    assert.match(await readFile(path.join(f.vault, "tarefas/pessoal/Organizar arquivos.md"), "utf8"), /# Organizar arquivos/);
    assert.equal(getOffset("sessao-0", f.env.CHAT_SYNC_DB), 0);
    assert.match(f.logs[0], /falha; cursor mantido/);
  } finally { ollama.restore(); await f.clean(); }
});

test("bloco com falha permite aplicar os demais sem avançar o cursor", async () => {
  const f = await runFixture([12]);
  const ollama = fakeOllama((_content, n) => {
    if (n === 1) throw new Error("bloco indisponível");
    return { tarefas: [{ texto: "Organizar arquivos", estado: "nova", fonte: "t7" }] };
  });
  try {
    assert.equal(await main(["run", "--apply"], f.options), 1);
    assert.equal(ollama.calls.length, 2);
    assert.match(await readFile(path.join(f.vault, "tarefas/pessoal/Organizar arquivos.md"), "utf8"), /# Organizar arquivos/);
    assert.equal(getOffset("sessao-0", f.env.CHAT_SYNC_DB), 0);
    assert.match(f.logs[0], /1 blocos com falha; cursor mantido/);
  } finally { ollama.restore(); await f.clean(); }
});

test("run limita a duas sessões por padrão e respeita --max-sessoes", async () => {
  const f = await runFixture([1, 1, 1]);
  const ollama = fakeOllama(() => taskExtraction());
  try {
    assert.equal(await main(["run"], f.options), 0);
    assert.equal(f.logs.length, 2);
    assert.equal(ollama.calls.length, 2);
    f.logs.length = 0;
    assert.equal(await main(["run", "--max-sessoes", "1"], f.options), 0);
    assert.equal(f.logs.length, 1);
    assert.equal(ollama.calls.length, 3);
    for (const value of [undefined, "0", "-1", "1.5", "abc", "--apply"]) {
      await assert.rejects(main(["run", "--max-sessoes", ...(value === undefined ? [] : [value])], f.options), /inteiro positivo/);
    }
  } finally { ollama.restore(); await f.clean(); }
});

test("sessão vazia e ausência de sessões retornam zero sem chamar Ollama ou gravar", async () => {
  for (const counts of [[0], []]) {
    const f = await runFixture(counts);
    const ollama = fakeOllama(() => { throw new Error("não deveria extrair"); });
    try {
      assert.equal(await main(["run", "--apply"], f.options), 0);
      assert.deepEqual(f.logs, ["nada novo"]);
      assert.equal(ollama.calls.length, 0);
      assert.deepEqual((await readdir(f.root)).sort(), ["projects", "vault"]);
    } finally { ollama.restore(); await f.clean(); }
  }
});

test("descarte de conclusão de subitem também aparece no patch com motivo", async () => {
  const f = await runFixture();
  await mkdir(path.join(f.vault, "tarefas/pessoal"), { recursive: true });
  await writeFile(path.join(f.vault, "tarefas/pessoal/Mudança.md"), "# Mudança\n- [ ] Comprar caixas\n");
  try {
    const result = await reconcile({
      vaultPath: f.vault,
      extraction: { tarefas: [{ texto: "Comprar caixas", estado: "feita", fonte: "t1" }] },
      turns: [{ id: "t1", role: "user", text: "Terminei Comprar caixas" }],
      decide: async () => [],
    });
    assert.deepEqual(result.operations, []);
    assert.match(result.patch, /# descartado: Comprar caixas \(conclusão de subitem, não da nota\)/);
  } finally { await f.clean(); }
});
