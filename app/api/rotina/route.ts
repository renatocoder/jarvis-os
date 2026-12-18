import { ErroRotina, marcarRotinaDesktop, rotinaDesktop } from "../../../lib/desktop-rotina.ts";
import { lerJsonObjeto } from "../../../lib/chat-limits.ts";
import { googleConnected, syncGoogle } from "../../../lib/google.ts";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };

export async function GET() {
  try { return Response.json(rotinaDesktop(), { headers }); }
  catch { return Response.json({ error: "Rotina indisponível." }, { status: 503, headers }); }
}

export async function POST(req: Request) {
  const lido = await lerJsonObjeto(req, 4096);
  if (!lido.ok) return Response.json({ error: lido.erro }, { status: lido.status, headers });
  try {
    marcarRotinaDesktop(lido.json);
    // Mesma propagação de app/tarefas/actions.ts; o check não espera a rede.
    if (lido.json.tipo === "tarefa" && googleConnected()) syncGoogle().catch(() => {});
    return Response.json({ ok: true }, { headers });
  } catch (e) {
    return Response.json({ error: e instanceof ErroRotina ? e.message : "Não foi possível confirmar a alteração. Atualize a rotina." },
      { status: e instanceof ErroRotina ? e.status : 503, headers });
  }
}
