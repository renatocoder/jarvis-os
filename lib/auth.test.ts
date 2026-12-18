// npm test — PIN: hash, cookie assinado (válido/expirado/adulterado), trava após erros e rejeição sem segredo.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mkdtempSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { hashPin, savePin, validPinFormat, makeToken, pinEnabled, pinParcial, resetLock, tryPin, validToken } from "./auth.ts";

test("sem PIN configurado não há autenticação nem token válido com segredo vazio", () => {
  delete process.env.JARVIS_PIN_HASH; delete process.env.JARVIS_SESSION_SECRET;
  assert.equal(pinEnabled(), false);
  const exp = String(Date.now() + 864e5);
  const sig = createHmac("sha256", "").update(exp).digest("hex");
  assert.equal(validToken(`${exp}.${sig}`), false);
  assert.equal(validToken(makeToken()), false);
});

test("hash não guarda o PIN e sempre muda (sal)", () => {
  process.env.JARVIS_PIN_HASH = hashPin("123456");
  process.env.JARVIS_SESSION_SECRET = "segredo-de-teste";
  assert.ok(!hashPin("123456").includes("123456"));
  assert.notEqual(hashPin("123456"), hashPin("123456"));
  assert.equal(pinEnabled(), true);
});

test("token: válido, expirado e adulterado", () => {
  const t = makeToken(1_000);
  assert.equal(validToken(t, 2_000), true);
  assert.equal(validToken(t, 1_000 + 31 * 864e5), false);
  const [exp, sig] = t.split(".");
  assert.equal(validToken(`${Number(exp) + 999999}.${sig}`, 2_000), false);
  assert.equal(validToken(`${exp}.${sig.replace(/.$/, sig.endsWith("0") ? "1" : "0")}`, 2_000), false);
  assert.equal(validToken(undefined), false);
  assert.equal(validToken("lixo"), false);
  process.env.JARVIS_SESSION_SECRET = "outro"; // trocar o PIN (novo segredo) derruba as sessões
  assert.equal(validToken(t, 2_000), false);
  process.env.JARVIS_SESSION_SECRET = "segredo-de-teste";
});

test("PIN certo entra; errado não", () => {
  resetLock();
  assert.deepEqual(tryPin("123456"), { ok: true });
  assert.deepEqual(tryPin("000000"), { ok: false });
});

test("5 erros travam por 15 min, até para o PIN certo; depois libera", () => {
  resetLock();
  const t0 = 10_000_000;
  for (let i = 0; i < 4; i++) assert.deepEqual(tryPin("x", t0), { ok: false });
  assert.deepEqual(tryPin("x", t0), { ok: false, waitMin: 15 });
  assert.deepEqual(tryPin("123456", t0 + 60_000), { ok: false, waitMin: 14 });
  assert.deepEqual(tryPin("123456", t0 + 16 * 60_000), { ok: true });
});

test("savePin grava hash e segredo no arquivo (0600), preserva o resto e já vale no processo", () => {
  const f = path.join(mkdtempSync(path.join(tmpdir(), "pin-")), ".env.local");
  writeFileSync(f, "OUTRA=1\nJARVIS_PIN_HASH=velho\n");
  savePin("654321", f);
  const txt = readFileSync(f, "utf8");
  assert.match(txt, /^OUTRA=1$/m);
  assert.match(txt, /^JARVIS_SESSION_SECRET=[0-9a-f]{64}$/m);
  assert.ok(!txt.includes("velho") && !txt.includes("654321"));
  assert.equal(statSync(f).mode & 0o777, 0o600);
  assert.deepEqual(tryPin("654321"), { ok: true });
});

test("configuração parcial do PIN falha fechada (só hash ou só segredo)", () => {
  const hash = process.env.JARVIS_PIN_HASH, segredo = process.env.JARVIS_SESSION_SECRET;
  try {
    process.env.JARVIS_PIN_HASH = "aa:bb"; delete process.env.JARVIS_SESSION_SECRET;
    assert.equal(pinEnabled(), false);
    assert.equal(pinParcial(), true);
    delete process.env.JARVIS_PIN_HASH; process.env.JARVIS_SESSION_SECRET = "x";
    assert.equal(pinParcial(), true);
    process.env.JARVIS_PIN_HASH = "aa:bb";
    assert.equal(pinParcial(), false);
    delete process.env.JARVIS_PIN_HASH; delete process.env.JARVIS_SESSION_SECRET;
    assert.equal(pinParcial(), false); // primeiro acesso permite criar o PIN em /pin
  } finally {
    if (hash === undefined) delete process.env.JARVIS_PIN_HASH; else process.env.JARVIS_PIN_HASH = hash;
    if (segredo === undefined) delete process.env.JARVIS_SESSION_SECRET; else process.env.JARVIS_SESSION_SECRET = segredo;
  }
});

test("formato do PIN: só números, mínimo 6", () => {
  assert.equal(validPinFormat("123456"), true);
  assert.equal(validPinFormat("12345"), false);
  assert.equal(validPinFormat("12345a"), false);
});
