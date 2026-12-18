import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, test } from "node:test";

const temporario = mkdtempSync(join(tmpdir(), "flow-listar-"));
after(() => rmSync(temporario, { recursive: true, force: true }));
const flow = resolve(import.meta.dirname, "../scripts/flow/flow.ts");

function preparar() {
  const home = mkdtempSync(join(temporario, "home-"));
  const root = join(home, ".cache/jarvis-flow");
  const salvar = (arquivo: string, dados: unknown) => {
    mkdirSync(root, { recursive: true });
    writeFileSync(join(root, arquivo), JSON.stringify(dados));
  };
  const listar = (args: string[] = []) => {
    const r = spawnSync(process.execPath, [flow, "listar", ...args], {
      encoding: "utf8", timeout: 10_000,
      env: { HOME: home, PATH: process.env.PATH, NODE_ENV: "test" },
    });
    assert.ifError(r.error);
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stderr, "");
    return r.stdout.trim().split("\n").map((linha) => linha.split("\t"));
  };
  return { root, salvar, listar };
}

test("listar sem cache ou sem tarefas informa vazio sem criar pedido", () => {
  const { root, salvar, listar } = preparar();
  assert.deepEqual(listar(), [["Nenhuma tarefa no Flow."]]);
  assert.equal(existsSync(root), false);
  salvar("config.json", { outro: true });
  assert.deepEqual(listar(), [["Nenhuma tarefa no Flow."]]);
  assert.deepEqual(readdirSync(root), ["config.json"]);
});

test("listar mostra campos, estados, resumo e idade das tarefas pendentes", () => {
  const { salvar, listar } = preparar();
  const agora = Date.now();
  const pronta = { pedido: "  Corrigir\n\t comando  listar ", nivel: "P", dev: "codex", gateOk: true, revisaoOk: false,
    em: new Date(agora - 190_000).toISOString() };
  salvar("t1.json", pronta);
  salvar("t2.json", { ...pronta, nivel: "M", fases: [{ inicio: agora - 125 * 60_000 }], em: new Date().toISOString() });
  salvar("t3.json", { ...pronta, nivel: "G", revisaoOk: true, bloqueio: "base mudou", pedido: "a".repeat(100),
    em: new Date(agora - 53 * 36e5).toISOString() });
  salvar("t4.json", { ...pronta, gateOk: false });
  salvar("t5.json", { ...pronta, automatico: true });
  salvar("t6.json", { ...pronta, em: "inválido" });
  const linhas = listar();
  assert.deepEqual(linhas[0], ["ID", "ESTADO", "DEV", "NÍVEL", "PEDIDO", "IDADE"]);
  const porId = new Map(linhas.slice(1).map((linha) => [linha[0], linha]));
  assert.equal(porId.size, 6);
  assert.deepEqual(porId.get("t1"), ["t1", "aguardando aprovação", "codex", "P", "Corrigir comando listar", "3m"]);
  assert.deepEqual(porId.get("t2"), ["t2", "bloqueada", "codex", "M", "Corrigir comando listar", "2h"]);
  assert.deepEqual(porId.get("t3"), ["t3", "bloqueada", "codex", "G", "a".repeat(79) + "…", "2d"]);
  assert.equal(porId.get("t4")?.[1], "bloqueada");
  assert.equal(porId.get("t5")?.[1], "interrompida");
  assert.equal(porId.get("t6")?.[5], "-");
});

test("listar inclui execução viva uma vez e preserva arquivos mesmo com auto-aprovar", () => {
  const { root, salvar, listar } = preparar();
  const tarefa = { pedido: "Pedido em execução", nivel: "M", dev: "claude", gateOk: true, revisaoOk: true };
  salvar("t1.json", tarefa);
  salvar("rodando-claude-t1", { ...tarefa, tid: "t1", pid: process.pid, inicio: Date.now() - 190_000 });
  // Formato antigo: fornecedor no nome e nível ainda ausente.
  salvar("rodando-codex", { tid: "t2", pedido: "Formato antigo", pid: process.pid, inicio: Date.now() });
  writeFileSync(join(root, "auto-aprovar"), "");
  writeFileSync(join(root, "quebrado.json"), "{");
  writeFileSync(join(root, "rodando-quebrado"), "{");
  salvar("nulo.json", null);
  const arquivos = readdirSync(root).sort();
  const antes = arquivos.map((arquivo) => readFileSync(join(root, arquivo), "utf8"));
  for (const args of [[], ["--automatico"], ["--manual"]]) {
    const linhas = listar(args);
    assert.equal(linhas.length, 3);
    assert.deepEqual(linhas.find((l) => l[0] === "t1"), ["t1", "rodando", "claude", "M", "Pedido em execução", "3m"]);
    assert.deepEqual(linhas.find((l) => l[0] === "t2")?.slice(0, 5), ["t2", "rodando", "codex", "-", "Formato antigo"]);
    assert.deepEqual(readdirSync(root).sort(), arquivos);
    assert.deepEqual(arquivos.map((arquivo) => readFileSync(join(root, arquivo), "utf8")), antes);
  }
});

test("listar identifica trava órfã sem apagar e mantém estado final quando disponível", () => {
  const { root, salvar, listar } = preparar();
  let pid = 999999;
  for (;;) {
    try { process.kill(pid, 0); }
    catch (e) { if ((e as NodeJS.ErrnoException).code === "ESRCH") break; }
    pid++;
  }
  const trava = { tid: "t1", pedido: "Pedido interrompido", dev: "codex", pid, inicio: Date.now() };
  salvar("rodando-codex-t1", trava);
  salvar("rodando-codex-t2", { ...trava, tid: "t2" });
  salvar("t2.json", { pedido: "Pedido finalizado", dev: "codex", nivel: "P", gateOk: true });
  const linhas = listar();
  assert.equal(linhas.length, 3);
  assert.equal(linhas.find((l) => l[0] === "t1")?.[1], "interrompida");
  assert.equal(linhas.find((l) => l[0] === "t2")?.[1], "aguardando aprovação");
  assert.equal(existsSync(join(root, "rodando-codex-t1")), true);
});
