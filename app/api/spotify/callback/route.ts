import { NextResponse, type NextRequest } from "next/server";
import { connectSpotify, spotifyRedirect } from "@/lib/spotify";

export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams;
  const verifier = req.cookies.get("s_verifier")?.value;
  if (!p.get("state") || p.get("state") !== req.cookies.get("s_state")?.value || !verifier) return new NextResponse("Pedido inválido", { status: 400 });
  if (!p.get("code")) return NextResponse.redirect(new URL("/?spotify=recusado", req.nextUrl.origin));
  const res = await connectSpotify(p.get("code")!, verifier, spotifyRedirect(req.nextUrl.port))
    .then(() => NextResponse.redirect(new URL("/", req.nextUrl.origin)), (e) => new NextResponse(`Não conectou: ${e.message}`, { status: 502 }));
  res.cookies.delete({ name: "s_state", path: "/api/spotify" });
  res.cookies.delete({ name: "s_verifier", path: "/api/spotify" });
  return res;
}
