import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { contarTexto } from "./rebranding.ts";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ARQUIVOS = ["app/trabalho/page.tsx", "components/Trabalho.tsx"];
const ler = (f: string) => readFileSync(path.join(REPO, f), "utf8");
const n = (re: RegExp, s: string) => (s.match(re) ?? []).length;

test("sem bg-ink, hex, texto pequeno nem rounded com border", () => {
  for (const f of ARQUIVOS) {
    const s = ler(f);
    assert.equal(n(/\bbg-ink\b/g, s), 0, f);
    const c = contarTexto(f, s);
    assert.equal(c.hex, 0, f);
    assert.equal(c.textoPequeno, 0, f);
    assert.equal(c.roundedBorder, 0, f);
  }
});

test("font-mono só no pre do SQL", () => {
  assert.equal(n(/font-mono/g, ler(ARQUIVOS[0])), 0);
  const t = ler(ARQUIVOS[1]);
  assert.equal(n(/font-mono/g, t), 1);
  assert.match(t, /<pre[^>]*font-mono[^>]*>\{x\.sql\}<\/pre>/);
});

test("no máximo um btn-primary e estrutura do rebranding", () => {
  assert.ok(ARQUIVOS.reduce((a, f) => a + n(/btn-primary/g, ler(f)), 0) <= 1);
  const p = ler(ARQUIVOS[0]);
  assert.match(p, /container-leitura/);
  assert.match(p, /import \{[^}]*\bLinha\b[^}]*\bMarcador\b[^}]*\} from "@\/components\/ui"/);
  assert.doesNotMatch(p, /className="card"/);
});
