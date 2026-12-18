import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { LIMITE_SAIDA, shAoVivo } from "./processo-vivo.ts";

const tid = "t1028111751-22943a30";

test("processo ao vivo conserva saída final, stderr e código de saída", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "flow-processo-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const r = await shAoVivo(tid, "gate", process.execPath, ["-e", 'process.stdout.write("saída normal\\n"); process.stderr.write("aviso normal\\n"); process.exitCode = 7;'], { logDir: dir, timeout: 5000 });
  assert.equal(r.status, 7);
  assert.equal(r.error, undefined);
  assert.equal(r.stdout, "saída normal\n");
  assert.equal(r.stderr, "aviso normal\n");
  const log = readFileSync(join(dir, `${tid}.log`), "utf8");
  assert.match(log, /── gate ·/);
  assert.ok(log.includes(r.stdout) && log.includes(r.stderr));
});

test("stdout e stderr compartilham o teto de memória e excesso falha fechado", async (t) => {
  assert.equal(LIMITE_SAIDA, 64 * 1024 * 1024);
  const dir = mkdtempSync(join(tmpdir(), "flow-processo-limite-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const r = await shAoVivo(tid, "revisão", process.execPath, ["-e", 'process.stdout.write("a".repeat(24)); process.stderr.write("b".repeat(24));'], { logDir: dir, maxBuffer: 31, timeout: 5000 });
  assert.equal(r.status, null);
  assert.equal((r.error as NodeJS.ErrnoException)?.code, "ENOBUFS");
  assert.ok(Buffer.byteLength(r.stdout) + Buffer.byteLength(r.stderr) <= 31);
  assert.equal(Buffer.byteLength(r.stdout) + Buffer.byteLength(r.stderr), 31);
});

test("limite de memória não divide caracteres UTF-8", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "flow-processo-utf8-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const r = await shAoVivo(tid, "dev claude", process.execPath, ["-e", 'process.stdout.write("á".repeat(4096));'], { logDir: dir, maxBuffer: 31, timeout: 5000 });
  assert.equal(r.status, null);
  assert.equal((r.error as NodeJS.ErrnoException)?.code, "ENOBUFS");
  assert.equal(r.stdout, "á".repeat(15));
});
