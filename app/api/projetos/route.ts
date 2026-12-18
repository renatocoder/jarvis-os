import { connection } from "next/server";
import { projetosCentral } from "../../../lib/projetos.ts";

export async function GET() {
  await connection();
  const headers = { "Cache-Control": "no-store" };
  try {
    return Response.json(await projetosCentral(), { headers });
  } catch {
    return Response.json({ error: "Não foi possível carregar os projetos." }, { status: 503, headers });
  }
}
