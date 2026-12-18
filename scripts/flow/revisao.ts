// Revisão em duas etapas, sem subprocessos: o Flow fornece o revisor e confere o HEAD.
export type EtapaRevisao = "conformidade" | "qualidade";
type Achado = { id: string; prioridade: "P0" | "P1" | "P2"; descricao: string; obrigatorio?: boolean };
export type P2Registrado = { etapa: EtapaRevisao; id: string; descricao: string };
// Memória entre rodadas: achados P0/P1/P2 com a rodada em que apareceram.
export type AchadoRegistrado = { etapa: EtapaRevisao; id: string; prioridade: Achado["prioridade"]; descricao: string; rodada: number };
type Parecer = { veredito: "OK" | "PROBLEMAS"; achados: Achado[] };
export type ResultadoEtapa = {
  etapa: EtapaRevisao; veredito: "OK" | "PROBLEMAS" | "FALHOU";
  parecer?: Parecer["veredito"]; achados: (Achado & { repetido: boolean; reincidente?: boolean })[]; erro?: string;
};
type Opcoes = {
  pedido: string; diff: string; sha: string; especificacao?: string; historicoP2?: P2Registrado[];
  historicoAchados?: AchadoRegistrado[]; rodada?: number;
  atual(): boolean;
  revisar(etapa: EtapaRevisao, prompt: string): Promise<{ ok: boolean; texto: string }>;
};
const identidade = (id: string) => id.trim().toLowerCase().replace(/\s+/g, " ");
const chave = (etapa: EtapaRevisao, id: string) => `${etapa}:${identidade(id)}`;

function lerParecer(texto: string): Parecer | undefined {
  try {
    const p = JSON.parse(texto.trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/, "$1"));
    if (!p || !["OK", "PROBLEMAS"].includes(p.veredito) || !Array.isArray(p.achados)) return;
    const ids = new Set<string>();
    for (const a of p.achados) {
      if (!a || typeof a.id !== "string" || !a.id.trim() || a.id.length > 200 ||
        !["P0", "P1", "P2"].includes(a.prioridade) || typeof a.descricao !== "string" || !a.descricao.trim() ||
        (a.obrigatorio !== undefined && typeof a.obrigatorio !== "boolean")) return;
      const id = identidade(a.id);
      if (ids.has(id)) return;
      ids.add(id);
    }
    if ((p.veredito === "OK") !== (p.achados.length === 0)) return;
    return p;
  } catch { return; }
}

export async function revisarEmEtapas(o: Opcoes) {
  const anteriores = o.historicoP2 ?? [];
  const vistos = new Set(anteriores.map((a) => chave(a.etapa, a.id)));
  const historicoP2 = [...anteriores];
  const rodada = o.rodada ?? 1;
  const antes = o.historicoAchados ?? [];
  let historicoAchados = [...antes];
  const resolvidos: AchadoRegistrado[] = [];
  const etapas: ResultadoEtapa[] = [];
  let erro: string | undefined;
  if (!/^[a-f0-9]{40}$/.test(o.sha) || !o.diff.trim() || o.diff.length > 150000) erro = "Diff ausente, inválido ou grande demais, ou HEAD inválido.";
  else for (const etapa of ["conformidade", "qualidade"] as const) {
    if (!o.atual()) { erro = "HEAD mudou durante a revisão."; break; }
    const foco = etapa === "conformidade"
      ? "Confira apenas a conformidade com o pedido e a especificação: requisitos ausentes, comportamento incorreto e mudanças fora do escopo."
      : "A conformidade já passou. Confira a qualidade do código: bugs reais, regra de dinheiro errada, segredos, segurança, quebra de AGENTS.md e testes adequados. Evite preferências de estilo.";
    const prompt = `Etapa: ${etapa}. Revise o diff no HEAD ${o.sha}. ${foco}
Pedido: ${o.pedido}${o.especificacao ? `\nEspecificação: ${o.especificacao}` : ""}
Responda somente JSON: {"veredito":"OK","achados":[]} ou {"veredito":"PROBLEMAS","achados":[{"id":"arquivo:causa-estavel","prioridade":"P1","descricao":"problema verificável"}]}.
Use P0 para crítico, P1 para grave e P2 para os demais problemas reais. Cada id identifica arquivo e causa, sem número de linha. Reutilize o id anterior para a mesma causa, mesmo após deslocamentos de linha ou mudança de redação. P2 são informativos: ficam registrados, não bloqueiam e repetidos não reabrem; só P0/P1 bloqueiam. Se o pedido ou a especificação tornou um P2 obrigatório, acrescente "obrigatorio":true nesse achado para ele bloquear. Não omita achados existentes nem rebaixe a prioridade para aprovar.
P2 de rodadas anteriores nesta etapa: ${JSON.stringify(anteriores.filter((a) => a.etapa === etapa))}
Achados P0/P1 de rodadas anteriores nesta etapa (diga pelo diff quais foram resolvidos; os que persistem devem voltar com o mesmo id): ${JSON.stringify(antes.filter((a) => a.etapa === etapa && a.prioridade !== "P2").map(({ id, prioridade, descricao, rodada }) => ({ id, prioridade, descricao, rodada })))}

Diff:
${o.diff}`;
    let resposta;
    try { resposta = await o.revisar(etapa, prompt); }
    catch { resposta = { ok: false, texto: "" }; }
    if (!o.atual()) { erro = "HEAD mudou durante a revisão."; break; }
    const p = resposta.ok ? lerParecer(resposta.texto) : undefined;
    if (!p) {
      etapas.push({ etapa, veredito: "FALHOU", achados: [], erro: "Subprocesso falhou ou parecer inválido/ausente." });
      break;
    }
    const abertos = new Set(antes.filter((a) => a.etapa === etapa && a.prioridade !== "P2").map((a) => chave(etapa, a.id)));
    const achados = p.achados.map((a) => ({ ...a, repetido: a.prioridade === "P2" && vistos.has(chave(etapa, a.id)), reincidente: a.prioridade !== "P2" && abertos.has(chave(etapa, a.id)) }));
    // P0/P1 anteriores que não voltaram foram resolvidos e saem da memória; os que voltaram ficam com a rodada original
    const agora = new Set(p.achados.map((a) => chave(etapa, a.id)));
    for (const a of antes) if (a.etapa === etapa && a.prioridade !== "P2" && !agora.has(chave(etapa, a.id))) resolvidos.push(a);
    historicoAchados = historicoAchados.filter((a) => !resolvidos.includes(a));
    for (const a of achados) if (!a.reincidente && !a.repetido) historicoAchados.push({ etapa, id: a.id, prioridade: a.prioridade, descricao: a.descricao, rodada });
    // P2 novo é só informativo (fica listado e no histórico); bloqueia P0/P1 e P2 que o pedido tornou obrigatório.
    const veredito = achados.some((a) => a.prioridade !== "P2" || a.obrigatorio) ? "PROBLEMAS" : "OK";
    etapas.push({ etapa, parecer: p.veredito, veredito, achados });
    for (const a of achados) if (a.prioridade === "P2" && !a.repetido) historicoP2.push({ etapa, id: a.id, descricao: a.descricao });
    if (veredito !== "OK") break;
  }
  const ok = !erro && etapas.length === 2 && etapas.every((e) => e.veredito === "OK");
  const detalhes = (["conformidade", "qualidade"] as const).map((nome) => {
    const e = etapas.find((r) => r.etapa === nome);
    return e ? `${nome}: ${e.veredito}${e.erro ? ` — ${e.erro}` : ""}${e.achados.map((a) => `\n- [${a.prioridade}] ${a.id}: ${a.descricao}${a.reincidente ? " (reincidente: já apontado em rodada anterior e não corrigido)" : a.repetido && !a.obrigatorio ? " (repetido; não reabre)" : a.prioridade === "P2" && !a.obrigatorio ? " (informativo; não bloqueia)" : ""}`).join("")}` : `${nome}: NÃO EXECUTADA`;
  });
  return { ok, etapas, historicoP2: erro ? anteriores : historicoP2, historicoAchados: erro ? antes : historicoAchados, resolvidos,
    texto: [ok ? "OK" : "PROBLEMAS", ...detalhes, ...resolvidos.map((a) => `Resolvido desde a rodada ${a.rodada}: [${a.prioridade}] ${a.id}`), ...(erro ? [erro] : [])].join("\n") };
}
