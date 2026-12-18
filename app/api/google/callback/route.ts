import { NextResponse, type NextRequest } from "next/server";
import { connectGoogle, redirectUri, syncGoogle } from "@/lib/google";

export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams;
  const back = (q = "") => NextResponse.redirect(new URL(`/tarefas${q}`, req.nextUrl.origin));
  if (!p.get("state") || p.get("state") !== req.cookies.get("g_state")?.value) return new NextResponse("Pedido inválido", { status: 400 });
  if (!p.get("code")) return back("?google=recusado");
  const res = await connectGoogle(p.get("code")!, redirectUri(req.nextUrl.port))
    .then(() => syncGoogle().catch(() => {}))
    .then(() => back(), (e) => new NextResponse(`Não conectou: ${e.message}`, { status: 502 }));
  res.cookies.delete({ name: "g_state", path: "/api/google" });
  return res;
}
