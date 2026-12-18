import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const keys = ["HOME", "MIIO_TOKEN", "TUYA_LOCAL_KEY", "FAKE_MODO", "FAKE_JSON", "FAKE_MARCA"] as const;
const original = Object.fromEntries(keys.map(key => [key, process.env[key]]));
let home: string;
let vazio: string;
let tomada: typeof import("./tomada.ts").tomada;
let luz: typeof import("./luz.ts").luz;
const estadoLuz = { on: true, mode: "white", bright: 50, temp: 30, h: 0, s: 100, v: 100 };

before(async () => {
  home = await mkdtemp(join(tmpdir(), "jarvis-dispositivos-"));
  vazio = await mkdtemp(join(tmpdir(), "jarvis-sem-uvx-"));
  process.env.HOME = home;
  process.env.MIIO_TOKEN = "falso";
  process.env.TUYA_LOCAL_KEY = "falsa";
  process.env.FAKE_MARCA = join(home, "executou");
  await mkdir(join(home, ".local/bin"), { recursive: true });
  await writeFile(join(home, ".local/bin/uvx"), `#!/bin/sh
touch "$FAKE_MARCA"
if [ "$FAKE_MODO" = lento ]; then
  sleep 1
  exit 0
fi
echo log
printf '%s\\n' "$FAKE_JSON"
if [ "$FAKE_MODO" = falha ]; then exit 1; fi
`, { mode: 0o755 });
  ({ tomada } = await import("./tomada.ts"));
  ({ luz } = await import("./luz.ts"));
});

after(async () => {
  for (const key of keys) {
    if (original[key] === undefined) delete process.env[key];
    else process.env[key] = original[key];
  }
  await Promise.all([home, vazio].filter(Boolean).map(path => rm(path, { recursive: true, force: true })));
});

test("dispositivos lentos devolvem null sem bloquear o event loop", async () => {
  process.env.FAKE_MODO = "lento";
  for (const chamar of [() => tomada("status"), () => luz("status")]) {
    let ticks = 0;
    const timer = setInterval(() => ticks++, 10);
    try {
      const resposta = chamar();
      assert.ok(resposta instanceof Promise);
      assert.equal(await resposta, null);
      assert.ok(ticks >= 5, `event loop avançou apenas ${ticks} vezes`);
    } finally { clearInterval(timer); }
  }
});

test("executável inexistente resolve null", async () => {
  process.env.HOME = vazio;
  try {
    const t = await import(new URL("./tomada.ts?x=2", import.meta.url).href);
    const l = await import(new URL("./luz.ts?x=2", import.meta.url).href);
    assert.equal(await t.tomada("status"), null);
    assert.equal(await l.luz("status"), null);
  } finally { process.env.HOME = home; }
});

for (const modo of ["ok", "falha"]) {
  test(`última linha JSON é preservada com saída ${modo}`, async () => {
    process.env.FAKE_MODO = modo;
    process.env.FAKE_JSON = JSON.stringify({ on: true });
    assert.deepEqual(await tomada("toggle"), { on: true });
    process.env.FAKE_JSON = JSON.stringify(estadoLuz);
    assert.deepEqual(await luz("status"), estadoLuz);
  });
}

test("sem credenciais devolve null sem executar uvx", async () => {
  await rm(process.env.FAKE_MARCA!, { force: true });
  delete process.env.MIIO_TOKEN;
  delete process.env.TUYA_LOCAL_KEY;
  try {
    assert.equal(await tomada("status"), null);
    assert.equal(await luz("status"), null);
    assert.equal(existsSync(process.env.FAKE_MARCA!), false);
  } finally {
    process.env.MIIO_TOKEN = "falso";
    process.env.TUYA_LOCAL_KEY = "falsa";
  }
});
