import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import path from "node:path";
import { localDay } from "./format.ts";

const file = process.env.JARVIS_DB ?? path.join(process.cwd(), "data", "jarvis.db");
if (file !== ":memory:") mkdirSync(path.dirname(file), { recursive: true });

// Valores sempre com sinal: negativo = saiu dinheiro, positivo = entrou.
export const db = new DatabaseSync(file);
db.exec(`
  PRAGMA busy_timeout = 5000;
  PRAGMA journal_mode = WAL;
  CREATE TABLE IF NOT EXISTS accounts (
    id TEXT PRIMARY KEY, item_id TEXT, type TEXT, subtype TEXT, name TEXT, number TEXT,
    balance REAL, credit_limit REAL, available_limit REAL, due_date TEXT, updated_at TEXT
  );
  CREATE TABLE IF NOT EXISTS transactions (
    id TEXT PRIMARY KEY, account_id TEXT, date TEXT, description TEXT, amount REAL,
    category TEXT, category_raw TEXT, installment INTEGER, total_installments INTEGER, bill_id TEXT
  );
  CREATE INDEX IF NOT EXISTS tx_date ON transactions(date);
  CREATE TABLE IF NOT EXISTS bills (
    id TEXT PRIMARY KEY, account_id TEXT, due_date TEXT, total REAL
  );
  CREATE TABLE IF NOT EXISTS items (
    id TEXT PRIMARY KEY, updated_at TEXT, status TEXT
  );
  CREATE TABLE IF NOT EXISTS investments (
    id TEXT PRIMARY KEY, item_id TEXT, type TEXT, subtype TEXT, name TEXT,
    balance REAL, profit REAL, date TEXT
  );
  CREATE TABLE IF NOT EXISTS avisos (
    id INTEGER PRIMARY KEY, em TEXT, tipo TEXT, titulo TEXT, texto TEXT, url TEXT, chave TEXT,
    lido INTEGER DEFAULT 0, enviado INTEGER DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS avisos_chave ON avisos(chave, em);
  CREATE TABLE IF NOT EXISTS push_subs (
    endpoint TEXT PRIMARY KEY, p256dh TEXT, auth TEXT
  );
`);

// Colunas novas em bancos já criados (o SQLite não tem ADD COLUMN IF NOT EXISTS).
for (const [t, c] of [["transactions", "bill_month TEXT"], ["bills", "close_date TEXT"]]) {
  try { db.exec(`ALTER TABLE ${t} ADD COLUMN ${c}`); } catch { /* já existe */ }
}

export type Row = Record<string, string | number | null>;

// Uma cópia consistente por dia de Brasília, inclusive com alterações ainda no WAL.
export function backupDiario(source = db, directory = path.join(path.dirname(file), "backup"), now = new Date()) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const destination = path.join(directory, `jarvis-${localDay(now)}.db`);
  const created = !existsSync(destination);
  if (created) {
    const temporary = `${destination}.${randomUUID()}.tmp`;
    try {
      source.prepare("VACUUM INTO ?").run(temporary);
      // Uma falha nunca deixa um arquivo incompleto com o nome definitivo.
      renameSync(temporary, destination);
    } finally {
      rmSync(temporary, { force: true });
    }
  }
  // Só remove cópias nossas; roda também quando a cópia do dia já existe.
  const backups = readdirSync(directory).filter((name) => /^jarvis-\d{4}-\d{2}-\d{2}\.db$/.test(name)).sort().reverse();
  for (const name of backups.slice(7)) rmSync(path.join(directory, name));
  return created ? destination : null;
}

// `clear` roda na mesma transação antes de gravar: espelha a origem (some o que a Pluggy não manda mais).
// Uma resposta vazia da API não deve zerar os dados já sincronizados.
export function upsert(table: string, rows: Row[], clear?: [sql: string, ...params: string[]]) {
  if (!rows.length) return;
  const cols = [...new Set(rows.flatMap(Object.keys))];
  const stmt = db.prepare(
    `INSERT OR REPLACE INTO ${table} (${cols.join(",")}) VALUES (${cols.map(() => "?").join(",")})`,
  );
  db.exec("BEGIN");
  try {
    if (clear) db.prepare(clear[0]).run(...clear.slice(1));
    for (const r of rows) stmt.run(...cols.map((c) => r[c] ?? null));
    db.exec("COMMIT");
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}
