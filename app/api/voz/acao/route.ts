// Comando de voz que a regra local já entendeu (sem modelo): o daemon `jarvis-voz` pede a ação pelo nome e ela roda aqui,
// com a mesma validação do chat. Lista fixa; o texto falado nunca vira comando.
import { execute } from "@/lib/acoes.ts";
import { lerJsonObjeto } from "@/lib/chat-limits.ts";
import { execucoes, UUID } from "@/lib/execucoes.ts";

const PERMITIDAS = ["luz_ligar", "luz_desligar", "luz_estado", "tomada_ligar", "tomada_desligar", "tomada_estado", "musica", "tocar_musica", "abrir_app", "volume"];

export async function POST(req: Request) {
  const lido = await lerJsonObjeto(req);
  if (!lido.ok) return Response.json({ error: lido.erro }, { status: lido.status });
  const { reqId, acao, args } = lido.json;
  if (typeof reqId !== "string" || !UUID.test(reqId) || typeof acao !== "string" || !PERMITIDAS.includes(acao)) return Response.json({ error: "pedido inválido" }, { status: 400 });
  const r = execucoes.reservar(reqId, "voz-acao");
  if (!r.nova) return Response.json({ msg: r.registro.msg, ok: r.registro.status === "succeeded" });
  try {
    const msg = String(await execute(acao, args ?? {}));
    execucoes.concluir(reqId, "voz-acao", "succeeded", msg);
    return Response.json({ msg, ok: true });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "falhou";
    execucoes.concluir(reqId, "voz-acao", "failed", msg);
    return Response.json({ msg, ok: false });
  }
}
