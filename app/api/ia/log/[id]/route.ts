import { lerFinalLog } from "@/lib/ia";

export const runtime = "nodejs";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const headers = { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" };
  try {
    const texto = lerFinalLog(id);
    return new Response(texto === null ? "Identificador inválido." : texto, { status: texto === null ? 400 : 200, headers });
  } catch {
    return new Response("Não foi possível ler o terminal.", { status: 500, headers });
  }
}
