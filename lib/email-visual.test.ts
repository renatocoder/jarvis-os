import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { contarTexto } from "./rebranding.ts";

const arquivos = ["app/email/page.tsx", "components/Email.tsx", "components/MailRow.tsx", "components/MailBody.tsx"];
const ler = (arquivo: string) => readFileSync(new URL(`../${arquivo}`, import.meta.url), "utf8");

for (const arquivo of arquivos) {
  test(`${arquivo}: tokens e linhas do Email`, () => {
    const texto = ler(arquivo);
    assert.doesNotMatch(texto, /bg-ink|font-mono|#[0-9a-f]{3,8}\b/i);
    const contagem = contarTexto(arquivo, texto);
    assert.equal(contagem.textoPequeno, 0);
    assert.equal(contagem.roundedBorder, 0);
    assert.doesNotMatch(texto, /after:-inset/);
  });
}

test("Email: busca recolhível, leitura e um primário na rota", () => {
  const pagina = ler(arquivos[0]);
  const ferramentas = ler(arquivos[1]);
  assert.match(pagina, /container-leitura/);
  assert.match(pagina, /<details open=\{!!q\}/);
  assert.match(pagina, /<summary[^>]*\bhit\b[^>]*>Buscar<\/summary>/);
  assert.ok((pagina.match(/\bbtn-primary\b/g)?.length ?? 0) <= 1);
  assert.equal(((pagina + ferramentas).match(/\bbtn-primary\b/g) ?? []).length, 1);
});

test("Email: ações com alvos reais sem sobreposição", () => {
  for (const arquivo of [arquivos[1], arquivos[2]]) {
    const ib = ler(arquivo).match(/const ib = "([^"]+)"/)?.[1] ?? "";
    assert.match(ib, /min-w-\[var\(--hit\)\]/);
    assert.match(ib, /min-h-\[var\(--hit\)\]/);
    assert.match(ib, /shrink-0/);
    assert.doesNotMatch(ib, /after:|(?:^|\s)-(?:m|gap)/);
  }
});

test("Email: Enter preserva controles e barra abre a busca antes de focar", () => {
  const texto = ler(arquivos[1]);
  assert.match(texto, /if \(k === "Enter" && el.closest\("summary, button, a, input, textarea, select, \[contenteditable\]"\)\) return/);
  const busca = texto.slice(texto.indexOf('else if (k === "/")'), texto.indexOf('else if (k === "c")'));
  assert.match(busca, /search\?\.closest\("details"\)/);
  assert.ok(busca.indexOf("details.open = true") < busca.indexOf("search?.focus()"));
});
