import { randomBytes } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { authUrl, pkce, spotifyReady, spotifyRedirect } from "@/lib/spotify";

// "Conectar Spotify": o redirect é loopback (127.0.0.1), então a conexão é feita no PC, como a do Google.
export function GET(req: NextRequest) {
  if (!spotifyReady()) return new NextResponse("Falta SPOTIFY_CLIENT_ID no .env.local", { status: 500 });
  if (!["127.0.0.1", "localhost"].includes(req.nextUrl.hostname)) return new NextResponse("Conecte o Spotify pelo PC (http://127.0.0.1:3000).", { status: 400 });
  const state = randomBytes(16).toString("hex");
  const { verifier, challenge } = pkce();
  const res = NextResponse.redirect(authUrl(spotifyRedirect(req.nextUrl.port), state, challenge));
  const opts = { httpOnly: true, sameSite: "lax", maxAge: 600, path: "/api/spotify" } as const;
  res.cookies.set("s_state", state, opts);
  res.cookies.set("s_verifier", verifier, opts);
  return res;
}
