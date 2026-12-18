import test from "node:test";
import assert from "node:assert/strict";
import { lerBytesLimitados, lerJsonObjeto, lerCorpoLimitado, validateChat, MAX_MESSAGES, MAX_CONTENT_CHARS, MAX_IMAGES, MAX_IMAGE_CHARS } from "./chat-limits.ts";

function fluxo(partes: Uint8Array[]) {
  const s = { puxados: 0, cancelados: 0 };
  const stream = new ReadableStream<Uint8Array>({
    pull(c) {
      if (s.puxados >= partes.length) return c.close();
      c.enqueue(partes[s.puxados++]);
    },
    cancel() { s.cancelados++; },
  }, { highWaterMark: 0 });
  return { stream, s };
}
const enc = (t: string) => new TextEncoder().encode(t);

test("corpo abaixo do limite volta íntegro", async () => {
  const r = await lerCorpoLimitado(fluxo([enc("ab"), enc("cd")]).stream, 10);
  assert.deepEqual(r, { ok: true, texto: "abcd" });
});

test("corpo exatamente no limite passa", async () => {
  const r = await lerCorpoLimitado(fluxo([enc("ab"), enc("cd")]).stream, 4);
  assert.deepEqual(r, { ok: true, texto: "abcd" });
});

test("estouro cancela o leitor e não puxa o resto", async () => {
  const { stream, s } = fluxo([enc("aaaa"), enc("bbbb"), enc("cccc")]);
  const r = await lerCorpoLimitado(stream, 6);
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.status, 413);
  assert.equal(s.cancelados, 1);
  assert.equal(s.puxados, 2);
});

test("UTF-8 quebrado entre pedaços fica íntegro", async () => {
  const b = enc("ção");
  const r = await lerCorpoLimitado(fluxo([b.slice(0, 2), b.slice(2)]).stream, 100);
  assert.deepEqual(r, { ok: true, texto: "ção" });
});

test("stream vazio dá texto vazio", async () => {
  assert.deepEqual(await lerCorpoLimitado(fluxo([]).stream, 10), { ok: true, texto: "" });
});

const msg = (extra = {}) => ({ role: "user", content: "oi", ...extra });

test("validateChat aceita corpo válido", () => {
  assert.equal(validateChat({ messages: [msg({ images: ["abc"] }), { role: "assistant", content: "" }] }).ok, true);
});

test("validateChat: forma errada é 400", () => {
  for (const j of [{}, null, { messages: "x" }, { messages: [{ role: "system", content: "x" }] }, { messages: [{ role: "user", content: 1 }] }]) {
    const r = validateChat(j);
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.status, 400);
  }
});

test("validateChat: mensagens demais é 400", () => {
  const r = validateChat({ messages: Array.from({ length: MAX_MESSAGES + 1 }, () => msg()) });
  assert.ok(!r.ok && r.status === 400);
});

test("validateChat: content longo é 413", () => {
  const r = validateChat({ messages: [msg({ content: "a".repeat(MAX_CONTENT_CHARS + 1) })] });
  assert.ok(!r.ok && r.status === 413);
});

const MAX = MAX_CONTENT_CHARS;
const as = (content: string, extra = {}) => ({ role: "assistant", content, ...extra });

test("validateChat: assistente longo no histórico é truncado, não rejeitado", () => {
  const longa = "a".repeat(MAX + 500);
  const entrada = { messages: [msg(), as(longa), msg({ content: "e aí" })] };
  const r = validateChat(entrada);
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(r.messages[1].content.length, MAX);
  assert.ok(longa.startsWith(r.messages[1].content));
  assert.equal(r.messages[0].content, "oi");
  assert.equal(r.messages[2].content, "e aí");
  // entrada não mutada
  assert.equal(entrada.messages[1].content.length, MAX + 500);
});

test("validateChat: usuário antigo longo é truncado", () => {
  const r = validateChat({ messages: [msg({ content: "u".repeat(MAX + 1) }), as("ok"), msg({ content: "curta" })] });
  assert.ok(r.ok);
  if (r.ok) assert.equal(r.messages[0].content.length, MAX);
});

test("validateChat: última do usuário longa é 413", () => {
  const r = validateChat({ messages: [as("ok"), msg({ content: "a".repeat(MAX + 1) })] });
  assert.ok(!r.ok && r.status === 413);
});

test("validateChat: último item assistant, usuário anterior longo é 413", () => {
  const r = validateChat({ messages: [msg({ content: "a".repeat(MAX + 1) }), as("x")] });
  assert.ok(!r.ok && r.status === 413);
});

test("validateChat: exatamente no limite", () => {
  const ok = validateChat({ messages: [msg({ content: "a".repeat(MAX) })] });
  assert.ok(ok.ok);
  const hist = validateChat({ messages: [as("b".repeat(MAX)), msg()] });
  assert.ok(hist.ok);
  if (hist.ok) assert.equal(hist.messages[0].content.length, MAX);
});

test("validateChat: histórico longo e inválido não é mascarado", () => {
  const a = validateChat({ messages: [as("a".repeat(MAX + 1), { images: [1] }), msg()] });
  assert.ok(!a.ok && a.status === 400);
  const b = validateChat({ messages: [as("a".repeat(MAX + 1), { images: ["a".repeat(MAX_IMAGE_CHARS + 1)] }), msg()] });
  assert.ok(!b.ok && b.status === 413);
});

const post = (corpo: BodyInit | null, headers: Record<string, string> = {}) => new Request("http://x/", { method: "POST", body: corpo, headers });

test("lerBytesLimitados: corpo acima do limite é 413 e no limite passa", async () => {
  const { stream, s } = fluxo([new Uint8Array(6), new Uint8Array(6), new Uint8Array(6)]);
  const r = await lerBytesLimitados(stream, 10);
  assert.ok(!r.ok && r.status === 413);
  assert.equal(s.cancelados, 1);
  const ok = await lerBytesLimitados(fluxo([new Uint8Array(5), new Uint8Array(5)]).stream, 10);
  assert.ok(ok.ok && ok.bytes.byteLength === 10);
});

test("lerJsonObjeto: Content-Length acima do limite é 413 sem ler o corpo", async () => {
  const r = await lerJsonObjeto(post("{}", { "content-length": "999999" }), 100);
  assert.ok(!r.ok && r.status === 413);
});

test("lerJsonObjeto: corpo em fluxo acima do limite é 413", async () => {
  const r = await lerJsonObjeto(post(JSON.stringify({ a: "x".repeat(200) })), 100);
  assert.ok(!r.ok && r.status === 413);
});

test("lerJsonObjeto: JSON inválido, null, lista e texto são 400; objeto passa", async () => {
  for (const corpo of ["{quebrado", "null", "[]", "42", '"texto"', ""]) {
    const r = await lerJsonObjeto(post(corpo || null));
    assert.ok(!r.ok && r.status === 400, `corpo ${JSON.stringify(corpo)}`);
  }
  const ok = await lerJsonObjeto(post('{"acao":"pausar"}'));
  assert.ok(ok.ok && ok.json.acao === "pausar");
});

test("validateChat: imagens demais é 400,imagem longa é 413, tipo errado é 400", () => {
  const demais = validateChat({ messages: [msg({ images: Array(MAX_IMAGES + 1).fill("a") })] });
  assert.ok(!demais.ok && demais.status === 400);
  const longa = validateChat({ messages: [msg({ images: ["a".repeat(MAX_IMAGE_CHARS + 1)] })] });
  assert.ok(!longa.ok && longa.status === 413);
  for (const images of ["x", [1], [null]]) {
    const r = validateChat({ messages: [msg({ images })] });
    assert.ok(!r.ok && r.status === 400);
  }
});
