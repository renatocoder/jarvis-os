import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { reenfileirar } from "./reenfileirar.ts";

const ID = "t1104000000-abcdef12";

function cenario(historico: object[], extra: Record<string, string> = {}) {
  const root = mkdtempSync(join(tmpdir(), "reenf-"));
  writeFileSync(join(root, "historico.jsonl"), historico.map((h) => JSON.stringify(h)).join("\n") + "\n");
  const catalogo = join(root, "projetos.json");
  writeFileSync(catalogo, JSON.stringify({ jarvis: {}, webapp: {} }));
  for (const [nome, conteudo] of Object.entries(extra)) writeFileSync(join(root, nome), conteudo);
  const fila = () => (existsSync(join(root, "fila.md")) ? readFileSync(join(root, "fila.md"), "utf8") : "");
  return { root, catalogo, fila, limpar: () => rmSync(root, { recursive: true, force: true }) };
}

test("projeto vem do histórico", () => {
  const c = cenario([{ id: ID, projeto: "webapp", pedido: "ajuste {a}\nsegunda", resultado: "recusada" }]);
  try {
    assert.equal(reenfileirar(c.root, ID, c.catalogo).projeto, "webapp");
    assert.equal(c.fila(), "- [ ] [webapp] [manual] ajuste {a} segunda\n");
  } finally { c.limpar(); }
});

test("histórico sem projeto: recupera pelo estado", () => {
  const c = cenario([{ id: ID, pedido: "ajuste", resultado: "não rodou: x" }], { [`${ID}.json`]: JSON.stringify({ projeto: "webapp", pedido: "ajuste" }) });
  try { assert.equal(reenfileirar(c.root, ID, c.catalogo).projeto, "webapp"); } finally { c.limpar(); }
});

test("histórico sem projeto: recupera pela etiqueta da fila", () => {
  const c = cenario([{ id: ID, pedido: "ajuste", resultado: "não rodou: x" }], { "fila.md": `- [x] ${ID} [webapp] ajuste\n` });
  try {
    assert.equal(reenfileirar(c.root, ID, c.catalogo).projeto, "webapp");
    assert.match(c.fila(), /\n- \[ \] \[webapp\] \[manual\] ajuste\n$/);
  } finally { c.limpar(); }
});

test("sem nenhuma fonte de projeto: erro e nada na fila", () => {
  const c = cenario([{ id: ID, pedido: "ajuste", resultado: "não rodou: x" }], { "fila.md": `- [x] ${ID} ajuste\n` });
  try {
    assert.throws(() => reenfileirar(c.root, ID, c.catalogo), /projeto desconhecido/);
    assert.equal(c.fila(), `- [x] ${ID} ajuste\n`);
  } finally { c.limpar(); }
});

test("projeto fora de projetos.json: erro e nada na fila", () => {
  const c = cenario([{ id: ID, projeto: "inexistente", pedido: "ajuste" }]);
  try {
    assert.throws(() => reenfileirar(c.root, ID, c.catalogo), /fora do catálogo/);
    assert.equal(c.fila(), "");
  } finally { c.limpar(); }
});
