// Lê sessões do Claude Desktop/Code (~/.claude/projects/*/<id>.jsonl) a partir de um offset.
import { openSync, readSync, fstatSync, closeSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const PROJECTS = join(homedir(), ".claude", "projects");

const textOf = (c) =>
  typeof c === "string" ? c : (c ?? []).filter((b) => b.type === "text").map((b) => b.text).join("\n");

// Mensagens injetadas pelo harness (hooks, lembretes, comandos), não são fala do usuário.
const noise = (t) => /^\s*<(system-reminder|command-|local-command|task-notification)/.test(t);

export function turnsFromLines(lines) {
  const turns = [];
  for (const line of lines) {
    let e;
    try { e = JSON.parse(line); } catch { continue; }
    if ((e.type !== "user" && e.type !== "assistant") || e.isSidechain || e.isMeta) continue;
    const text = textOf(e.message?.content).trim();
    if (!text || noise(text)) continue;
    turns.push({ id: e.uuid, role: e.type, at: e.timestamp, text });
  }
  return turns;
}

// Só consome até a última quebra de linha completa (arquivo pode estar sendo escrito).
export function readFrom(file, offset = 0) {
  const fd = openSync(file, "r");
  try {
    const size = fstatSync(fd).size;
    if (size <= offset) return { turns: [], offset: Math.min(offset, size) };
    const buf = Buffer.alloc(size - offset);
    readSync(fd, buf, 0, buf.length, offset);
    const end = buf.lastIndexOf(10) + 1;
    const lines = buf.subarray(0, end).toString("utf8").split("\n").filter(Boolean);
    return { turns: turnsFromLines(lines), offset: offset + end };
  } finally { closeSync(fd); }
}

export function sessions(root = PROJECTS) {
  const out = [];
  for (const dir of readdirSync(root)) {
    for (const f of readdirSync(join(root, dir))) {
      if (!f.endsWith(".jsonl")) continue;
      const file = join(root, dir, f);
      out.push({ id: f.slice(0, -6), projeto: dir, file, size: statSync(file).size });
    }
  }
  return out;
}
