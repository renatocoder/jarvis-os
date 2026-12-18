// npm test — MIME e corpo de email (puro), sem rede.
import { test } from "node:test";
import assert from "node:assert/strict";
process.env.JARVIS_DB = ":memory:";
const { address, bodyText, buildRaw, htmlToText, mime, opChange, query, replySubject, richText } = await import("./gmail.ts");
const { linkify } = await import("./linkify.ts");

const b64 = (s: string) => Buffer.from(s).toString("base64url");

test("multipart/alternative: prefere o text/plain", () => {
  const payload = { mimeType: "multipart/alternative", parts: [
    { mimeType: "text/plain", body: { data: b64("Olá, tudo bem?") } },
    { mimeType: "text/html", body: { data: b64("<p>Olá <b>html</b></p>") } },
  ] };
  assert.equal(bodyText(payload), "Olá, tudo bem?");
});

test("só HTML: vira texto, sem script, estilo nem tags; anexo fica de fora", () => {
  const html = "<style>p{color:red}</style><script>alert(1)</script><p>Oi&nbsp;Usuário &amp; amigos</p><p>Linha 2<br>Linha 3 &#39;x&#39;</p>";
  const payload = { mimeType: "multipart/mixed", parts: [
    { mimeType: "text/html", body: { data: b64(html) } },
    { mimeType: "text/plain", filename: "nota.txt", body: { data: b64("anexo") } },
  ] };
  const t = bodyText(payload);
  assert.equal(t, "Oi Usuário & amigos\nLinha 2\nLinha 3 'x'");
  assert.ok(!/alert|color|<|anexo/.test(t));
  assert.equal(htmlToText("&#x1F600; &foo; &#0;"), "😀 &foo; &#0;");
});

test("resposta: cabeçalhos de thread, assunto acentuado em UTF-8 e corpo em base64", () => {
  const m = mime({ to: "ana@x.com", subject: "Re: Reunião", body: "Combinado!\nAbraço",
    reply: { threadId: "t1", messageId: "<abc@mail.gmail.com>", references: "<old@mail.gmail.com>" } });
  const [head, body] = m.split("\r\n\r\n");
  assert.match(head, /^To: ana@x\.com$/m);
  assert.match(head, new RegExp(`^Subject: =\\?UTF-8\\?B\\?${Buffer.from("Re: Reunião").toString("base64")}\\?=$`, "m"));
  assert.match(head, /^In-Reply-To: <abc@mail\.gmail\.com>$/m);
  assert.match(head, /^References: <old@mail\.gmail\.com> <abc@mail\.gmail\.com>$/m);
  assert.equal(Buffer.from(body.replace(/\r\n/g, ""), "base64").toString(), "Combinado!\r\nAbraço");
  assert.ok(Buffer.from(buildRaw({ to: "a@b.co", subject: "oi", body: "x" }), "base64url").toString().includes("Subject: oi"));
});

test("email novo não leva cabeçalhos de resposta; assunto ASCII fica puro", () => {
  const m = mime({ to: "a@b.co, c@d.co", subject: "Oi", body: "x" });
  assert.ok(!/In-Reply-To|References/.test(m));
  assert.match(m, /^Subject: Oi$/m);
  assert.match(m, /^To: a@b\.co, c@d\.co$/m);
});

test("recusa quebra de linha (injeção de cabeçalho), destino inválido e corpo vazio", () => {
  assert.throws(() => mime({ to: "a@b.co", subject: "Oi\r\nBcc: x@y.co", body: "x" }), /cabeçalho/);
  assert.throws(() => mime({ to: "a@b.co\nBcc: x@y.co", subject: "Oi", body: "x" }), /endereço/);
  assert.throws(() => mime({ to: "sem-arroba", subject: "Oi", body: "x" }), /endereço/);
  assert.throws(() => mime({ to: "a@b.co", subject: "Oi", body: "  " }), /escreva/);
  assert.throws(() => mime({ to: "a@b.co", subject: "Oi", body: "x", reply: { threadId: "t", messageId: "<a>\r\nBcc: z", references: "" } }), /cabeçalho/);
});

test("endereço do remetente e prefixo Re:", () => {
  assert.equal(address('"Ana Souza" <ana@x.com>'), "ana@x.com");
  assert.equal(address("ana@x.com"), "ana@x.com");
  assert.equal(replySubject("Reunião"), "Re: Reunião");
  assert.equal(replySubject("RE: Reunião"), "RE: Reunião");
});

test("richText: separa parágrafos, citação (> e Em … escreveu) e assinatura", () => {
  assert.deepEqual(richText("Oi!\n\nTudo certo?\n\nEm seg., 12 de out. de 2026 às 10:00, Ana <a@x.com>\nescreveu:\n> Bom dia\n> tudo bem"),
    [{ kind: "p", text: "Oi!" }, { kind: "p", text: "Tudo certo?" }, { kind: "quote", text: "Em seg., 12 de out. de 2026 às 10:00, Ana <a@x.com>\nescreveu:\n> Bom dia\n> tudo bem" }]);
  assert.deepEqual(richText("Resposta\n\nOn Mon, Oct 12, Ana wrote:\n> hi"), [{ kind: "p", text: "Resposta" }, { kind: "quote", text: "On Mon, Oct 12, Ana wrote:\n> hi" }]);
  assert.deepEqual(richText("> citado\n>\n> mais\nminha resposta\n-- \nUsuário\n(11) 90000-0000"),
    [{ kind: "quote", text: "citado\n\nmais" }, { kind: "p", text: "minha resposta" }, { kind: "sig", text: "Usuário\n(11) 90000-0000" }]);
  assert.deepEqual(richText(""), []);
});

test("linkify: só http/https viram link, sem pontuação final; javascript: fica texto", () => {
  assert.deepEqual(linkify("veja https://x.com/a?b=1, ou (http://y.org)."), [
    { text: "veja " }, { text: "https://x.com/a?b=1", href: "https://x.com/a?b=1" }, { text: ", ou (" }, { text: "http://y.org", href: "http://y.org" }, { text: ")." }]);
  assert.deepEqual(linkify("javascript:alert(1) e data:text/html,x"), [{ text: "javascript:alert(1) e data:text/html,x" }]);
  assert.ok(linkify("<a href=\"https://x.com\">x</a>").every((p) => !p.href || p.href === "https://x.com"));
});

test("ações do Gmail: lista fechada e busca saneada", () => {
  assert.deepEqual(opChange("archive"), { remove: ["INBOX"] });
  assert.deepEqual(opChange("trash"), { trash: true });
  assert.equal(opChange("read").remove?.[0], "UNREAD");
  assert.equal(query("principal"), "in:inbox category:primary");
  assert.equal(query("invalida"), "in:inbox category:primary");
  assert.equal(query("enviados"), "in:sent");
  assert.equal(query("principal", " fatura\nXP "), "-in:trash -in:spam fatura XP");
  assert.equal(query("principal", "x".repeat(300)).length, "-in:trash -in:spam ".length + 100);
});
