import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { atualizar, idadeMin, lerCache, parseUso, gravarCache } from "./ia-gemini.ts";

const linhas = "Gemini Models\tWeekly Limit Remaining\t87%\t2026-10-25T22:30:04Z\nClaude and GPT models\tWeekly Limit Remaining\t100%\t2026-10-27T20:29:36Z";
test("parseUso lê os grupos semanais conhecidos e ignora linhas inválidas", () => {
  assert.deepEqual(parseUso(`${linhas}\nGemini Models\tDaily Limit Remaining\t20%\t2026-10-25T22:30:04Z\nGemini Models\tWeekly Limit Remaining\tabc%\t2026-10-25T22:30:04Z\nGemini Models\tWeekly Limit Remaining\t1%\nruim`), [
    { nome: "Gemini", restantePct: 87, renovaEm: Date.parse("2026-10-25T22:30:04Z") },
    { nome: "Claude/GPT (agy)", restantePct: 100, renovaEm: Date.parse("2026-10-27T20:29:36Z") },
  ]);
  assert.deepEqual(parseUso(""), []);
});

test("atualizar preserva cache se executor falha ou não retorna grupos", async () => {
  const dir = mkdtempSync(join(tmpdir(), "gemini-test-")), arquivo = join(dir, "cache.json");
  try {
  const antigo = { em: 123, grupos: [] };
  gravarCache(arquivo, antigo);
  const bytes = readFileSync(arquivo);
  assert.equal(await atualizar(async () => { throw new Error("falhou"); }, arquivo), false);
  assert.deepEqual(readFileSync(arquivo), bytes);
  assert.equal(await atualizar(async () => "sem grupos", arquivo), false);
  assert.deepEqual(readFileSync(arquivo), bytes);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("atualizar grava hora de término e substitui cache atomicamente", async () => {
  const dir = mkdtempSync(join(tmpdir(), "gemini-test-")), arquivo = join(dir, "cache.json");
  try {
  writeFileSync(arquivo, "conteúdo velho incompleto");
  const inicio = Date.now();
  assert.equal(await atualizar(async () => { await new Promise((r) => setTimeout(r, 50)); return linhas; }, arquivo), true);
  const cache = lerCache(arquivo);
  assert.ok(cache && cache.em >= inicio + 45);
  assert.equal(cache?.grupos.length, 2);
  assert.deepEqual(readdirSync(dir), ["cache.json"]);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("lerCache rejeita JSON inválido e idadeMin calcula minutos", () => {
  const dir = mkdtempSync(join(tmpdir(), "gemini-test-")), arquivo = join(dir, "cache.json");
  try {
  writeFileSync(arquivo, "{");
  assert.equal(lerCache(arquivo), null);
  assert.equal(idadeMin({ em: 1000, grupos: [] }, 1000), 0);
  assert.equal(idadeMin({ em: 1000, grupos: [] }, 661_000), 11);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

