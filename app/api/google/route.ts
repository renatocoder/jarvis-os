import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { authUrl, googleReady, redirectUri } from "@/lib/google";

// "Conectar Google": a chave OAuth é do tipo "App para computador", que só aceita voltar para 127.0.0.1.
// Então a conexão é feita no PC (no celular pelo Tailscale o retorno não chega).

export function GET(req: NextRequest) {
  if (!googleReady()) return new NextResponse("Falta GOOGLE_CLIENT_ID e GOOGLE_CLIENT_SECRET no .env.local", { status: 500 });
  if (!["127.0.0.1", "localhost"].includes(req.nextUrl.hostname)) return new NextResponse("Conecte o Google pelo PC (http://127.0.0.1:3000/tarefas).", { status: 400 });
  const state = randomBytes(16).toString("hex");
  const res = NextResponse.redirect(authUrl(redirectUri(req.nextUrl.port), state));
  res.cookies.set("g_state", state, { httpOnly: true, sameSite: "lax", maxAge: 600, path: "/api/google" });
  return res;
}
