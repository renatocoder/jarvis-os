import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { NextRequest } from "next/server.js";
import { COOKIE, MSG_PIN_PARCIAL, makeToken, resetLock, validToken } from "./auth.ts";

// Executa o proxy e a rota reais; adapta apenas a resolução de imports para node --test.
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "next/server") return nextResolve("next/server.js", context);
    if (specifier === "./lib/auth" || specifier === "@/lib/auth") {
      return nextResolve(new URL("./auth.ts", import.meta.url).href, context);
    }
    return nextResolve(specifier, context);
  },
});
const hostsAnterior = process.env.JARVIS_HOSTS;
process.env.JARVIS_HOSTS = "jarvis-teste.ts.net";
const { proxy, config } = await import("../proxy.ts");
const { GET, POST } = await import("../app/pin/route.ts");
hooks.deregister();
if (hostsAnterior === undefined) delete process.env.JARVIS_HOSTS;
else process.env.JARVIS_HOSTS = hostsAnterior;

const ambienteAnterior = {
  JARVIS_PIN_HASH: process.env.JARVIS_PIN_HASH,
  JARVIS_SESSION_SECRET: process.env.JARVIS_SESSION_SECRET,
  JARVIS_ENV_FILE: process.env.JARVIS_ENV_FILE,
};
beforeEach(() => {
  delete process.env.JARVIS_PIN_HASH;
  delete process.env.JARVIS_SESSION_SECRET;
  resetLock();
});
afterEach(() => {
  for (const [chave, valor] of Object.entries(ambienteAnterior)) {
    if (valor === undefined) delete process.env[chave];
    else process.env[chave] = valor;
  }
  resetLock();
});

const BASE = "http://127.0.0.1:3000";
function requisicao(caminho: string, init: ConstructorParameters<typeof NextRequest>[1] = {}) {
  const headers = new Headers(init.headers);
  if (!headers.has("host")) headers.set("host", "127.0.0.1:3000");
  return new NextRequest(`${BASE}${caminho}`, { ...init, headers });
}

function configurarPin() {
  process.env.JARVIS_PIN_HASH = "hash-configurado";
  process.env.JARVIS_SESSION_SECRET = "segredo-de-teste";
}

// Mesmo cálculo independente usado por voz/logica.py e desktop/servidor.py.
function cookieLocal(segredo: string, agora = Date.now()) {
  const exp = String(agora + 30 * 864e5);
  return `${exp}.${createHmac("sha256", segredo).update(exp).digest("hex")}`;
}

test("sem PIN, páginas locais e pelo Tailscale redirecionam para /pin com o destino", () => {
  for (const host of ["127.0.0.1:3000", "jarvis-teste.ts.net"]) {
    for (const caminho of ["/", "/estudos?aba=livros"]) {
      const res = proxy(requisicao(caminho, { headers: { host, "x-forwarded-proto": "https" } }));
      assert.equal(res?.status, 307);
      const destino = new URL(res!.headers.get("location")!);
      assert.equal(destino.origin, `https://${host}`);
      assert.equal(destino.pathname, "/pin");
      assert.equal(destino.searchParams.get("next"), caminho);
    }
  }
});

test("APIs privadas exigem cookie mesmo quando ainda não há PIN", async () => {
  for (const configurado of [false, true]) {
    if (configurado) configurarPin();
    for (const method of ["GET", "POST"]) {
      const res = proxy(requisicao("/api/chat", { method, headers: { origin: BASE } }));
      assert.equal(res?.status, 401);
      assert.deepEqual(await res!.json(), { error: "precisa do PIN" });
    }
  }
});

test("demo Ultron e logo passam pelo matcher e exigem PIN", () => {
  configurarPin();
  for (const caminho of ["/api/ultron/demo/barba", "/api/ultron/demo/barba?arquivo=logo.svg"]) {
    assert.ok(config.matcher.some((matcher) => new RegExp(matcher).test(new URL(caminho, BASE).pathname)));
    assert.equal(proxy(requisicao(caminho))?.status, 401);
    assert.equal(proxy(requisicao(caminho, { headers: { cookie: `${COOKIE}=${makeToken()}` } })), undefined);
  }
  assert.equal(proxy(requisicao("/ia/janela/t1102180709-0fb4cf22"))?.status, 307);
});

test("sem PIN, cookie forjado com segredo vazio não libera páginas nem APIs", () => {
  const cookie = `${COOKIE}=${cookieLocal("")}`;
  assert.equal(proxy(requisicao("/", { headers: { cookie } }))?.status, 307);
  assert.equal(proxy(requisicao("/api/chat", { headers: { cookie } }))?.status, 401);
});

test("tela do PIN, instalação e webhook com autenticação própria continuam acessíveis", () => {
  for (const configurado of [false, true]) {
    if (configurado) configurarPin();
    for (const caminho of ["/pin", "/sw.js", "/manifest.webmanifest", "/icon", "/apple-icon", "/icons/192.png"]) {
      assert.equal(proxy(requisicao(caminho)), undefined, caminho);
    }
    assert.equal(proxy(requisicao("/pin", { method: "POST", headers: { origin: BASE } })), undefined);
    assert.equal(proxy(requisicao("/api/saude/health", { method: "POST" })), undefined);
  }
});

test("primeiro acesso cria PIN em arquivo temporário e o cookie libera o destino", async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "proxy-pin-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  process.env.JARVIS_ENV_FILE = path.join(dir, ".env.local");
  const tela = GET(requisicao("/pin"));
  assert.equal(tela.status, 200);
  assert.match(await tela.text(), /Crie seu PIN/);
  const req = requisicao("/pin", {
    method: "POST", headers: { origin: BASE },
    body: new URLSearchParams({ pin: "654321", pin2: "654321", next: "/estudos" }),
  });
  assert.equal(proxy(req), undefined);
  const res = await POST(req);
  assert.equal(res.status, 302);
  assert.equal(res.headers.get("location"), "/estudos");
  const token = res.cookies.get(COOKIE)?.value;
  assert.equal(validToken(token), true);
  assert.equal(proxy(requisicao("/estudos", { headers: { cookie: `${COOKIE}=${token}` } })), undefined);
  assert.equal(proxy(requisicao("/estudos"))?.status, 307);
});

test("cookies assinados do navegador, daemon de voz e desktop continuam válidos", () => {
  configurarPin();
  for (const token of [makeToken(), cookieLocal(process.env.JARVIS_SESSION_SECRET!)]) {
    const headers = { cookie: `${COOKIE}=${token}`, origin: BASE };
    assert.equal(proxy(requisicao("/", { headers })), undefined);
    for (const caminho of ["/api/chat", "/api/assistant", "/api/transcribe"]) {
      assert.equal(proxy(requisicao(caminho, { method: "POST", headers })), undefined, caminho);
    }
  }
});

test("com PIN, cookies expirados, adulterados ou inválidos não liberam o app", () => {
  configurarPin();
  const valido = makeToken();
  for (const token of ["lixo", `${valido.slice(0, -1)}x`, cookieLocal("outro-segredo"), cookieLocal("segredo-de-teste", Date.now() - 31 * 864e5)]) {
    const headers = { cookie: `${COOKIE}=${token}` };
    assert.equal(proxy(requisicao("/", { headers }))?.status, 307);
    assert.equal(proxy(requisicao("/api/chat", { headers }))?.status, 401);
  }
});

test("configuração parcial continua bloqueada mesmo com cookie assinado", async () => {
  for (const chave of ["JARVIS_PIN_HASH", "JARVIS_SESSION_SECRET"]) {
    delete process.env.JARVIS_PIN_HASH;
    delete process.env.JARVIS_SESSION_SECRET;
    process.env[chave] = "configuracao-parcial";
    const headers = { cookie: `${COOKIE}=${cookieLocal("configuracao-parcial")}` };
    assert.equal(proxy(requisicao("/", { headers }))?.status, 503);
    const api = proxy(requisicao("/api/chat", { headers }));
    assert.equal(api?.status, 503);
    assert.deepEqual(await api!.json(), { error: MSG_PIN_PARCIAL });
    assert.equal(proxy(requisicao("/pin")), undefined);
    assert.equal(GET(requisicao("/pin")).status, 503);
  }
});

test("cookie válido mantém as proteções de Host e Origin", () => {
  configurarPin();
  const cookie = `${COOKIE}=${makeToken()}`;
  assert.equal(proxy(requisicao("/", { headers: { cookie, host: "invasor.example" } }))?.status, 403);
  for (const origin of [undefined, "https://invasor.example"]) {
    const headers = new Headers({ cookie });
    if (origin) headers.set("origin", origin);
    assert.equal(proxy(requisicao("/api/chat", { method: "POST", headers }))?.status, 403);
  }
});
