import { agendaDesktop, apagarAgendaDesktop, criarAgendaDesktop, editarAgendaDesktop, ErroAgenda } from "../../../lib/desktop-agenda.ts";
import { localDay } from "../../../lib/format.ts";
import { lerJsonObjeto } from "../../../lib/chat-limits.ts";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };

export async function GET(req: Request) {
  try { return Response.json(agendaDesktop(undefined, new URL(req.url).searchParams.get("mes") ?? localDay().slice(0, 7)), { headers }); }
  catch (e) {
    if (e instanceof ErroAgenda) return Response.json({ error: e.message }, { status: e.status, headers });
    return Response.json({ error: "Agenda indisponível." }, { status: 503, headers });
  }
}

export async function POST(req: Request) {
  try {
    const lido = await lerJsonObjeto(req, 4096);
    if (!lido.ok) return Response.json({ error: lido.erro }, { status: lido.status, headers });
    if (lido.json.acao === "apagar") return Response.json(await apagarAgendaDesktop(lido.json), { headers });
    if (lido.json.acao === "editar") return Response.json(await editarAgendaDesktop(lido.json), { headers });
    return Response.json(await criarAgendaDesktop(lido.json), { headers });
  } catch (e) {
    return Response.json({ error: e instanceof ErroAgenda ? e.message : "Agenda indisponível." },
      { status: e instanceof ErroAgenda ? e.status : 503, headers });
  }
}
