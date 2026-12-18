import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { ambienteGitIsolado, aposDev, baselineDaTarefa } from "../scripts/flow/baseline.ts";

const temporario = mkdtempSync(join(tmpdir(), "flow-baseline-"));
after(() => rmSync(temporario, { recursive: true, force: true }));
const arquivo = "lib/rebranding-baseline.json";
const original = '{"base":1}\n';
const ambiente = ambienteGitIsolado();
const script = "/checkout-confiavel/scripts/rebranding-baseline.ts";

function preparar() {
  const wt = mkdtempSync(join(temporario, "tarefa-"));
  const git = (...args: string[]) => {
    const r = spawnSync("git", args, { cwd: wt, encoding: "utf8", env: ambiente });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  git("init", "-q");
  git("config", "user.name", "Teste Flow");
  git("config", "user.email", "flow@example.invalid");
  git("config", "commit.gpgsign", "false");
  mkdirSync(join(wt, "lib"));
  writeFileSync(join(wt, arquivo), original);
  git("add", "--", arquivo);
  git("commit", "--no-verify", "-qm", "tarefa");
  return { wt, git, json: join(wt, arquivo) };
}

function sobAmbienteDoHook(verificar: () => void) {
  const pai = preparar();
  const indice = join(pai.wt, ".git/index");
  const indiceIsca = join(pai.wt, ".git/index-isca");
  const conteudoIndice = readFileSync(indice);
  writeFileSync(indiceIsca, conteudoIndice);
  const head = pai.git("rev-parse", "HEAD");
  const commits = pai.git("rev-list", "--count", "HEAD");
  const variaveis = {
    GIT_INDEX_FILE: indiceIsca,
    GIT_DIR: join(pai.wt, ".git"),
    GIT_WORK_TREE: pai.wt,
    GIT_PREFIX: "isca/",
    GIT_COMMON_DIR: join(pai.wt, ".git"),
    GIT_OBJECT_DIRECTORY: join(pai.wt, ".git/objects"),
  };
  const anteriores = Object.keys(variaveis).map((nome) => [nome, process.env[nome]] as const);
  try {
    Object.assign(process.env, variaveis);
    verificar();
    assert.deepEqual(readFileSync(indiceIsca), conteudoIndice);
    assert.deepEqual(readFileSync(indice), conteudoIndice);
    assert.equal(pai.git("rev-parse", "HEAD"), head);
    assert.equal(pai.git("rev-list", "--count", "HEAD"), commits);
    assert.equal(pai.git("status", "--porcelain"), "");
  } finally {
    for (const [nome, valor] of anteriores) {
      if (valor === undefined) delete process.env[nome];
      else process.env[nome] = valor;
    }
  }
}

test("ambiente git isolado preserva outras variáveis e remove todas as chaves GIT_", () => {
  const base: NodeJS.ProcessEnv = { NODE_ENV: "test", PATH: "x", GIT_DIR: "a", GIT_INDEX_FILE: "b", HOME: "h", GIT_PREFIX: undefined };
  const isolado = ambienteGitIsolado(base);
  assert.deepEqual(isolado, { NODE_ENV: "test", PATH: "x", HOME: "h" });
  assert.equal(Object.keys(isolado).some((nome) => nome.startsWith("GIT_")), false);
  assert.equal(base.GIT_DIR, "a");
});

test("baseline bem-sucedido sob ambiente do hook ignora outros arquivos e preserva o pai", () => {
  const { wt, git, json } = preparar();
  sobAmbienteDoHook(() => {
    const r = baselineDaTarefa(wt, { script, rodar: () => {
      writeFileSync(json, "{}\n");
      writeFileSync(join(wt, "outro.txt"), "não comitar");
      return { status: 0, stderr: "" };
    } });
    assert.equal(r.status, "comitado");
    assert.equal(git("rev-list", "--count", "HEAD"), "2");
    assert.equal(git("show", "--format=", "--name-only", "HEAD"), arquivo);
    assert.equal(git("status", "--porcelain"), "?? outro.txt");
  });
});

test("falha sob ambiente do hook limpa o índice, ignora outros arquivos e preserva o pai", () => {
  const { wt, git, json } = preparar();
  sobAmbienteDoHook(() => {
    const r = baselineDaTarefa(wt, { script, rodar: () => {
      writeFileSync(json, "{");
      writeFileSync(join(wt, "outro.txt"), "não comitar");
      return { status: 1, stderr: "falha " + "x".repeat(3000) };
    } });
    assert.equal(r.status, "falhou");
    assert.equal(r.erro?.length, 2000);
    assert.equal(readFileSync(json, "utf8"), original);
    assert.equal(git("rev-list", "--count", "HEAD"), "1");
    assert.equal(git("diff", "--cached", "--name-only"), "");
    assert.equal(git("status", "--porcelain"), "?? outro.txt");
  });
});

test("baseline alterado gera segundo commit só com o JSON e deixa a árvore limpa", () => {
  const { wt, git, json } = preparar();
  const r = baselineDaTarefa(wt, { script, tid: "t1", rodar: (confiavel, arvore, destino) => {
    assert.equal(confiavel, script);
    assert.equal(arvore, wt);
    assert.equal(destino, json);
    writeFileSync(destino, "{}\n");
    return { status: 0, stderr: "" };
  } });
  assert.equal(r.status, "comitado");
  assert.equal(git("rev-list", "--count", "HEAD"), "2");
  assert.equal(git("show", "--format=", "--name-only", "HEAD"), arquivo);
  assert.equal(git("log", "-1", "--format=%s"), "flow t1: baseline do rebranding");
  assert.equal(git("status", "--porcelain"), "");
});

test("baseline idêntico não cria commit", () => {
  const { wt, git } = preparar();
  const r = baselineDaTarefa(wt, { script, rodar: (_script, _wt, json) => {
    writeFileSync(json, original);
    return { status: 0, stderr: "" };
  } });
  assert.equal(r.status, "sem-mudanca");
  assert.equal(git("rev-list", "--count", "HEAD"), "1");
});

test("falha restaura JSON parcial ao HEAD, preserva stderr e não cria commit", () => {
  const { wt, git, json } = preparar();
  const r = baselineDaTarefa(wt, { script, rodar: () => {
    writeFileSync(json, '{"parcial":');
    return { status: 1, stderr: "erro específico do baseline" };
  } });
  assert.equal(r.status, "falhou");
  assert.match(r.erro ?? "", /erro específico do baseline/);
  assert.equal(readFileSync(json, "utf8"), original);
  assert.equal(git("show", `HEAD:${arquivo}`), original.trim());
  assert.equal(git("rev-list", "--count", "HEAD"), "1");
  assert.equal(git("status", "--porcelain"), "");
});

test("falha não adiciona outro arquivo e limita o erro registrado", () => {
  const { wt, git, json } = preparar();
  const r = baselineDaTarefa(wt, { script, rodar: () => {
    writeFileSync(json, "{");
    writeFileSync(join(wt, "outro.txt"), "não comitar");
    return { status: 1, stderr: "falha " + "x".repeat(3000) };
  } });
  assert.equal(r.status, "falhou");
  assert.equal(r.erro?.length, 2000);
  assert.equal(git("rev-list", "--count", "HEAD"), "1");
  assert.equal(git("diff", "--cached", "--name-only"), "");
  assert.equal(git("status", "--porcelain"), "?? outro.txt");
});

test("baseline bem-sucedido também ignora outros arquivos", () => {
  const { wt, git, json } = preparar();
  const r = baselineDaTarefa(wt, { script, rodar: () => {
    writeFileSync(json, "{}\n");
    writeFileSync(join(wt, "outro.txt"), "não comitar");
    return { status: 0, stderr: "" };
  } });
  assert.equal(r.status, "comitado");
  assert.equal(git("show", "--format=", "--name-only", "HEAD"), arquivo);
  assert.equal(git("status", "--porcelain"), "?? outro.txt");
});

test("tarefa sem mudança é descartada antes de chamar o runner", () => {
  const { wt, git } = preparar();
  let chamadas = 0;
  const r = aposDev(wt, () => {
    git("add", "-A");
    return git("diff", "--cached", "--name-only") !== "";
  }, (arvore) => baselineDaTarefa(arvore, { script, rodar: () => {
    chamadas++;
    return { status: 0, stderr: "" };
  } }));
  assert.equal(r.status, "descartar");
  assert.equal(chamadas, 0);
  assert.equal(git("rev-list", "--count", "HEAD"), "1");
});

test("aposDev termina o commit da tarefa antes do baseline", () => {
  const { wt, git, json } = preparar();
  writeFileSync(join(wt, "tarefa.txt"), "mudança do dev");
  const r = aposDev(wt, () => {
    git("add", "--", "tarefa.txt");
    git("commit", "--no-verify", "-qm", "dev");
    return true;
  }, (arvore) => baselineDaTarefa(arvore, { script, rodar: () => {
    assert.equal(git("log", "-1", "--format=%s"), "dev");
    writeFileSync(json, "{}\n");
    return { status: 0, stderr: "" };
  } }));
  assert.equal(r.status, "comitado");
  assert.equal(git("rev-list", "--count", "HEAD"), "3");
  assert.equal(git("show", "--format=", "--name-only", "HEAD"), arquivo);
});
