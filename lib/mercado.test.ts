// npm test — vault temporário.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const root = mkdtempSync(path.join(tmpdir(), "vault-"));
process.env.JARVIS_VAULT = root;
const { addItem, clearDone, pending, shopping, FILE } = await import("./mercado.ts");
const { toggleCheck } = await import("./vault.ts");

test("lista: cria a nota, agrupa por seção na ordem fixa e não duplica", () => {
  assert.deepEqual(shopping(), []);
  assert.equal(addItem("Banana", "Frutas e legumes"), true);
  assert.equal(addItem("Leite", "Laticínios"), true);
  assert.equal(addItem("  banana ", "Frutas e legumes"), false);
  assert.equal(addItem("Tomate", "Frutas e legumes"), true);
  assert.equal(addItem("Pilha", "seção inventada"), true); // cai em Outros
  assert.equal(addItem("   ", "Outros"), false);
  assert.deepEqual(shopping().map((s) => [s.name, s.items.map((i) => i.text)]),
    [["Frutas e legumes", ["Banana", "Tomate"]], ["Laticínios", ["Leite"]], ["Outros", ["Pilha"]]]);
});

test("marcar, limpar comprados e preservar texto solto", () => {
  const banana = shopping()[0].items[0];
  toggleCheck(FILE, banana.line, banana.text);
  assert.deepEqual(pending(), ["Tomate", "Leite", "Pilha"]);
  assert.equal(addItem("Banana", "Frutas e legumes"), true); // comprada, pode pedir de novo
  const f = path.join(root, FILE);
  writeFileSync(f, readFileSync(f, "utf8") + "\nlembrar do cupom\n");
  assert.equal(clearDone(), 1);
  assert.match(readFileSync(f, "utf8"), /lembrar do cupom/);
  assert.deepEqual(pending(), ["Tomate", "Banana", "Leite", "Pilha"]);
});
