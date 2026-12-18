// Estado da voz para a janela do Jarvis (voz/janela.py): o daemon `jarvis-voz` grava (POST), a página lê (GET).
// Só em memória e só o necessário para mostrar na tela; nada vai a disco.
import { lerJsonObjeto } from "@/lib/chat-limits.ts";

type Fase = "espera" | "ouvindo" | "pensando" | "falando";
type Estado = { fase: Fase; ouvi: string; resposta: string; em: number; vivo: number; janela: number; mudo: boolean; nivel: number };
const FASES: readonly string[] = ["espera", "ouvindo", "pensando", "falando"];

const g = globalThis as unknown as { __vozEstado?: Estado };
const estado = (g.__vozEstado ??= { fase: "espera", ouvi: "", resposta: "", em: 0, vivo: 0, janela: 0, mudo: false, nivel: 0 });

export async function POST(req: Request) {
  const lido = await lerJsonObjeto(req);
  if (!lido.ok) return Response.json({ error: lido.erro }, { status: lido.status });
  const j = lido.json;
  // Só o volume do microfone (0-1, vários por segundo enquanto você fala): não mexe na fase nem no texto.
  if (j.fase === undefined && typeof j.nivel === "number" && Number.isFinite(j.nivel)) {
    estado.nivel = estado.fase === "ouvindo" ? Math.min(1, Math.max(0, j.nivel)) : 0;
    return Response.json({ ok: true });
  }
  if (typeof j.fase !== "string" || !FASES.includes(j.fase)) return Response.json({ error: "fase inválida" }, { status: 400 });
  estado.fase = j.fase as Fase;
  estado.nivel = 0;
  if (typeof j.ouvi === "string") estado.ouvi = j.ouvi.slice(0, 500);
  if (typeof j.resposta === "string") estado.resposta = j.resposta.slice(0, 1500);
  if (typeof j.mudo === "boolean") estado.mudo = j.mudo;
  estado.em = Date.now();
  return Response.json({ ok: true, vivo: Date.now() - estado.vivo < 5000 });
}

// `vivo`: a janela leu o estado nos últimos 5 s (o daemon só abre outra se ela não estiver aberta).
// `j` é a hora em que a janela carregou: a mais nova vence e as antigas recebem `substituida` para se fechar
// (o "hey Jarvis" abre uma janela nova, que fica na frente; a velha pode estar escondida atrás de outras).
export async function GET(req: Request) {
  estado.vivo = Date.now();
  const j = Number(new URL(req.url).searchParams.get("j"));
  if (Number.isFinite(j) && j > estado.janela) estado.janela = j;
  const substituida = Number.isFinite(j) && j > 0 && j < estado.janela;
  return Response.json({ fase: estado.fase, ouvi: estado.ouvi, resposta: estado.resposta, em: estado.em, mudo: estado.mudo, nivel: estado.nivel, substituida }, { headers: { "Cache-Control": "no-store" } });
}
