import { NextResponse, type NextRequest } from "next/server";
import { COOKIE, SESSION_DAYS, makeToken, MSG_PIN_PARCIAL, pinEnabled, pinParcial, savePin, tryPin, validPinFormat } from "@/lib/auth";

// Tela do PIN como rota (HTML puro): o layout do app, com Nav, Chat e Música, não carrega sem login.
const page = (next: string, msg = "") => new NextResponse(
  `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#F5EFE3" media="(prefers-color-scheme: light)"><meta name="theme-color" content="#1A1714" media="(prefers-color-scheme: dark)"><title>Jarvis</title>
<style>:root{--bg:#F5EFE3;--panel:#FFFCF5;--line:#DDD2BC;--fg:#1E2A23;--down:#B3261E;--accent:#AE4526;--on-accent:#fff}
@media(prefers-color-scheme:dark){:root{--bg:#1A1714;--panel:#231F1B;--line:#3B342D;--fg:#F3ECDF;--down:#FF8D7C;--accent:#E0714D;--on-accent:#1A1714}}
*{box-sizing:border-box}body{margin:0;min-height:100vh;display:grid;place-items:center;background:var(--bg);color:var(--fg);font-family:-apple-system,BlinkMacSystemFont,"SF Pro Text",Inter,system-ui,sans-serif}
form{display:grid;gap:14px;width:min(280px,calc(100vw - 48px));text-align:center}h1{font-family:inherit;font-size:1.75rem;font-weight:600;letter-spacing:-.02em;margin:0}
input{width:100%;min-width:0;font-size:24px;letter-spacing:.4em;text-align:center;padding:12px;border-radius:12px;border:1px solid var(--line);background:var(--panel);color:inherit}
input::placeholder{letter-spacing:normal;font-size:16px}
input:focus-visible,button:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
button{width:100%;font-size:16px;font-family:inherit;padding:12px;border-radius:12px;border:0;background:var(--accent);color:var(--on-accent);cursor:pointer}p{color:var(--down);margin:0;min-height:1.2em;font-size:14px}</style>
<form method="post"><h1>${pinEnabled() ? "Jarvis" : "Crie seu PIN"}</h1><input name="pin" type="password" inputmode="numeric" autocomplete="${pinEnabled() ? "current-password" : "new-password"}" autofocus required aria-label="PIN" ${pinEnabled() ? "" : 'placeholder="6 dígitos ou mais"'}>${pinEnabled() ? "" : '<input name="pin2" type="password" inputmode="numeric" autocomplete="new-password" required aria-label="Repita o PIN" placeholder="Repita o PIN">'}
<input type="hidden" name="next" value="${next.replace(/[^\w/%?=&.\-]/g, "")}"><button>${pinEnabled() ? "Entrar" : "Criar PIN"}</button><p role="alert">${msg}</p></form></html>`,
  { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } },
);

// Só caminhos do próprio app (nada de //outro-site).
const safeNext = (n: string | null) => (n && /^\/(?!\/)/.test(n) ? n : "/");

const quebrado = () => new NextResponse(MSG_PIN_PARCIAL, { status: 503, headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });

export const GET = (req: NextRequest) => pinParcial() ? quebrado() : page(safeNext(req.nextUrl.searchParams.get("next")));

export async function POST(req: NextRequest) {
  if (pinParcial()) return quebrado(); // não deixa criar PIN novo por cima de uma configuração quebrada
  const form = await req.formData();
  const next = safeNext(String(form.get("next") ?? ""));
  const pin = String(form.get("pin") ?? "");
  // Primeira vez (sem PIN): criar aqui mesmo. Já com PIN, este caminho não existe (trocar = `npm run pin`).
  if (!pinEnabled()) {
    if (!validPinFormat(pin)) return page(next, "Use só números, pelo menos 6.");
    if (pin !== String(form.get("pin2") ?? "")) return page(next, "Os PINs não batem.");
    savePin(pin);
    return granted(req, next);
  }
  const r = tryPin(pin);
  if (!r.ok) return page(next, r.waitMin ? `Muitas tentativas. Tente em ${r.waitMin} min.` : "PIN incorreto.");
  return granted(req, next);
}

function granted(req: NextRequest, next: string) {
  const res = new NextResponse(null, { status: 302, headers: { location: next } });
  res.cookies.set(COOKIE, makeToken(), {
    httpOnly: true, sameSite: "lax", path: "/", maxAge: SESSION_DAYS * 86400,
    secure: req.headers.get("x-forwarded-proto") === "https", // pelo Tailscale é HTTPS; em 127.0.0.1 é HTTP
  });
  return res;
}
