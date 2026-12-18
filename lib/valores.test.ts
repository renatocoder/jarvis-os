import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const ler = (arquivo: string) => readFileSync(new URL(`../${arquivo}`, import.meta.url), "utf8");

test("valores monetários e gráficos recebem a classe de privacidade", () => {
  for (const arquivo of ["app/financeiro/page.tsx", "components/Charts.tsx"]) {
    assert.match(ler(arquivo), /className="[^"]*\bvalor\b/);
  }
});

test("CSS oculta valores e permite revelar individualmente", () => {
  const css = ler("app/globals.css");
  assert.ok(css.includes("data-valores=ocultos] .valor"));
  assert.match(css, /blur\(/);
  assert.match(css, /\.valor\.revelado\s*\{\s*filter: none/);
  assert.match(css, /prefers-reduced-motion: reduce\)\s*\{\s*\.valor\s*\{\s*transition: none/);
  assert.doesNotMatch(css, /\.amt\b/);
});

test("navegação usa o toggle e layout inicializa a preferência antes da pintura", () => {
  const nav = ler("components/Nav.tsx");
  assert.match(nav, /import ValoresToggle/);
  assert.match(nav, /<ValoresToggle/);
  const layout = ler("app/layout.tsx");
  assert.match(layout, /jarvis_valores/);
  assert.match(layout, /try/);
});

test("toggle tem rótulos e delegação para revelar um valor", () => {
  const toggle = ler("components/ValoresToggle.tsx");
  assert.ok(toggle.includes("Mostrar valores"));
  assert.ok(toggle.includes("Ocultar valores"));
  assert.ok(toggle.includes("closest("));
});
