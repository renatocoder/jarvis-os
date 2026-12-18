import { listar, marcarLido, marcarTodos, naoLidos } from "@/lib/avisos.ts";

export const dynamic = "force-dynamic";

export async function GET() {
  return Response.json({ naoLidos: naoLidos(), itens: listar() });
}

export async function POST(req: Request) {
  const corpo = await req.json().catch(() => null);
  if (corpo?.todos === true) marcarTodos();
  else if (typeof corpo?.id === "number" && Number.isInteger(corpo.id)) marcarLido(corpo.id);
  else return Response.json({ ok: false, error: "corpo inválido" }, { status: 400 });
  return Response.json({ ok: true, naoLidos: naoLidos() });
}
