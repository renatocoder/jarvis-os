import { atualizarCarro, criarTarefasCarro, ErroCarro, lerCarro } from "../../../lib/carro.ts";
import { lerJsonObjeto } from "../../../lib/chat-limits.ts";
import { googleConnected, syncGoogle } from "../../../lib/google.ts";
import { tidyTasks } from "../../../lib/vault.ts";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "no-store" };

export async function GET() {
  try {
    const carro = lerCarro();
    if (!carro) return Response.json({ vazio: true }, { headers });
    if (criarTarefasCarro(carro)) {
      tidyTasks();
      if (googleConnected()) syncGoogle().catch(() => {});
    }
    return Response.json(carro, { headers });
  } catch { return Response.json({ error: "Não foi possível carregar os dados do veículo." }, { status: 503, headers }); }
}

export async function POST(req: Request) {
  const lido = await lerJsonObjeto(req, 4096);
  if (!lido.ok) return Response.json({ error: lido.erro }, { status: lido.status, headers });
  try {
    atualizarCarro(lido.json);
    return Response.json({ ok: true }, { headers });
  } catch (e) {
    return Response.json({ error: e instanceof ErroCarro ? e.message : "Não foi possível confirmar a alteração. Atualize os dados do carro." },
      { status: e instanceof ErroCarro ? 400 : 503, headers });
  }
}
