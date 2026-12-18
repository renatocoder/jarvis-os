import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const root = path.resolve("app");
const css = readFileSync(path.join(root, "globals.css"), "utf8");

function pages(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) return pages(file);
    return entry.name === "page.tsx" ? [file] : [];
  });
}

test("botão primário usa accent/on-accent e páginas não usam tinta em CTA estática", () => {
  const primary = css.match(/\.btn-primary\s*\{([^}]*)\}/)?.[1] ?? "";
  assert.match(primary, /bg-accent/);
  assert.match(primary, /text-on-accent/);

  const violations: string[] = [];
  for (const file of pages(root)) {
    const source = readFileSync(file, "utf8");
    // O marcador do JSX pode conter `=>`; não use `>` como fim de tag.
    // Capturamos className diretamente e só aceitamos classes estáticas.
    for (const tag of source.matchAll(/<(?:button|Link)\b[\s\S]*?\bclassName="([^"]*)"/g)) {
      const className = tag[1];
      if (/[?:$]/.test(className)) continue;
      if (!className || /\bsize-/.test(className) || /\brounded-full\b/.test(className)) continue;
      if (/\bbg-ink\b/.test(className) && /\btext-bg\b/.test(className) && /\bpx-/.test(className) && /\bfont-medium\b/.test(className)) {
        violations.push(`${path.relative(process.cwd(), file)}: ${tag[0]}`);
      }
    }
  }
  assert.deepEqual(violations, [], `CTAs ainda em tinta:\n${violations.join("\n")}`);
});
