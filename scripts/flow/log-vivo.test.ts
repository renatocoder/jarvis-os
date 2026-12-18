import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { AVISO_TRUNCADO, criarLogVivo, LIMITE_LOG, limparSegredos } from "./log-vivo.ts";

const tid = "t1028111751-22943a30";

test("limparSegredos cobre chaves, cabeçalhos, env, JWT, hex e base64", () => {
  const segredos = [
    "sk-" + "exemplo123", "sk-ant-" + "exemplo123", "ghp_" + "exemplo123", "gho_" + "exemplo123",
    "github_pat_" + "exemplo123", "AIza" + "exemplo123", "xoxb-" + "exemplo123", "xoxp-" + "exemplo123",
    "Bearer exemplo123", "Authorization: Basic exemplo123", '"Authorization": "Bearer exemplo123"',
    ...["OPENAI_API_KEY", "TOKEN", "CLIENT_SECRET", "PASSWORD", "PIN", "AUTH_COOKIE"].map((nome) => `${nome}=exemplo123`),
    'mensagem: "export OPENAI_API_KEY=exemplo123"', "eyJ" + "hbGci.eyJleGVtcGxv.c2lnbmF0dXJl",
    "a1".repeat(16), "Ab3+/dEf".repeat(4) + "==", "/" + "AbCd1234".repeat(5), "AbCd_123-".repeat(5),
  ];
  for (const segredo of segredos) {
    const limpo = limparSegredos(`antes ${segredo} depois`);
    assert.ok(limpo.includes("[removido]"), segredo);
    assert.ok(!limpo.includes("exemplo123"), segredo);
    assert.ok(!limpo.includes(segredo), segredo);
  }
  for (const comum of ["npm test ok", "/home/usuario/projetos/jarvis/components/TerminalFlow.tsx", "/home/usuario/projetos/jarvis/components", "scripts/flow/flow.ts"]) {
    assert.equal(limparSegredos(comum), comum);
  }
});

test("filtro preserva código, eventos e SHAs sem vazar valores JSON curtos", () => {
  const sha = "0123456789abcdef".repeat(2) + "01234567";
  for (const comum of ["key=valor", "author=Usuário", "shipping = gratis", "token == outro", "token = = outro", "bypass=true", `HEAD ${sha}`, `rev-parse ${sha}`]) {
    assert.equal(limparSegredos(comum), comum);
  }
  const evento = {
    type: "assistant", message: `author=Usuário key=valor HEAD ${sha}`,
    dados: { api_key: "abc", password: "x", token: "curto", apiKey: "z", client_secret: sha, chave: "visível" },
    trechos: ['"api_key": "abc", "fim": true', "export OPENAI_API_KEY=abc", "URL_LOCAL=http://localhost"],
    fim: "continua visível",
  };
  const limpo = limparSegredos(JSON.stringify(evento));
  assert.deepEqual(JSON.parse(limpo), {
    ...evento,
    dados: { api_key: "[removido]", password: "[removido]", token: "[removido]", apiKey: "[removido]", client_secret: "[removido]", chave: "visível" },
    trechos: ['"api_key": "[removido]", "fim": true', "export OPENAI_API_KEY=[removido]", "URL_LOCAL=[removido]"],
  });
  for (const [nome, valor] of [["api_key", "abc"], ["password", "x"], ["token", "curto"]]) {
    assert.equal(limparSegredos(`"${nome}": "${valor}", "fim": true`), `"${nome}": "[removido]", "fim": true`);
  }
  assert.equal(limparSegredos('TOKEN="abc"; fim visível'), 'TOKEN="[removido]"; fim visível');
  assert.equal(limparSegredos("Authorization: Basic abc; fim visível"), "Authorization: [removido]; fim visível");
  assert.equal(limparSegredos("conteúdo de .env:\nURL_LOCAL=http://localhost\n  export USUARIO_LOCAL=usuario\nfim"), "conteúdo de .env:\nURL_LOCAL=[removido]\n  export USUARIO_LOCAL=[removido]\nfim");
});

test("pedaços ficam no buffer até a linha terminar, separados por canal; close grava o resto", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "flow-fragmentos-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const log = criarLogVivo(tid, "dev claude", dir);
  const arquivo = join(dir, `${tid}.log`);
  log.escrever("sk-an");
  assert.ok(!readFileSync(arquivo, "utf8").includes("sk-an"));
  log.escrever("aviso normal\n", "stderr");
  log.escrever("t-abc123\n");
  log.escrever("Bearer exemplo123");
  log.fechar();
  log.fechar();
  const texto = readFileSync(arquivo, "utf8");
  assert.match(texto, /── dev claude · \d{2}:\d{2}:\d{2} ──/);
  assert.match(texto, /aviso normal\n\[removido\]\nBearer \[removido\]\n$/);
  assert.ok(!texto.includes("sk-an"));
  assert.ok(!texto.includes("abc123"));
  assert.ok(!texto.includes("exemplo123"));
  assert.equal(statSync(dir).mode & 0o777, 0o700);
  assert.equal(statSync(arquivo).mode & 0o777, 0o600);
});

test("3 MB truncam uma única vez em até 2 MB incluindo o aviso, inclusive entre fases", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "flow-limite-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const arquivo = join(dir, `${tid}.log`);
  const log = criarLogVivo(tid, "gate", dir);
  // Palavras comuns, sem sequências longas que seriam removidas como base64.
  const linha = "saída normal de teste ".repeat(100) + "\n";
  for (let bytes = 0; bytes < 3 * 1024 * 1024; bytes += Buffer.byteLength(linha)) log.escrever(linha);
  log.fechar();
  const outro = criarLogVivo(tid, "revisão", dir);
  outro.escrever("mais saída\n");
  outro.fechar();
  const conteudo = readFileSync(arquivo, "utf8");
  assert.equal(statSync(arquivo).size, LIMITE_LOG);
  assert.equal(conteudo.split("[log truncado em 2 MB]").length - 1, 1);
  assert.ok(conteudo.endsWith(AVISO_TRUNCADO));
});

test("linha sem quebra tem buffer limitado e não deixa vazar seu final", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "flow-linha-longa-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const log = criarLogVivo(tid, "gate", dir);
  const parte = "texto comum ".repeat(4096);
  for (let i = 0; i < 100; i++) log.escrever(parte);
  log.escrever("segredo no resto da linha\nsaída seguinte\n");
  log.fechar();
  const texto = readFileSync(join(dir, `${tid}.log`), "utf8");
  assert.match(texto, /\[linha longa omitida\]\nsaída seguinte\n$/);
  assert.ok(!texto.includes("segredo"));
  assert.ok(Buffer.byteLength(texto) < 1024);
});

test("marcadores vêm antes da saída, sem sobrescrever fases anteriores", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "flow-fases-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const fase of ["dev codex", "revisão", "gate", "baseline"]) {
    const log = criarLogVivo(tid, fase, dir);
    log.escrever(`saída ${fase}\n`);
    log.fechar();
  }
  const texto = readFileSync(join(dir, `${tid}.log`), "utf8");
  let anterior = -1;
  for (const fase of ["dev codex", "revisão", "gate", "baseline"]) {
    const marcador = texto.indexOf(`── ${fase} ·`);
    const saida = texto.indexOf(`saída ${fase}`);
    assert.ok(marcador > anterior && saida > marcador);
    anterior = saida;
  }
});

test("falha no arquivo de log não interrompe o consumidor", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "flow-falha-log-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const log = criarLogVivo("../invalido", "gate", dir);
  assert.doesNotThrow(() => { log.escrever("saída\n"); log.fechar(); });
});
