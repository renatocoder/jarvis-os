import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";

const defaultPath = () => process.env.CHAT_SYNC_DB ?? fileURLToPath(new URL("./data/cursor.db", import.meta.url));

// Ler pendências em dry-run não cria banco nem diretório.
export function getOffset(id, dbPath = defaultPath()) {
  if (!existsSync(dbPath)) return 0;
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    if (!db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='chat_cursor'").get()) return 0;
    return db.prepare("SELECT byte_offset o FROM chat_cursor WHERE session_id=?").get(id)?.o ?? 0;
  } finally { db.close(); }
}

export function setOffset(id, projeto, offset, dbPath = defaultPath()) {
  mkdirSync(dirname(dbPath), { recursive: true });
  const db = new DatabaseSync(dbPath);
  try {
    db.exec("CREATE TABLE IF NOT EXISTS chat_cursor (session_id TEXT PRIMARY KEY, projeto TEXT, byte_offset INTEGER NOT NULL)");
    db.prepare("INSERT INTO chat_cursor VALUES (?,?,?) ON CONFLICT(session_id) DO UPDATE SET byte_offset=excluded.byte_offset").run(id, projeto, offset);
  } finally { db.close(); }
}
