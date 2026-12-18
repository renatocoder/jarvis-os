// npm test — vault temporário, nunca o real.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const root = mkdtempSync(path.join(tmpdir(), "grafo-"));
process.env.JARVIS_VAULT = root;
for (const d of ["a", "ia", "privado", ".obsidian"]) mkdirSync(path.join(root, d));
const w = (f: string, t: string) => writeFileSync(path.join(root, f), t);
w("a/A.md", "---\nmateria: \"[[M]]\"\n---\nvê [[B|apelido]] e [[B#sec]] e [[Fantasma]] e [[A]]\n");
w("a/B.md", "volta [[a/A]]\n");
w("M.md", "matéria\n");
w("solta.md", "sem links\n");
w("ia/segredo.md", "[[A]]\n");
w("privado/x.md", "[[A]]\n");
w(".obsidian/c.md", "[[A]]\n");
const { vaultGraph, codeGraph } = await import("./grafo.ts");

test("grafo do vault: alias, seção, pasta no link, fantasma, sem auto-link e sem pastas proibidas", () => {
  const g = vaultGraph();
  assert.deepEqual(g.nodes.map((n) => n.id).sort(), ["A", "B", "Fantasma", "M"]);
  const e = g.edges.map((x) => `${x.from}>${x.to}`).sort();
  assert.deepEqual(e, ["A>B", "A>Fantasma", "A>M", "B>A"]);
  assert.equal(g.nodes.find((n) => n.id === "Fantasma")!.group, "sem nota");
  assert.equal(g.nodes.find((n) => n.id === "M")!.group, "raiz");
});

test("grafo de código sem arquivo avisa em vez de quebrar", () => {
  const g = codeGraph("nao-existe");
  assert.equal(g.nodes.length, 0);
  assert.match(g.note!, /graphify update/);
});
