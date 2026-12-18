import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { contarTexto } from "./rebranding.ts";

const ler = (arquivo: string) => readFileSync(new URL(`../${arquivo}`, import.meta.url), "utf8");
const pagina = ler("app/saude/page.tsx");
const logbook = ler("components/Logbook.tsx");

for (const [arquivo, texto] of [["app/saude/page.tsx", pagina], ["components/Logbook.tsx", logbook], ["components/Habits.tsx", ler("components/Habits.tsx")]]) {
  test(`${arquivo}: tokens, tipografia e linhas da Saúde`, () => {
    const contagem = contarTexto(arquivo, texto);
    for (const metrica of ["hex", "bgInkBotao", "fontMono", "textoPequeno", "roundedBorder"] as const) {
      assert.equal(contagem[metrica], 0, metrica);
    }
    assert.doesNotMatch(texto, /bg-ink/);
    assert.doesNotMatch(texto, /#[0-9a-f]{3,8}\b/i);
    assert.doesNotMatch(texto, /font-mono|text-\[(?:[0-9]|10)(?:\.\d+)?px\]/);
  });
}

test("Saúde: apenas o registro de peso tem ação primária", () => {
  assert.ok((pagina.match(/\bbtn-primary\b/g) ?? []).length <= 1);
  assert.doesNotMatch(logbook, /\bbtn-primary\b/);
});

test("Saúde: todos os hábitos usam o modo Linha com Marcador", () => {
  const chamadas = [...pagina.matchAll(/<HabitChips\b[^>]*>/g)];
  assert.ok(chamadas.length > 0);
  const habits = ler("components/Habits.tsx");
  assert.match(habits, /<Linha\b/);
  assert.match(habits, /<Marcador\b/);
  assert.match(habits, /"Desmarcar" : "Marcar"/);
  assert.doesNotMatch(habits, /\blinha\b/);
  assert.doesNotMatch(habits, /compact/);
  assert.doesNotMatch(habits, /grid-cols/);
});

test("Logbook: resumos distribuem nome e última carga com flex", () => {
  const resumos = [...logbook.matchAll(/<summary className="([^"]*)">/g)];
  assert.ok(resumos.length > 0);
  for (const [, classes] of resumos) {
    if (classes.includes("justify-between")) assert.match(classes, /\bflex\b/);
    assert.match(classes, /\bhit\b/);
  }
  assert.match(logbook, /<details>/);
  assert.match(logbook, /btn-secondary/);
});

test("Saúde: coluna de leitura e registro recolhido", () => {
  assert.match(pagina, /container-leitura/);
  assert.match(pagina, /<details\b/);
  assert.doesNotMatch(pagina, /className="card(?:\s|")/);
});
