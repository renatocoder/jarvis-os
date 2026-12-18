import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const app = new URL("../app/", import.meta.url);

function pages(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return pages(file);
    return entry.name === "page.tsx" ? [file] : [];
  });
}

test("títulos de página usam Title, sem h1 escrito à mão", () => {
  const loose = pages(app.pathname).filter((file) => /<h1(?:\s|>)/.test(readFileSync(file, "utf8")));
  assert.deepEqual(loose, [], `h1 fora de components/ui.tsx: ${loose.map((file) => path.relative(app.pathname, file)).join(", ")}`);
});
