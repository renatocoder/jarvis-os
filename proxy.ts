import { NextResponse, type NextRequest } from "next/server";
import { COOKIE, MSG_PIN_PARCIAL, pinParcial, validToken } from "./lib/auth";

// Ouvir só em 127.0.0.1 não basta: um site pode apontar o próprio domínio pra 127.0.0.1 (DNS rebinding)
// e ler o painel pelo seu navegador. O Host denuncia: só atende quem chamou pelo nome local
// ou pelo nome do PC no Tailscale (JARVIS_HOSTS, ex.: pop-os.tail1234.ts.net).
const ALLOWED = ["127.0.0.1", "localhost", "[::1]", ...(process.env.JARVIS_HOSTS ?? "").split(",").map((h) => h.trim()).filter(Boolean)];

// Sem login: a tela do PIN, o webhook do relógio (tem a própria x-api-key, o app dele não tem cookie)
// e o que o celular busca para instalar o app (manifesto e ícones).
const OPEN = /^\/(pin$|sw\.js$|api\/saude\/health$|manifest\.webmanifest$|icon|apple-icon|icons\/)/;

export function proxy(req: NextRequest) {
  const host = (req.headers.get("host") ?? "").replace(/:\d+$/, "");
  if (!ALLOWED.includes(host)) return new NextResponse("Host não permitido", { status: 403 });

  const { pathname, search } = req.nextUrl;
  if (!/^(GET|HEAD|OPTIONS)$/.test(req.method) && pathname !== "/api/saude/health") {
    let permitida = false;
    try {
      const origem = new URL(req.headers.get("origin") ?? "");
      permitida = /^(http:|https:)$/.test(origem.protocol) && origem.host === req.headers.get("host");
    } catch { /* origem ausente ou inválida */ }
    if (!permitida) return new NextResponse("Origem não permitida", { status: 403 });
  }
  if (pinParcial()) {
    if (pathname === "/pin") return;
    if (pathname.startsWith("/api/")) return Response.json({ error: MSG_PIN_PARCIAL }, { status: 503 });
    return new NextResponse(MSG_PIN_PARCIAL, { status: 503, headers: { "content-type": "text/plain; charset=utf-8" } });
  }
  if (OPEN.test(pathname) || validToken(req.cookies.get(COOKIE)?.value)) return;
  if (pathname.startsWith("/api/")) return Response.json({ error: "precisa do PIN" }, { status: 401 });
  // O proxy exige URL absoluta; req.url traz o host interno, então monto com o Host (já validado) e o protocolo de quem chamou.
  const proto = req.headers.get("x-forwarded-proto") ?? req.nextUrl.protocol.replace(":", "");
  return NextResponse.redirect(new URL(`/pin?next=${encodeURIComponent(pathname + search)}`, `${proto}://${req.headers.get("host")}`));
}

// Arquivos estáticos do Next não passam pelo proxy.
export const config = { matcher: ["/((?!_next/static|_next/image).*)"] };
