import { lerCorpoLimitado } from "@/lib/chat-limits.ts";
import { execucoes, UUID } from "@/lib/execucoes.ts";
import { CEREBRO_ATIVO, rotear, type MensagemRota } from "@/lib/roteador.ts";
import { criarProvedorCli } from "@/lib/llm-cli.ts";
import { projects, startFlow, validarPedidoFlow } from "@/lib/ia.ts";

export async function POST(req: Request) {
  const max = 64 * 1024;
  if (Number(req.headers.get("content-length")) > max) return new Response("Pedido grande demais.", { status: 413 });
  if (!req.body) return new Response("Pedido inválido.", { status: 400 });
  const lido = await lerCorpoLimitado(req.body, max);
  if (!lido.ok) return new Response(lido.erro, { status: lido.status });
  let j;
  try { j = JSON.parse(lido.texto); } catch { return new Response("JSON inválido.", { status: 400 }); }
  if (!j || typeof j.reqId !== "string" || !UUID.test(j.reqId) || typeof j.pedido !== "string" || !j.pedido.trim() || j.pedido.length > 8000
    || !Array.isArray(j.messages) || j.messages.length > 6 || j.messages.some((m: MensagemRota) => !m || !["user", "assistant"].includes(m.role) || typeof m.content !== "string" || m.content.length > 8000)) return new Response("Pedido inválido.", { status: 400 });
  try {
    const r = await execucoes.umaVez(j.reqId, "rota", async () => {
      const decisao = await rotear(j.pedido, j.messages, projects(), fetch, CEREBRO_ATIVO() ? {
        signal: req.signal,
        provedor: () => {
          const tipo = process.env.JARVIS_CEREBRO_CLI ?? "claude";
          if (tipo !== "claude" && tipo !== "codex") throw new Error("Provedor inválido.");
          return criarProvedorCli({ tipo, timeoutMs: 20_000, signal: req.signal });
        },
      } : undefined);
      if (decisao.rota !== "flow") return JSON.stringify(decisao);
      const pedido = validarPedidoFlow(decisao.pedidoTecnico, "auto", "auto", decisao.projeto, projects());
      const flow = await execucoes.umaVez(j.reqId, "flow", async () => {
        const f = await startFlow(pedido, "auto", "auto", decisao.projeto, { reqId: j.reqId, automatico: true });
        if (!f.encaminhado) throw new Error("spawn falhou");
        return `Encaminhei ao Flow (${f.id}). Acompanhe a execução e eventuais bloqueios na /ia.${decisao.projeto === "webapp" ? " WebApp sem publicador automático." : ""}`;
      });
      return JSON.stringify({ ...decisao, msg: flow.msg, status: flow.status });
    });
    return r.status === "succeeded" ? Response.json(JSON.parse(r.msg)) : Response.json({ rota: "esclarecer", pergunta: r.msg, status: r.status });
  } catch { return Response.json({ rota: "esclarecer", pergunta: "Não consegui registrar o pedido com segurança. Consulte a /ia antes de tentar novamente." }, { status: 503 }); }
}
