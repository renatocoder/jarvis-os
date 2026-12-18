// Botão da janela de voz -> daemon: a janela pede (POST {acao}) e o daemon `jarvis-voz` busca (POST {consumir:true}).
// "pausar" para a escuta (mudo); "ouvir" volta e começa a ouvir já. Só em memória, um comando por vez.
import { lerJsonObjeto } from "@/lib/chat-limits.ts";

const ACOES =["pausar", "ouvir"];
const g = globalThis as unknown as { __vozComando?: { pendente: string } };
const fila = (g.__vozComando ??= { pendente: "" });

export async function POST(req: Request) {
  const lido = await lerJsonObjeto(req);
  if (!lido.ok) return Response.json({ error: lido.erro }, { status: lido.status });
  const j = lido.json;
  if (j.consumir === true) {
    const comando = fila.pendente;
    fila.pendente = "";
    return Response.json({ comando });
  }
  if (typeof j.acao !== "string" || !ACOES.includes(j.acao)) return Response.json({ error: "ação inválida" }, { status: 400 });
  fila.pendente = j.acao;
  return Response.json({ ok: true });
}
