import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { contarTexto } from "./rebranding.ts";

const arquivos = ["Chat", "LuzControles", "TomadaControles"] as const;
const ler = (nome: string) => readFileSync(new URL(`../components/${nome}.tsx`, import.meta.url), "utf8");

for (const nome of arquivos) {
  test(`${nome}: marca Papel e alvos de toque`, () => {
    const texto = ler(nome);
    assert.deepEqual(contarTexto(`components/${nome}.tsx`, texto), {
      hex: 0, bgInkBotao: 0, fontMono: 0, textoPequeno: 0, roundedBorder: 0, btnPrimary: 0,
    });
    assert.doesNotMatch(texto, /\bbg-ink\b/);
    assert.doesNotMatch(texto, /\b(size|min-h)-(9|10)\b/);
  });
}

test("Chat: linhas, ajuda recolhida e um primário no envio", () => {
  const texto = ler("Chat");
  assert.equal(texto.match(/\bbtn-primary\b/g)?.length, 1);
  assert.match(texto, /className="btn-primary[^"]*">Enviar<\/button>/);
  assert.match(texto, /import \{ Linha \} from "\.\/ui"/);
  assert.match(texto, /<Linha as="li"/);
  assert.match(texto, /<details\b[^>]*><summary\b[^>]*>O que posso pedir<\/summary>/);
  assert.doesNotMatch(texto, /<summary\b[^>]*>[\s\S]*?<button[\s\S]*?<\/summary>/);
  assert.doesNotMatch(texto, />Confirmar<\/button>|>Cancelar<\/button>/);
});
