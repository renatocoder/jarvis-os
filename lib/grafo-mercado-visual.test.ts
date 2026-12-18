import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { contarTexto } from "./rebranding.ts";

const arquivos = ["app/grafo/page.tsx", "components/Graph.tsx", "app/mercado/page.tsx"];
const ler = (arquivo: string) => readFileSync(fileURLToPath(new URL(`../${arquivo}`, import.meta.url)), "utf8");
const primarios = (s: string) => (s.match(/btn-primary/g) ?? []).length;

test("Grafo e Mercado usam os padrões visuais sem violações", () => {
  for (const arquivo of arquivos) {
    const s = ler(arquivo);
    assert.doesNotMatch(s, /bg-ink|font-mono/, arquivo);
    const c = contarTexto(arquivo, s);
    for (const metrica of ["hex", "textoPequeno", "roundedBorder"] as const) {
      assert.equal(c[metrica], 0, `${arquivo}: ${metrica}`);
    }
  }
  assert.ok(primarios(ler(arquivos[0])) + primarios(ler(arquivos[1])) <= 1);
  assert.ok(primarios(ler(arquivos[2])) <= 1);
});

test("Mercado usa linhas, marcadores de envio e coluna de leitura", () => {
  const s = ler(arquivos[2]);
  assert.doesNotMatch(s, /Obsidian|\.md/);
  assert.match(s, /import \{[^}]*Linha[^}]*Marcador[^}]*\} from "@\/components\/ui"/);
  assert.match(s, /<Linha as="li"/);
  assert.match(s, /<Marcador type="submit" done=\{!!x.done\}/);
  assert.match(s, /container-leitura/);
  assert.ok(s.indexOf("<form action={addToList}") > s.indexOf("<Linha as="));
});

test("Grafo tem abas de 44 px e carregamento com fundo temático", () => {
  assert.match(ler(arquivos[0]), /className="[^"]*min-h-11/);
  const s = ler(arquivos[1]);
  assert.match(s, /className="[^"]*bg-\[var\(--c-bg\)\]\/80[^\"]*text-fg[^\"]*">Organizando/);
  assert.doesNotMatch(s, /bg-white/);
  assert.match(s, /querySelectorAll<HTMLElement>\("\.vis-tooltip"\)/);
  assert.match(s, /canvas.style.backgroundColor = value\("--c-bg"\)/);
});
