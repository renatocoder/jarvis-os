import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { contarTexto } from "./rebranding.ts";

const arquivos = ["app/estudos/page.tsx", "app/estudos/nota/page.tsx"];
const ler = (arquivo: string) => readFileSync(new URL(`../${arquivo}`, import.meta.url), "utf8");

for (const arquivo of arquivos) {
  test(`${arquivo}: tokens, linhas e um primário`, () => {
    const texto = ler(arquivo);
    for (const valor of Object.values(contarTexto(arquivo, texto))) assert.equal(valor, 0);
    assert.doesNotMatch(texto, /bg-ink|font-mono|#[0-9a-f]{3,6}\b|text-\[(?:[0-9]|10)px\]/i);
    for (const classe of texto.matchAll(/className=(?:"([^"]*)"|\{\x60([\s\S]*?)\x60\})/g)) {
      const valor = classe[1] ?? classe[2];
      assert.ok(!(/rounded-/.test(valor) && /\bborder\b/.test(valor)), valor);
    }
    assert.ok((texto.match(/\bbtn-primary\b/g)?.length ?? 0) <= 1);
    assert.match(texto, /container-leitura/);
    const summaries = [...texto.matchAll(/<summary\b[\s\S]*?<\/summary>/g)];
    assert.ok(summaries.length > 0);
    for (const [summary] of summaries) {
      assert.match(summary, /hit min-h-11/);
      assert.doesNotMatch(summary, /<(?:a|button)\b/);
    }
  });
}

test("Estudos: livros sem detalhes aninhados e ações principais visíveis", () => {
  const texto = ler(arquivos[0]);
  const livro = texto.match(/<details key=\{sec\}[\s\S]*?<\/details>/)?.[0] ?? "";
  assert.ok(livro.length > 0);
  assert.equal(livro.match(/<details\b/g)?.length, 1);
  assert.match(livro, /open=\{sec === "Lendo" \|\| undefined\}/);
  const mais = livro.indexOf("Mais");
  for (const acao of [">Salvar<", ">Pra frente<", "{step[0]}"]) {
    const posicao = livro.indexOf(acao);
    assert.ok(posicao >= 0 && (mais < 0 || posicao < mais));
  }
});

test("Estudos: todo o tópico envia o checklist com alvo de 44 px", () => {
  const texto = ler(arquivos[0]);
  const form = texto.match(/<form action=\{toggleTopic\}[\s\S]*?<\/form>/)?.[0] ?? "";
  const marcador = form.match(/<Marcador\b[\s\S]*?\/>/)?.[0] ?? "";
  assert.match(marcador, /type="submit"/);
  assert.match(marcador, /done=\{x\.done\}/);
  assert.match(marcador, /aria-label=\{x\.done \? `Desmarcar/);
  assert.match(form, /w-full/);
  assert.match(form, /min-h-(?:\[var\(--hit\)\]|11)/);
  assert.doesNotMatch(form, /<button\b|<svg\b|linha-marcador/);
  assert.equal(form.match(/<Marcador\b/g)?.length, 1);
  const conteudo = form.replace(/<input\b[^>]*\/>/g, "");
  assert.equal(conteudo.match(/>\{x\.text\}</g)?.length, 1);
  assert.ok(form.indexOf(marcador) < form.indexOf(">{x.text}</span>"));
});

test("Estudos: listas antes dos formulários de criação recolhidos", () => {
  const texto = ler(arquivos[0]);
  for (const action of ["logSession", "newNote"]) {
    const details = [...texto.matchAll(/<details\b[\s\S]*?<\/details>/g)]
      .find(([trecho]) => trecho.includes(`action={${action}}`));
    assert.ok(details);
    assert.match(details[0], /<summary[^>]*>\+/);
    assert.doesNotMatch(details[0].split(">", 1)[0], /\bopen/);
  }
  assert.ok(texto.indexOf("wk.recent.map") < texto.indexOf("action={logSession}"));
  assert.ok(texto.indexOf("found.map") < texto.indexOf("action={newNote}"));
});

test("Nota: busca sem resultado abre os dados e só o primeiro formulário é primário", () => {
  const texto = ler(arquivos[1]);
  const details = texto.match(/<details open=\{sp\.achou === "0" \|\| undefined\}[\s\S]*?<\/details>/)?.[0] ?? "";
  assert.match(details, /Não achei: preencha à mão\./);
  assert.match(texto, /heads\.map\(\(h, i\)/);
  assert.match(texto, /i === 0 \? "btn-primary" : "btn-secondary"/);
});
