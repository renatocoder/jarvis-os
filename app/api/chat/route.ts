import { summaryForAI } from "@/lib/data.ts";
import { briefingVoz, contextForAI } from "@/lib/context.ts";
import { execute, prepare, toolsPara } from "@/lib/acoes.ts";
import { CEREBRO_ATIVO, ehPesquisa } from "@/lib/roteador.ts";
import { agirComCerebro, respostaVoz } from "@/lib/cerebro-chat.ts";
import { criarProvedorCli } from "@/lib/llm-cli.ts";
import { execucoes, UUID } from "@/lib/execucoes.ts";
import { chaveChamada, executarChamadas, type Chamada } from "@/lib/chat-execucao.ts";
import { revalidatePath } from "next/cache";
import { lerCorpoLimitado, validateChat, MAX_BODY_BYTES } from "@/lib/chat-limits.ts";
import { lugarDoPedido } from "@/lib/ferramentas/hora_em.ts";

export const runtime = "nodejs";

const SYSTEM = `Você é o Jarvis, assistente pessoal local. Responda em português do Brasil, direto e prático.
Você sabe o que está nos dados abaixo: a hora agora, a rotina do dia, a Google Agenda, as tarefas (com prazos e quando
abrem/fecham no Moodle), a faculdade (aulas, salas, sala da próxima aula, faltas, menções, notas), a mensalidade e o
financeiro. Use só esses dados; se faltar algo ou uma fonte estiver com erro/desatualizada, diga. Não invente.
Para urgência e prioridade, comece pela seção ALERTAS: ela já está calculada; não recalcule nem misture matérias.
Horários da rotina são blocos do dia, não prazos.
Para criar ou mudar algo (tarefa, prazo de prova ou entrega da faculdade, lembrete, evento, item de mercado, estudo, hábito, anotação) CHAME a ferramenta certa,
em vez de só dizer que fez. Para datas passe a palavra do usuário ("amanhã", "sexta", "15/10") ou AAAA-MM-DD; não faça conta de calendário. "Me lembra" = criar_tarefa
com prazo e hora. Para horário relativo ("daqui a 3 minutos") passe a frase do usuário em hora, sem prazo e sem fazer conta. Se faltar data ou hora essencial, pergunte antes. Depois de chamar, escreva no máximo uma frase curta.
Formato: respostas curtas. Para várias ideias use lista com "- " (uma ideia por linha). Use **negrito** só para valores, datas e nomes-chave. Sem títulos (#), sem tabelas, sem emojis.
Em dinheiro, foque em onde cortar gastos, quanto sobra por mês, metas realistas e renda extra. Valores sempre em R$.
`;

// Resultado já executado, separado do preâmbulo do modelo pelo cliente (sem ações no navegador).
const RESULT = "\u0001RESULT:";

// images: JPEG em base64 (sem o prefixo data:), só na mensagem do usuário.
type Msg = { role: "user" | "assistant"; content: string; images?: string[] };

const MODEL = process.env.OLLAMA_MODEL ?? "qwen2.5:7b";
// O qwen não enxerga imagem: pergunta com foto vai para o gemma3 (também local).
const VISION_MODEL = process.env.OLLAMA_VISION_MODEL ?? "gemma3:4b";
// Voz (daemon jarvis-voz, `rapido: true`): modelo menor, contexto enxuto e sem o financeiro, para responder em segundos.
const VOICE_MODEL = process.env.OLLAMA_VOICE_MODEL ?? "qwen2.5:3b";
const KEEP_ALIVE = "30m"; // padrão do Ollama é 5 min; recarregar o modelo na GPU é o que demora

// Voz: só os blocos que respondem rápido (hora, agenda, prazos, tarefas), inteiros; o resto do contexto só atrasa.
function contextVoz() {
  const blocos = contextForAI().split("\n\n").filter((b) => /^(AGORA|ROTINA DE HOJE|GOOGLE AGENDA|TAREFAS ABERTAS|PROVAS ABERTAS|ALERTAS)/.test(b));
  return blocos.map((b) => (b.startsWith("ALERTAS") ? b.slice(0, 1200) : b)).join("\n\n");
}

// Persona da voz no prompt de sistema: dentro da fala do usuário ela atrapalha a chamada de ferramentas.
const PERSONA_VOZ = "RESPOSTA POR VOZ: no máximo duas frases curtas, tom formal de mordomo britânico, trate o usuário por 'senhor'. Sem listas nem markdown. Responda só ao que foi dito, sem repetir dados do contexto. Se a fala não for pergunta nem pedido (ex.: 'tá certo', 'obrigado'), responda com no máximo cinco palavras. Pedidos de ação (ligar, desligar, criar, marcar, tocar música, pausar, próxima, volume, abrir app, bloquear tela) SEMPRE chamam a ferramenta; nunca diga que fez sem chamar.";
const AGENDA_VOZ = "Para rotina, agenda, tarefas, prazos ou o dia: faça um BRIEFING de no máximo três frases, em fala corrida: o que é agora (bloco <- AGORA), os próximos dois compromissos com a hora e, se houver, um prazo urgente. Em fala corrida, sem listas, sem rótulos entre colchetes e sem título. Nunca leia a lista inteira nem repita horários de blocos já passados; diga que o painel está na tela para o resto.";

// Abrir o chat já carrega o modelo, pra primeira pergunta não esperar.
export async function GET() {
  await fetch("http://127.0.0.1:11434/api/chat", {
    method: "POST",
    signal: AbortSignal.timeout(30_000),
    body: JSON.stringify({ model: MODEL, messages: [], keep_alive: KEEP_ALIVE }),
  }).catch(() => {});
  return new Response(null, { status: 204 });
}

export async function POST(req: Request) {
  const declarado = Number(req.headers.get("content-length"));
  if (declarado > MAX_BODY_BYTES) return new Response("Pedido grande demais.", { status: 413 });
  if (!req.body) return new Response("Pedido inválido.", { status: 400 });
  const lido = await lerCorpoLimitado(req.body, MAX_BODY_BYTES);
  if (!lido.ok) return new Response(lido.erro, { status: lido.status });
  let json: unknown;
  try { json = JSON.parse(lido.texto); } catch { return new Response("Pedido inválido.", { status: 400 }); }
  const reqId = (json as { reqId?: unknown } | null)?.reqId;
  if (typeof reqId !== "string" || !UUID.test(reqId)) return new Response("reqId inválido.", { status: 400 });
  const v = validateChat(json);
  if (!v.ok) return new Response(v.erro, { status: v.status });
  let reserva;
  try { reserva = execucoes.reservar(reqId, "chat"); }
  catch { return new Response("Registro de execuções indisponível; nenhuma ação iniciada.", { status: 503 }); }
  if (!reserva.nova) return new Response(reserva.registro.msg, { headers: { "X-Execucao-Status": reserva.registro.status } });
  const messages: Msg[] = v.messages;
  const voz = !messages.at(-1)?.images?.length && (json as { voz?: unknown }).voz === true;
  // Só a última mensagem leva imagem; o histórico vai em texto (o modelo de texto recusaria imagens antigas).
  const recent = messages.slice(voz ? -7 : -12).map((m, i, a) => (i === a.length - 1 ? m : { role: m.role, content: m.content }));
  const vision = !!recent.at(-1)?.images?.length;
  const pedido = recent.at(-1)?.content ?? "";
  const lugar = vision ? null : lugarDoPedido(pedido);
  if (lugar) {
    const texto = "desconhecido" in lugar
      ? `Não sei o fuso de ${lugar.desconhecido[0].toUpperCase() + lugar.desconhecido.slice(1)}, diga o nome de uma cidade grande.`
      : (await executarChamadas(reqId, [{ name: "hora_em", args: { lugar: lugar.nome } }], { registros: execucoes, prepare, execute })).join("\n");
    execucoes.concluir(reqId, "chat", "succeeded", texto);
    return new Response(`\n${RESULT}${JSON.stringify(texto)}`, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  }
  // Antes de montar qualquer contexto pessoal: só a consulta chega à ferramenta de pesquisa.
  if (!vision && ehPesquisa(pedido)) {
    const resultados = await executarChamadas(reqId, [{ name: "pesquisar_web", args: { consulta: pedido } }], { registros: execucoes, prepare, execute });
    const texto = voz ? respostaVoz(resultados.join("\n")) : resultados.join("\n");
    execucoes.concluir(reqId, "chat", "succeeded", texto);
    return new Response(`\n${RESULT}${JSON.stringify(texto)}`, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  }
  const rapido = !vision && (voz || (json as { rapido?: unknown }).rapido === true);
  // Voz: rotina/briefing/"o que tenho hoje" sai direto dos dados, sem o modelo (instantâneo e sem erro de resumo).
  if (rapido && !(voz && CEREBRO_ATIVO()) && /\b(rotina|briefing|resumo do dia|meu dia|o que (eu )?(tenho|tem)( pra| para)? (fazer|hoje))\b/i.test(recent.at(-1)?.content ?? "")) {
    const texto = voz ? respostaVoz(briefingVoz()) : briefingVoz();
    execucoes.concluir(reqId, "chat", "succeeded", texto);
    return new Response(texto, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  }
  let jaFeitas = new Map<string, string>();
  if (!vision && (!rapido || voz) && CEREBRO_ATIVO()) {
    const resposta = await agirComCerebro({
      config: process.env.JARVIS_CEREBRO,
      provedor: () => {
        const tipo = process.env.JARVIS_CEREBRO_CLI ?? "claude";
        if (tipo !== "claude" && tipo !== "codex") throw new Error("Provedor inválido.");
        return criarProvedorCli({ tipo, timeoutMs: voz ? 15_000 : 45_000, signal: req.signal });
      },
      pedido,
      voz,
      historico: recent.slice(0, -1),
      resumos: voz ? () => ({ summaryForAI: "", lifeSummary: "" }) : () => ({ summaryForAI: summaryForAI(), lifeSummary: contextForAI() }),
      tools: toolsPara(pedido).map((tool) => ({ ...tool, type: "function" as const })),
      reqId, registros: execucoes, prepare, execute,
      timeoutTotalMs: voz ? 15_000 : 45_000,
      signal: req.signal,
    });
    jaFeitas = resposta.executadas;
    if (jaFeitas.size) revalidatePath("/", "layout");
    if ("texto" in resposta) {
      const fala = voz ? respostaVoz(resposta.texto) : resposta.texto;
      execucoes.concluir(reqId, "chat", "succeeded", fala);
      const texto = jaFeitas.size ? `\n${RESULT}${JSON.stringify(fala)}` : fala;
      return new Response(texto, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
    }
  }
  const acoesAnteriores = jaFeitas.size
    ? `\nAções já iniciadas neste pedido, com seus resultados (não repetir, inclusive pendentes ou falhas): ${JSON.stringify([...jaFeitas])}\n`
    : "";
  let res: Response;
  try {
    // Ollama roda local: nenhum dado bancário sai do PC.
    res = await fetch("http://127.0.0.1:11434/api/chat", {
      method: "POST",
      signal: AbortSignal.timeout(180_000),
      body: JSON.stringify({
        model: vision ? VISION_MODEL : rapido ? VOICE_MODEL : MODEL,
        stream: true,
        keep_alive: vision ? "5m" : KEEP_ALIVE,
        // O padrão do Ollama é 2048 tokens: o contexto + histórico passa disso e o começo seria cortado sem aviso.
        options: { num_ctx: rapido ? 4096 : 8192 },
        // Ações só no modelo de texto: o gemma3 de visão não chama ferramentas.
        ...(vision ? {} : { tools: toolsPara(pedido) }),
        messages: [{ role: "system", content: `${SYSTEM}${acoesAnteriores}\nAgora: ${new Date().toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "full", timeStyle: "short" })} (Brasília). Use isto para hora e data; nunca chute.\nNunca afirme sucesso antes do resultado da ferramenta. Para ações, chame a ferramenta sem anunciar que já fez. Lâmpada e tomada: ligar/desligar explícito; consulta usa ferramenta de estado.\n${rapido ? `${contextVoz()}\n${/agenda|rotina|compromisso|tarefa|prazo|o que (eu )?(tenho|tem)/i.test(recent.at(-1)?.content ?? "") ? `${AGENDA_VOZ}\n` : ""}${PERSONA_VOZ} Exemplo de tom: "Perdão, senhor, não compreendi; poderia repetir?". Nunca diga que algo está ligado, desligado ou feito sem o resultado de uma ferramenta. Nunca fale em "função" ou "ferramenta" com ele.` : `${contextForAI()}\n\nFINANCEIRO:\n${summaryForAI()}`}` }, ...recent],
      }),
    });
  } catch {
    execucoes.concluir(reqId, "chat", "failed", "Ollama indisponível. Nenhuma ação foi iniciada.");
    return new Response("Não achei o Ollama em 127.0.0.1:11434. Instale e rode `ollama serve`.", { status: 503 });
  }
  if (!res.ok || !res.body) {
    execucoes.concluir(reqId, "chat", "failed", `Ollama respondeu ${res.status}. Nenhuma ação iniciada.`);
    return new Response("Ollama não conseguiu responder.", { status: 502 });
  }
  const corpo = res.body;
  let conectado = true;
  const out = new ReadableStream<Uint8Array>({
    cancel() { conectado = false; },
    async start(ctrl) {
      let buf = "", texto = "", terminou = false;
      const chamadas: Chamada[] = [], vistos = new Set<string>();
      const emitir = (s: string) => { if (conectado) ctrl.enqueue(new TextEncoder().encode(s)); };
      function linha(l: string) {
        if (!l.trim()) return;
        const j = JSON.parse(l);
        if (j.error) throw new Error("erro do modelo");
        const m = j.message;
        if (typeof m?.content === "string") { texto += m.content; if (!voz) emitir(m.content); }
        for (const c of m?.tool_calls ?? []) {
          const f = c.function;
          if (typeof f?.name !== "string") throw new Error("ferramenta inválida");
          const args = typeof f.arguments === "string" ? JSON.parse(f.arguments) : f.arguments;
          const assinatura = chaveChamada({ name: f.name, args });
          if (!vistos.has(assinatura)) { vistos.add(assinatura); chamadas.push({ name: f.name, args }); }
          if (chamadas.length > 8) throw new Error("ferramentas demais");
        }
        terminou ||= j.done === true;
      }
      try {
        const reader = corpo.pipeThrough(new TextDecoderStream()).getReader();
        for (;;) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += value;
          const linhas = buf.split("\n"); buf = linhas.pop()!;
          for (const l of linhas) linha(l);
        }
        linha(buf);
        if (!terminou) throw new Error("resposta incompleta");
        if (chamadas.length) {
          const resultados = await executarChamadas(reqId, chamadas, { registros: execucoes, prepare, execute, jaFeitas });
          texto = voz ? respostaVoz(resultados.join("\n")) : resultados.join("\n");
          emitir(`\n${RESULT}${JSON.stringify(texto)}`);
          revalidatePath("/", "layout");
        } else if (voz) {
          texto = respostaVoz(texto);
          emitir(texto);
        }
        execucoes.concluir(reqId, "chat", "succeeded", texto || "Sem resposta do modelo.");
      } catch {
        const msg = "Não consegui concluir o pedido. Consulte o estado antes de enviar novamente; não repetirei ações automaticamente.";
        execucoes.concluir(reqId, "chat", "failed", msg);
        emitir(`\n${RESULT}${JSON.stringify(msg)}`);
      } finally { if (conectado) ctrl.close(); }
    },
  });
  return new Response(out, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
}
