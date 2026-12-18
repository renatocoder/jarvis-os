import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const ler = (arquivo: string) => readFileSync(new URL(`../app/estudos/${arquivo}`, import.meta.url), "utf8");

for (const arquivo of ["page.tsx", "nota/page.tsx"]) {
  test(`Estudos Obsidiana: ${arquivo} usa tipografia e cores semânticas`, () => {
    const texto = ler(arquivo);
    assert.doesNotMatch(texto, /text-\[\d+(?:\.\d+)?px\]|Space Grotesk|font-serif|orange|terracota|font-mono|bg-ink|#[0-9a-f]{3,8}\b/i);
    assert.doesNotMatch(texto, /outline-none/);
    assert.ok((texto.match(/\bbtn-primary\b/g)?.length ?? 0) <= 1);
    assert.match(texto, /card lista-agrupada/);
    assert.match(texto, /<Linha as="li"/);
  });
}

test("Estudos Obsidiana: meta semanal usa progresso nativo e um destaque", () => {
  const texto = ler("page.tsx");
  assert.match(texto, /<progress className="progresso" value=\{pct\} max=\{100\} aria-label="Meta da semana"/);
  assert.doesNotMatch(texto, /role="progressbar"/);
  assert.match(texto, /<Title sub=/);
  assert.match(texto, /<Hero\b/);
  assert.equal(texto.match(/\bcard-hero\b/g)?.length, 1);
  assert.match(texto, /className="selo[^"\n]*">\{p\.done\}\/\{p\.total\}/);
});

test("Estudos Obsidiana: checklist reutiliza Marcador e preserva os dados enviados", () => {
  const texto = ler("page.tsx");
  assert.match(texto, /import \{[^}]*\bMarcador\b[^}]*\} from "@\/components\/ui"/);
  const form = texto.match(/<form action=\{toggleTopic\}[\s\S]*?<\/form>/)?.[0] ?? "";
  assert.match(form, /<Marcador type="submit" done=\{x\.done\} aria-label=\{x\.done \? `Desmarcar \$\{x\.text\}` : `Marcar \$\{x\.text\}`\} \/>/);
  for (const campo of ["file", "line", "text"]) {
    assert.ok(form.includes(`<input type="hidden" name="${campo}" value={x.${campo}} />`));
  }
  assert.match(form, /text-muted line-through/);
  assert.doesNotMatch(form, /<button\b|<svg\b|linha-marcador/);
});

test("Estudos Obsidiana: carregamento tem status acessível e esqueletos decorativos", () => {
  const texto = ler("loading.tsx");
  assert.match(texto, /\bskel\b/);
  assert.match(texto, /aria-hidden="true"/);
  assert.match(texto, /aria-busy="true"/);
  assert.match(texto, /role="status"/);
  assert.match(texto, /Carregando seus estudos/);
});

test("Estudos Obsidiana: erro permite tentar de novo sem usar vermelho", () => {
  const texto = ler("error.tsx");
  assert.match(texto, /^"use client"/);
  assert.match(texto, /<Card\b/);
  assert.match(texto, /role="alert"/);
  assert.match(texto, /className="btn-secondary" onClick=\{\(\) => reset\(\)\}/);
  assert.match(texto, />Tentar de novo<\/button>/);
  assert.doesNotMatch(texto, /text-down|red/i);
});

test("Estudos Obsidiana: vazios orientam uma ação concreta", () => {
  const texto = ler("page.tsx");
  assert.match(texto, /Nenhuma sessão recente\./);
  assert.match(texto, /Abra “Registrar sessão”/);
  assert.match(texto, /Nenhum livro na estante\./);
  assert.match(texto, /href=\{obsidianUrl\(LIVROS\)\}/);
  assert.match(texto, /Nenhum tópico de estudo\./);
  assert.match(texto, /href=\{obsidianUrl\(src\.file\)\}/);
  assert.match(texto, />Limpar busca<\/Link>/);
  assert.match(texto, /Abra “Criar nota”/);
  const nota = ler("nota/page.tsx");
  assert.match(nota, /Nenhuma anotação ainda\./);
  assert.match(nota, /guardar sua primeira anotação/);
});
