import { connection } from "next/server";
import { lerUltron } from "../../../lib/ultron.ts";
import { tarefasUltron } from "../../../lib/ultron-flow.ts";
import { listarDemos } from "../../../lib/ultron-demos.ts";
import { briefingUltron } from "../../../lib/ultron-briefing.ts";

export async function GET() {
  await connection();
  const headers = { "Cache-Control": "no-store" };
  try {
    const agora = Date.now();
    const ultron = lerUltron(undefined, { somenteLeitura: true }), tarefas = tarefasUltron(undefined, agora);
    const leads = listarDemos().map(({ slug, statusContato, eventos }) => ({ slug, statusContato, eventos }));
    const briefing = briefingUltron(agora, { ultron, tarefas, leads });
    return Response.json({ ...ultron, tarefas, leads, briefing }, { headers });
  } catch {
    return Response.json({ error: "Não foi possível carregar o Ultron." }, { status: 503, headers });
  }
}
