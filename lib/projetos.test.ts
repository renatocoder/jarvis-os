import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { agruparPorProjeto, formatarCommit, idadeMin, lerRegistrosProjetos, projetosCentral, statusGate, ultimoCommit } from "./projetos.ts";
import { tarefasUltron } from "./ultron-flow.ts";

const agora = Date.parse("2026-11-03T05:55:21Z");
const registro = (id: string, projeto?: string) => ({ id, projeto, pedido: "Tarefa fictícia", resultado: "aprovada" });
const executar = promisify(execFile);
function temporario(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), "projetos-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

test("idade usa o ID com sufixo em Brasília e prioriza em; inválida é null e nunca é negativa", () => {
  assert.equal(idadeMin("t1103024521-abc", undefined, agora), 10);
  assert.equal(idadeMin("t1103024521-abc", "2026-11-03T05:50:21Z", agora), 5);
  assert.equal(idadeMin("t1103024521-abc", "inválido", agora), null);
  assert.equal(idadeMin("sem-data", undefined, agora), null);
  assert.equal(idadeMin("sem-data", "2026-11-03T05:56:21Z", agora), 0);
});

test("agrupa somente os projetos cadastrados, incluindo os vazios, e assume jarvis como o Flow", () => {
  const registros = [registro("a", "ultron-lp"), registro("b", "webapp"), registro("c"), registro("d", "desconhecido")];
  const antes = structuredClone(registros);
  const projetos = agruparPorProjeto(registros, ["webapp", "jarvis", "ultron-lp", "ultron-videos"], agora);
  assert.deepEqual(projetos.map((p) => p.nome), ["webapp", "jarvis", "ultron-lp", "ultron-videos"]);
  assert.deepEqual(projetos.map((p) => p.tarefas.map((t) => t.id)), [["b"], ["c"], ["a"], []]);
  assert.deepEqual(projetos[3], { nome: "ultron-videos", tarefas: [], gate: "sem dado" });
  assert.deepEqual(registros, antes);
  assert.deepEqual(agruparPorProjeto([registro("sem-projeto")], ["webapp"], agora)[0].tarefas, []);
});

test("id duplicado preserva o primeiro registro e só expõe os campos permitidos", () => {
  const registros = [
    { ...registro("t1103024521-abc", "jarvis"), resultado: "rodando", pedido: "A".repeat(90), dir: "/privado", autor: "oculto", diff: "oculto", tokens: "oculto", fases: [], publicar: "oculto" },
    { ...registro("t1103024521-abc", "jarvis"), resultado: "falhou", gateOk: false, em: "2026-11-03T05:55:00Z" },
  ];
  assert.deepEqual(agruparPorProjeto(registros, ["jarvis"], agora), [{ nome: "jarvis", gate: "sem dado", tarefas: [
    { id: "t1103024521-abc", estado: "rodando", resumo: "A".repeat(80), idadeMin: 10 },
  ] }]);
});

test("gate vem da tarefa mais recente, sem recuperar o resultado de uma tarefa antiga", () => {
  const antiga = { ...registro("antiga"), em: "2026-11-03T05:40:00Z", gateOk: false };
  const nova = { ...registro("nova"), em: "2026-11-03T05:50:00Z", gateOk: true };
  assert.equal(statusGate([antiga, nova], agora), "ok");
  assert.equal(statusGate([nova, { ...antiga, em: "2026-11-03T05:55:00Z" }], agora), "falhou");
  assert.equal(statusGate([antiga, { ...registro("nova"), em: nova.em }], agora), "sem dado");
  assert.equal(statusGate([], agora), "sem dado");
  assert.equal(statusGate([{ ...registro("t1103024521-abc"), gateOk: true }, { ...registro("t1103024421-def"), gateOk: false }], agora), "ok");
  assert.equal(agruparPorProjeto([antiga, nova], ["jarvis"], agora)[0].gate, "ok");
});

test("formata somente sha, data e assunto do commit, aceitando separador no assunto", () => {
  assert.deepEqual(formatarCommit("abc1234|2026-11-03T02:00:00-03:00|msg\n"), { sha: "abc1234", data: "2026-11-03T02:00:00-03:00", assunto: "msg" });
  assert.equal(formatarCommit("abc1234|2026-11-03T02:00:00-03:00|msg | detalhe")?.assunto, "msg | detalhe");
  for (const invalido of ["", "abc1234", "abc1234|inválida|msg", "xyz1234|2026-11-03T02:00:00-03:00|msg", "abc1234|2026-11-03T02:00:00-03:00|"]) {
    assert.equal(formatarCommit(invalido), null);
  }
});

test("histórico com EISDIR preserva rodando e pendentes, inclusive no Ultron, sem escrever na fila", (t) => {
  const root = temporario(t);
  mkdirSync(join(root, "historico.jsonl"));
  const id = "t1103024521-abc";
  writeFileSync(join(root, "rodando-codex-1.json"), JSON.stringify({ pid: process.pid, pedido: "Landing fictícia", tid: id, projeto: "ultron-lp", inicio: agora - 60000 }));
  writeFileSync(join(root, `${id}.json`), JSON.stringify({ projeto: "ultron-lp", pedido: "Pendente duplicada" }));
  writeFileSync(join(root, "t1103024421-def.json"), JSON.stringify({ projeto: "ultron-videos", pedido: "Vídeo fictício" }));
  const inativo = join(root, "rodando-codex-inativo.json");
  writeFileSync(inativo, JSON.stringify({ pid: 2147483647, pedido: "Antiga" }));
  writeFileSync(join(root, "invalido.json"), "{");
  const registros = lerRegistrosProjetos(root, agora);
  assert.equal(registros.length, 3);
  assert.deepEqual(registros.map((r) => r.resultado), ["rodando", "pendente", "pendente"]);
  const tarefas = tarefasUltron(root, agora);
  assert.equal(tarefas.length, 2);
  assert.equal(tarefas.find((r) => r.id === id)?.estado, "rodando");
  assert.equal(existsSync(inativo), true);
  assert.deepEqual(lerRegistrosProjetos(join(root, "ausente"), agora), []);
});

test("leitura junta o histórico completo depois das tarefas pendentes", (t) => {
  const root = temporario(t);
  writeFileSync(join(root, "pendente.json"), JSON.stringify({ projeto: "jarvis", pedido: "Pendente" }));
  const historico = Array.from({ length: 20 }, (_, i) => registro(`tarefa-${i}`, "webapp"));
  writeFileSync(join(root, "historico.jsonl"), historico.map((r) => JSON.stringify(r)).join("\n"));
  assert.equal(lerRegistrosProjetos(root, agora).length, 21);
  assert.equal(lerRegistrosProjetos(root, agora)[0].resultado, "pendente");
});

test("git assíncrono devolve null fora de repositório e lê um commit temporário", async (t) => {
  const root = temporario(t);
  assert.equal(await ultimoCommit(root), null);
  assert.equal(await ultimoCommit(join(root, "ausente")), null);
  const env: NodeJS.ProcessEnv = { NODE_ENV: "test", PATH: process.env.PATH, HOME: root, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" };
  await executar("git", ["init", root], { env });
  await executar("git", ["-C", root, "-c", "user.name=Teste", "-c", "user.email=teste@example.invalid", "-c", "commit.gpgsign=false", "commit", "--allow-empty", "-m", "Commit fictício"], { env });
  const { stdout } = await executar("git", ["-C", root, "rev-parse", "--short", "HEAD"], { env, encoding: "utf8" });
  const commit = await ultimoCommit(root);
  assert.equal(commit?.sha, stdout.trim());
  assert.equal(commit?.assunto, "Commit fictício");
  assert.ok(Number.isFinite(Date.parse(commit!.data)));

  const arquivo = join(root, "projetos.json"), fila = join(root, "fila");
  mkdirSync(fila);
  mkdirSync(join(fila, "historico.jsonl"));
  writeFileSync(arquivo, JSON.stringify({ ausente: { dir: join(root, "ausente") }, teste: { dir: root, publicar: "segredo", gate: [] }, incompleto: null }));
  const projetos = await projetosCentral(fila, arquivo, agora);
  assert.deepEqual(projetos.map((p) => p.nome), ["ausente", "teste", "incompleto"]);
  assert.equal(projetos[0].commit, null);
  assert.equal(projetos[1].commit?.sha, stdout.trim());
  assert.equal(projetos[2].commit, null);
  assert.deepEqual(Object.keys(projetos[1]).sort(), ["commit", "gate", "nome", "tarefas"]);
  assert.deepEqual(Object.keys(projetos[1].commit!).sort(), ["assunto", "data", "sha"]);
});

test("configuração inválida dá lista vazia sem ler a fila nem alterar o arquivo", async (t) => {
  const root = temporario(t), arquivo = join(root, "projetos.json");
  for (const texto of ["{", "null", "[]", "42"]) {
    writeFileSync(arquivo, texto);
    assert.deepEqual(await projetosCentral(join(root, "ausente"), arquivo, agora), []);
    assert.equal(readFileSync(arquivo, "utf8"), texto);
  }
});
