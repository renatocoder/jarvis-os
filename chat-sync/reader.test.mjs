import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, appendFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readFrom } from "./reader.mjs";

const f = join(mkdtempSync(join(tmpdir(), "cs-")), "s.jsonl");
const L = (o) => JSON.stringify(o) + "\n";
writeFileSync(f,
  L({ type: "user", uuid: "1", message: { content: "oi" } }) +
  L({ type: "user", uuid: "2", message: { content: "<system-reminder>x</system-reminder>" } }) +
  L({ type: "assistant", uuid: "3", message: { content: [{ type: "thinking", thinking: "..." }, { type: "text", text: "olá" }] } }) +
  L({ type: "assistant", uuid: "4", message: { content: [{ type: "tool_use" }] } }) +
  '{"type":"user","uuid":"5","mess'); // linha incompleta
let r = readFrom(f, 0);
assert.deepEqual(r.turns.map((t) => t.id), ["1", "3"]);
appendFileSync(f, 'age":{"content":"fim"}}\n');
const r2 = readFrom(f, r.offset);
assert.deepEqual(r2.turns.map((t) => t.id), ["5"]);
assert.equal(readFrom(f, r2.offset).turns.length, 0);
console.log("ok");
