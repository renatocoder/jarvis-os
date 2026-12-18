import { readFileSync, readdirSync } from "node:fs";
import assert from "node:assert/strict";
import { test } from "node:test";

const root = new URL("../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), "utf8");
function files(dir: string): string[] {
  return readdirSync(new URL(dir, root), { withFileTypes: true }).flatMap((entry) => {
    const path = `${dir}/${entry.name}`;
    return entry.isDirectory() ? files(path) : /\.tsx?$/.test(path) ? [path] : [];
  });
}

for (const path of [...files("app/financeiro"), "components/Client.tsx", "components/Charts.tsx"]) {
  test(`Dinheiro: contrato visual em ${path}`, () => {
    const source = read(path);
    assert.doesNotMatch(source, /\bbg-ink\b|#[0-9a-fA-F]{3,8}\b|font-mono/);
    for (const match of source.matchAll(/text-\[(\d+(?:\.\d+)?)px\]/g)) {
      assert.ok(Number(match[1]) >= 11, match[0]);
    }
    if (/(?:page|layout)\.tsx$/.test(path)) {
      assert.ok((source.match(/\bbtn-primary\b/g) ?? []).length <= 1);
    }
    for (const match of source.matchAll(/className=(?:"([^"]*)"|\{`([\s\S]*?)`\})/g)) {
      const classes = match[1] ?? match[2];
      if (/rounded-/.test(classes) && /\bborder(?:-[trblxy])?\b/.test(classes)) {
        assert.match(classes, /\bcard-hero\b/);
      }
    }
  });
}

test("Dinheiro: limite neutro", () => {
  const meter = read("app/financeiro/cartoes/page.tsx").split('role="meter"')[1]?.split(/<\/div>\s*<div/)[0];
  assert.ok(meter);
  assert.doesNotMatch(meter, /down|red|danger/);
  assert.match(meter, /bg-fg/);
});

test("Dinheiro: abas de texto e faixa contida", () => {
  const source = read("components/Client.tsx");
  const tabs = source.split("export function FinanceTabs")[1];
  assert.doesNotMatch(tabs, /\bchip\b|bg-accent|-mx-1/);
  assert.match(tabs, /--hit|\bhit\b|min-h-11/);
  assert.ok(tabs.includes("aria-[current=page]:border-b"));
  const row = source.split("export function ScrollRow")[1].split("export function ScrollToNow")[0];
  for (const token of ["overflow-x-auto", "snap-x", "min-w-0", "max-w-full", "overscroll-x-contain", "scroll-px-1", "px-1", "shrink-0", "snap-start"]) {
    assert.ok(row.includes(token), token);
  }
});
