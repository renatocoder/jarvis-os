import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { appIcon } from "./appIcon.ts";

const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const arquivo = (n: number) => readFileSync(path.join(process.cwd(), `docs/design-desktop/icone/jarvis-${n}.png`));

for (const n of [64, 512]) {
  test(`appIcon(${n}) devolve o PNG novo byte a byte`, async () => {
    const r = appIcon(n);
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("content-type"), "image/png");
    assert.equal(sha(new Uint8Array(await r.arrayBuffer())), sha(arquivo(n)));
  });
}

for (const n of [180, 192]) {
  test(`appIcon(${n}) devolve PNG ${n}x${n}`, async () => {
    const b = Buffer.from(await appIcon(n).arrayBuffer());
    assert.deepEqual([...b.subarray(0, 4)], [0x89, 0x50, 0x4e, 0x47]);
    assert.equal(b.readUInt32BE(16), n);
    assert.equal(b.readUInt32BE(20), n);
  });
}

test("appIcon não tem mais o J antigo", () => {
  const codigo = readFileSync(path.join(process.cwd(), "lib/appIcon.ts"), "utf8");
  assert.ok(!codigo.includes("M27 19h48"));
  assert.ok(!codigo.includes("#F5EFE3"));
});
