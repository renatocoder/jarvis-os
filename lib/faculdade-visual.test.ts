import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { contarTexto } from "./rebranding.ts";

const arquivos = ["app/faculdade/page.tsx", "app/faculdade/[materia]/page.tsx", "components/Facul.tsx"];
const ler = (arquivo: string) => readFileSync(new URL(`../${arquivo}`, import.meta.url), "utf8");

for (const arquivo of arquivos) {
  test(`${arquivo}: tokens e linhas da Faculdade`, () => {
    const texto = ler(arquivo);
    const contagem = contarTexto(arquivo, texto);
    for (const valor of Object.values(contagem)) assert.equal(valor, 0);
    assert.doesNotMatch(texto, /bg-ink|font-mono|block!/);
    // Inclui bordas condicionais em templates, que o contador geral remove.
    for (const classe of texto.matchAll(/className=(?:"([^"]*)"|\{\x60([\s\S]*?)\x60\})/g)) {
      const valor = classe[1] ?? classe[2];
      assert.ok(!(/rounded-/.test(valor) && /\bborder\b/.test(valor)), valor);
    }
  });
}

test("Faculdade: conteúdo antes das conexões e um único primário", () => {
  const texto = ler(arquivos[0]);
  assert.equal(texto.match(/\bbtn-primary\b/g)?.length, 1);
  assert.match(texto, /container-leitura/);
  const materias = texto.indexOf(">Matérias</h2>");
  const detalhes = texto.indexOf("<details");
  assert.ok(materias >= 0 && detalhes > materias);
  const summary = texto.match(/<summary[\s\S]*?<\/summary>/)?.[0] ?? "";
  assert.match(summary, /hit min-h-11/);
  assert.doesNotMatch(summary, /<(?:button|a)\b/);
});

test("Faculdade: dia atual destacado na grade semanal", () => {
  const texto = ler(arquivos[0]);
  const grade = texto.slice(texto.indexOf(">Aulas da semana</h2>"), texto.indexOf(">Matérias</h2>"));
  assert.match(grade, /d === weekday \? "bg-raised"/);
  assert.match(grade, /font-medium text-ink/);
  assert.match(grade, /· hoje/);
});

const estados = ["app/faculdade/loading.tsx", "app/faculdade/error.tsx"];

for (const arquivo of [...arquivos, ...estados]) {
  test(`${arquivo}: Obsidiana sem cores fixas ou tipografia em pixels`, () => {
    const texto = ler(arquivo);
    assert.doesNotMatch(texto, /#[\da-f]{3,8}\b/i);
    assert.doesNotMatch(texto, /text-\[[^\]]*px\]|font-mono|bg-ink|text-muted\//);
    for (const valor of Object.values(contarTexto(arquivo, texto))) assert.equal(valor, 0);
  });
}

test("Faculdade: carregamento tem esqueletos decorativos e status acessível", () => {
  const texto = ler(estados[0]);
  assert.match(texto, /<Title>Faculdade<\/Title>/);
  assert.match(texto, /className="skel\b/);
  assert.match(texto, /aria-hidden="true"/);
  assert.match(texto, /aria-busy="true"/);
  assert.match(texto, /role="status"[^>]*>Carregando a faculdade…/);
});

test("Faculdade: erro permite recuperar com botão secundário", () => {
  const texto = ler(estados[1]);
  assert.match(texto, /^"use client";/);
  assert.match(texto, /role="alert"/);
  assert.match(texto, /<button[^>]*className="btn-secondary"[^>]*onClick=\{\(\) => reset\(\)\}/);
  assert.doesNotMatch(texto, /text-down|btn-primary/);
});

test("Faculdade: vermelho só no boleto vencido, conexões com alerta neutro e recuperação", () => {
  const texto = ler(arquivos[0]);
  assert.equal(texto.match(/text-down/g)?.length, 1);
  const boleto = texto.match(/<Linha as="li" key=\{b.id\}[\s\S]*?<\/Linha>/)?.[0] ?? "";
  assert.match(boleto, /b.due < now \? "text-down"/);
  assert.match(boleto, /venceu \$\{dateLabel\(b.due\)\}/);
  assert.match(boleto, /valor tabular-nums text-ink/);
  assert.match(boleto, /\[&>button\]:min-h-11/);
  const conexoes = texto.slice(texto.indexOf("<details"));
  assert.doesNotMatch(conexoes, /text-down/);
  assert.equal(conexoes.match(/role="alert"/g)?.length, 3);
  assert.match(conexoes, /moodle\?\.error \? "Tentar de novo"/);
  assert.match(conexoes, /ea\?\.error \? "Tentar de novo"/);
  assert.match(conexoes, /className="btn-secondary"/);
  assert.match(conexoes, /label htmlFor="moodle-user"/);
  assert.match(conexoes, /input id="moodle-user"[^>]*min-h-11/);
  assert.match(conexoes, /label htmlFor="moodle-pass"/);
  assert.match(conexoes, /input id="moodle-pass"[^>]*min-h-11/);
});

test("Faculdade: faltas usam progress nativo e risco escrito sem vermelho", () => {
  const texto = ler(arquivos[2]);
  const faltas = texto.slice(texto.indexOf("export function FaltasBar"), texto.indexOf("export const slug"));
  assert.match(faltas, /<progress className="progresso" value=\{c.faltas\} max=\{limit\} aria-label=\{`Faltas: \$\{c.faltas\} de \$\{limit\}`\}/);
  assert.doesNotMatch(faltas, /role="meter"|text-down|bg-down|data-estado="atrasado"/);
  assert.match(faltas, /c.faltas >= limit \* 0\.8/);
  assert.match(faltas, /risk && <p[^>]*>Risco de reprovar por falta/);
  assert.match(texto, /FAIL.includes\(m\)[\s\S]*?Reprovada/);
  assert.match(texto, /FAIL.includes\(c.final\)[\s\S]*?Reprovada/);
});

test("Faculdade: listas agrupadas, selos e hierarquia preservam a ordem dos blocos", () => {
  const texto = ler(arquivos[0]);
  const ordem = [">Próximas entregas e provas</h2>", ">Aulas da semana</h2>", ">Matérias</h2>", "<details"].map((item) => texto.indexOf(item));
  assert.ok(ordem.every((posicao, i) => posicao >= 0 && (i === 0 || posicao > ordem[i - 1])));
  assert.equal(texto.match(/\bbtn-primary\b/g)?.length, 1);
  assert.match(texto, /<Linha as="li" key=\{t.file\}/);
  assert.match(texto, /md:grid-cols-5/);
  assert.match(texto, /<Link key=\{c.file\}[^>]*min-h-11/);
  assert.match(texto, /text-\[1\.0625rem\] font-semibold text-ink/);
  assert.match(texto, /h-px bg-line/);
  assert.match(texto, /Abrir Conexões/);
  for (const arquivo of arquivos.slice(0, 2)) {
    const pagina = ler(arquivo);
    assert.match(pagina, /className="selo">Prova<\/span>/);
    assert.match(pagina, /className="selo">Hoje<\/span>/);
    assert.match(pagina, /card lista-agrupada/);
    assert.doesNotMatch(pagina, /divide-y|truncate|line-clamp/);
  }
});

test("Faculdade: matéria agrupa o resumo e mantém ações de prazo acessíveis", () => {
  const texto = ler(arquivos[1]);
  assert.match(texto, /<Link href="\/faculdade"[^>]*min-h-11[^>]*>‹ Faculdade/);
  const resumo = texto.slice(texto.indexOf('<div className="card lista-agrupada">'), texto.indexOf("<section"));
  assert.equal(resumo.match(/<Linha>/g)?.length, 3);
  assert.doesNotMatch(resumo, /grid-cols/);
  assert.match(texto, /<Linha as="li"/);
  assert.match(texto, /late && "Atrasada · "/);
  assert.match(texto, /<form action=\{acceptMoodle\}[\s\S]*?className="btn-secondary">Moodle mudou:/);
  assert.match(texto, /<form action=\{changeDue\}[\s\S]*?<label htmlFor=/);
  assert.match(texto, /name="prazo" type="date"[^>]*min-h-11/);
  assert.match(texto, /<button className="btn-secondary">Salvar/);
});
