import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import webpush from "web-push";

process.env.JARVIS_DB = ":memory:";
const { enviarPush, validarSub, salvarSub, removerSub } = await import("./push.ts");
const { avisar } = await import("./avisos.ts");

const sub = { endpoint: "https://push.example/sub", keys: { p256dh: "abc_DEF-123", auth: "auth_DEF-123" } };
function banco() { const db = new DatabaseSync(":memory:"); db.exec("CREATE TABLE push_subs(endpoint TEXT PRIMARY KEY,p256dh TEXT,auth TEXT); CREATE TABLE avisos(id INTEGER PRIMARY KEY, em TEXT,tipo TEXT,titulo TEXT,texto TEXT,url TEXT,chave TEXT,lido INTEGER DEFAULT 0,enviado INTEGER DEFAULT 0)"); return db; }

test("validarSub valida HTTPS, tamanho e chaves base64url", () => {
  assert.ok(validarSub(sub));
  for (const bad of [{ ...sub, endpoint: "http://x" }, { ...sub, endpoint: "https://x/" + "a".repeat(2048) }, { ...sub, keys: { p256dh: "a+", auth: "b" } }, { ...sub, keys: { p256dh: "a", auth: "" } }, { ...sub, keys: { p256dh: "a".repeat(257), auth: "b" } }]) assert.equal(validarSub(bad), null);
});

test("enviarPush trata sucesso, remove 404/410 e mantém falhas transitórias", async () => {
  const vapid = webpush.generateVAPIDKeys(); process.env.VAPID_PUBLIC_KEY = vapid.publicKey; process.env.VAPID_PRIVATE_KEY = vapid.privateKey; process.env.VAPID_SUBJECT = "mailto:test@example.com";
  for (const [status, expected, remains] of [[201, true, 1], [404, false, 0], [410, false, 0], [500, false, 1]] as const) {
    const db = banco(); salvarSub(sub, db);
    assert.equal(await enviarPush({ titulo: "Título", texto: "texto", url: "/avisos" }, db, async () => ({ statusCode: status } as never)), expected);
    assert.equal(Number(db.prepare("SELECT count(*) n FROM push_subs").get()!.n), remains); db.close();
  }
});

test("sem subs não envia e removerSub apaga", async () => { const db = banco(); let called = false; assert.equal(await enviarPush({ titulo: "x" }, db, async () => { called = true; return { statusCode: 201 } as never; }), false); assert.equal(called, false); salvarSub(sub, db); salvarSub(sub, db); removerSub(sub.endpoint, db); assert.equal(Number(db.prepare("SELECT count(*) n FROM push_subs").get()!.n), 0); db.close(); });

test("avisar protege push síncrono e assíncrono e notificar=false não chama", async () => {
  const db = banco(); const opts = { desktop: () => {}, push: () => { throw Error("falhou"); } };
  assert.equal(avisar({ tipo: "x", titulo: "x" }, opts, db), true); await new Promise((r) => setImmediate(r));
  assert.equal(avisar({ tipo: "x", titulo: "x" }, { notificar: false, push: () => { throw Error(); } }, db), true);
  let called = false; assert.equal(avisar({ tipo: "x", titulo: "x" }, { desktop: () => {}, push: async () => { called = true; throw Error(); } }, db), true); await new Promise((r) => setImmediate(r)); assert.equal(called, true); db.close();
});

test("avisar marca enviado somente quando algum push foi aceito", async () => {
  const db = banco();
  avisar({ tipo: "x", titulo: "sucesso" }, { desktop: () => {}, push: async () => true }, db);
  await new Promise((r) => setImmediate(r));
  assert.equal(Number(db.prepare("SELECT enviado FROM avisos WHERE titulo='sucesso'").get()!.enviado), 1);
  avisar({ tipo: "x", titulo: "falha" }, { desktop: () => {}, push: async () => false }, db);
  await new Promise((r) => setImmediate(r));
  assert.equal(Number(db.prepare("SELECT enviado FROM avisos WHERE titulo='falha'").get()!.enviado), 0);
  avisar({ tipo: "x", titulo: "erro síncrono" }, { desktop: () => {}, push: () => { throw Error("falhou"); } }, db);
  await new Promise((r) => setImmediate(r));
  assert.equal(Number(db.prepare("SELECT enviado FROM avisos WHERE titulo='erro síncrono'").get()!.enviado), 0);
  db.close();
});
