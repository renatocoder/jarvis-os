import assert from "node:assert/strict";
import { test } from "node:test";
import { existsSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

process.env.JARVIS_DB = ":memory:";
const { db, backupDiario } = await import("./db.ts");

test("conexão financeira espera até cinco segundos por bloqueios", () => {
  assert.equal(db.prepare("PRAGMA busy_timeout").get()?.timeout, 5000);
});

test("backup em memória é íntegro, usa Brasília e não sobrescreve a cópia do dia", () => {
  const root = mkdtempSync(path.join(tmpdir(), "jarvis-backup-"));
  const directory = path.join(root, "cópias d'água");
  const source = new DatabaseSync(":memory:");
  try {
    source.exec("CREATE TABLE teste(id INTEGER PRIMARY KEY, valor TEXT); INSERT INTO teste VALUES (1, 'original')");
    const first = backupDiario(source, directory, new Date("2026-11-02T02:59:59Z"));
    assert.equal(first, path.join(directory, "jarvis-2026-11-01.db"));
    source.exec("UPDATE teste SET valor = 'alterado'");
    assert.equal(backupDiario(source, directory, new Date("2026-11-02T02:59:59Z")), null);
    const saved = new DatabaseSync(first!, { readOnly: true });
    try {
      assert.equal(saved.prepare("PRAGMA integrity_check").get()?.integrity_check, "ok");
      assert.equal(saved.prepare("SELECT valor FROM teste").get()?.valor, "original");
    } finally { saved.close(); }
    assert.equal(backupDiario(source, directory, new Date("2026-11-02T03:00:00Z")), path.join(directory, "jarvis-2026-11-02.db"));
    assert.deepEqual(readdirSync(directory).sort(), ["jarvis-2026-11-01.db", "jarvis-2026-11-02.db"]);
  } finally {
    source.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("backup inclui dados confirmados no WAL sem precisar dos arquivos auxiliares", () => {
  const root = mkdtempSync(path.join(tmpdir(), "jarvis-backup-wal-"));
  const file = path.join(root, "origem.db");
  const source = new DatabaseSync(file);
  try {
    source.exec("PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0; CREATE TABLE teste(valor INTEGER); INSERT INTO teste VALUES (42)");
    assert.ok(statSync(`${file}-wal`).size > 0);
    const destination = backupDiario(source, path.join(root, "backup"), new Date("2026-11-01T12:00:00Z"));
    const saved = new DatabaseSync(destination!, { readOnly: true });
    try {
      assert.equal(saved.prepare("PRAGMA integrity_check").get()?.integrity_check, "ok");
      assert.equal(saved.prepare("SELECT valor FROM teste").get()?.valor, 42);
    } finally { saved.close(); }
  } finally {
    source.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("retenção guarda os sete dias mais recentes e preserva arquivos alheios", () => {
  const root = mkdtempSync(path.join(tmpdir(), "jarvis-backup-retencao-"));
  const source = new DatabaseSync(":memory:");
  try {
    writeFileSync(path.join(root, "outro.db"), "preservar");
    source.exec("CREATE TABLE teste(valor INTEGER)");
    for (let day = 1; day <= 9; day++) backupDiario(source, root, new Date(`2026-11-0${day}T12:00:00Z`));
    const expected = Array.from({ length: 7 }, (_, i) => `jarvis-2026-11-0${i + 3}.db`);
    assert.deepEqual(readdirSync(root).sort(), [...expected, "outro.db"]);
    // Limpeza pendente é retomada mesmo se a cópia do dia já estiver pronta.
    writeFileSync(path.join(root, "jarvis-2026-10-31.db"), "antigo");
    assert.equal(backupDiario(source, root, new Date("2026-11-09T13:00:00Z")), null);
    assert.deepEqual(readdirSync(root).sort(), [...expected, "outro.db"]);
  } finally {
    source.close();
    rmSync(root, { recursive: true, force: true });
  }
});

test("falha não publica cópia incompleta nem remove backups e permite nova tentativa", () => {
  const root = mkdtempSync(path.join(tmpdir(), "jarvis-backup-falha-"));
  const source = new DatabaseSync(":memory:");
  try {
    source.exec("CREATE TABLE teste(valor INTEGER)");
    for (let day = 1; day <= 7; day++) backupDiario(source, root, new Date(`2026-11-0${day}T12:00:00Z`));
    const previous = readdirSync(root).sort();
    source.exec("BEGIN; INSERT INTO teste VALUES (1)");
    try {
      assert.throws(() => backupDiario(source, root, new Date("2026-11-08T12:00:00Z")));
    } finally { source.exec("ROLLBACK"); }
    assert.deepEqual(readdirSync(root).sort(), previous);
    const destination = backupDiario(source, root, new Date("2026-11-08T12:00:00Z"));
    assert.ok(destination && existsSync(destination));
    assert.equal(readdirSync(root).length, 7);
  } finally {
    source.close();
    rmSync(root, { recursive: true, force: true });
  }
});
