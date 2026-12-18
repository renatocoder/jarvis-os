import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, test } from "node:test";

const temporario = mkdtempSync(join(tmpdir(), "flow-trava-"));
after(() => rmSync(temporario, { recursive: true, force: true }));
const flow = resolve(import.meta.dirname, "../scripts/flow/flow.ts");
const projetos = JSON.parse(readFileSync(join(import.meta.dirname, "../scripts/flow/projetos.json"), "utf8"));
// O pre-commit exporta GIT_DIR/índice do checkout; os fixtures precisam usar apenas seus próprios repositórios.
const ambiente = { ...process.env };
for (const nome of Object.keys(ambiente)) if (nome.startsWith("GIT_")) delete ambiente[nome];

function preparar(pid = process.pid) {
  const home = mkdtempSync(join(temporario, "home-"));
  const root = join(home, ".cache/jarvis-flow");
  const repo = resolve(projetos.jarvis.dir.replace(/^~/, home));
  const trava = join(root, `trava-${repo.replace(/\W+/g, "_")}`);
  mkdirSync(trava, { recursive: true });
  writeFileSync(join(trava, "pid"), String(pid));
  const rodar = (args: string[], env: Partial<NodeJS.ProcessEnv> = {}) => spawnSync(process.execPath, [flow, ...args], {
    encoding: "utf8", timeout: 10_000, env: { ...ambiente, HOME: home, FLOW_TRAVA_MIN: "15", ...env },
  });
  return { root, repo, trava, rodar };
}

test("aprovar com trava ocupada falha rápido sem alterar tarefa ou git", () => {
  const { root, repo, trava, rodar } = preparar();
  mkdirSync(repo, { recursive: true });
  const git = (...args: string[]) => {
    const r = spawnSync("git", args, { cwd: repo, encoding: "utf8", env: ambiente });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  };
  git("init");
  const estado = JSON.stringify({ projeto: "jarvis", gateOk: true });
  writeFileSync(join(root, "t1.json"), estado);
  const cabeca = readFileSync(join(repo, ".git/HEAD"), "utf8");
  const status = git("status", "--porcelain");
  const inicio = Date.now();
  const r = rodar(["aprovar", "t1", "abcdef1", "--sem-espera"]);
  assert.ifError(r.error);
  assert.equal(r.status, 1);
  assert.ok(Date.now() - inicio < 5000);
  assert.match(r.stderr, /há uma publicação em andamento/);
  assert.doesNotMatch(r.stderr, /esperando/);
  assert.equal(readFileSync(join(root, "t1.json"), "utf8"), estado);
  assert.equal(readFileSync(join(trava, "pid"), "utf8"), String(process.pid));
  assert.equal(readFileSync(join(repo, ".git/HEAD"), "utf8"), cabeca);
  assert.equal(git("status", "--porcelain"), status);
  assert.equal(existsSync(join(root, "historico.jsonl")), false);
});

test("publicar registra a falha quando a espera pela trava acaba", () => {
  const { root, repo, rodar } = preparar();
  const historico = join(root, "historico.jsonl");
  writeFileSync(historico, JSON.stringify({ id: "t2", resultado: "aprovada", projeto: "jarvis" }) + "\n");
  const r = rodar(["publicar", "t2"], { FLOW_TRAVA_MIN: "0" });
  assert.ifError(r.error);
  assert.match(r.stderr, /publicação falhou: outra operação do flow/);
  const linhas = readFileSync(historico, "utf8").trim().split("\n").map((linha) => JSON.parse(linha));
  assert.equal(linhas.length, 2);
  assert.equal(linhas[1].id, "t2");
  assert.equal(linhas[1].resultado, "aprovada, não publicada");
  assert.equal(existsSync(repo), false);
});

test("aprovar sem espera recolhe a trava de um processo morto", () => {
  let pid = 999999;
  for (;;) {
    try { process.kill(pid, 0); }
    catch (e) {
      if ((e as NodeJS.ErrnoException).code === "ESRCH") break;
    }
    pid++;
  }
  const { root, trava, rodar } = preparar(pid);
  const wt = join(root, "t3");
  mkdirSync(wt, { recursive: true });
  for (const args of [["init"], ["-c", "user.name=Teste", "-c", "user.email=teste@example.com", "commit", "--allow-empty", "-m", "Inicial"]]) {
    const r = spawnSync("git", args, { cwd: wt, encoding: "utf8", env: ambiente });
    assert.equal(r.status, 0, r.stderr);
  }
  writeFileSync(join(root, "t3.json"), JSON.stringify({ projeto: "jarvis", gateOk: true }));
  const r = rodar(["aprovar", "t3", "abcdef1", "--sem-espera"]);
  assert.ifError(r.error);
  assert.equal(r.status, 1);
  assert.doesNotMatch(r.stderr, /há uma publicação em andamento/);
  assert.match(r.stderr, /sha não confere/);
  assert.equal(existsSync(trava), false);
});

test("publicar rejeita espera inválida e registra a falha", () => {
  for (const valor of ["inválido", "Infinity", "-1"]) {
    const { root, rodar } = preparar();
    const historico = join(root, "historico.jsonl");
    writeFileSync(historico, JSON.stringify({ id: "t4", resultado: "aprovada", projeto: "jarvis" }) + "\n");
    const r = rodar(["publicar", "t4"], { FLOW_TRAVA_MIN: valor });
    assert.ifError(r.error);
    assert.match(r.stderr, /FLOW_TRAVA_MIN deve ser um número finito/);
    const linhas = readFileSync(historico, "utf8").trim().split("\n").map((linha) => JSON.parse(linha));
    assert.equal(linhas.length, 2);
    assert.equal(linhas[1].resultado, "aprovada, não publicada");
  }
});
