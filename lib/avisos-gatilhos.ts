// Regras puras para decidir quais avisos devem ser exibidos. Sem acesso ao banco.
export type JanelaAviso = { usado: number; renovaEm?: number };
export type AvisoGatilho = { tipo: string; titulo: string; texto: string; chave: string };

const brasilia = (ms: number) => new Date(ms).toLocaleString("pt-BR", {
  timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit",
});

export function avisosLimite(
  claude: JanelaAviso[] | null,
  codex: JanelaAviso[] | null,
  agora = Date.now(),
): AvisoGatilho[] {
  const saida: AvisoGatilho[] = [];
  for (const [ia, janelas] of [["Claude", claude], ["Codex", codex]] as const) {
    if (!janelas?.length) continue;
    const ativas = janelas.filter((j) => j.renovaEm === undefined || j.renovaEm >= agora);
    if (!ativas.length) continue;
    const maior = Math.max(...ativas.map((j) => j.usado));
    if (maior < 80) continue;
    const janela = ativas.filter((j) => j.usado === maior).sort((a, b) => (a.renovaEm ?? Infinity) - (b.renovaEm ?? Infinity))[0];
    const texto = `${Math.round(maior)}% de uso${janela.renovaEm !== undefined ? `; renova às ${brasilia(janela.renovaEm)} (horário de Brasília)` : ""}.`;
    saida.push({ tipo: "limite-ia", titulo: `${ia} perto do limite`, texto, chave: `limite-ia:${ia.toLowerCase()}` });
  }
  return saida;
}

export const JANELA_PRAZO_MOODLE_H = 24;

const MOMENTO_MOODLE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/;

export function avisoPrazoMoodle(
  item: { id: string; course: string; name: string; due: string; done: boolean; closes?: string | null; cutoff?: string | null },
  agora = Date.now(),
): AvisoGatilho | null {
  if (item.done) return null;
  const momento = [item.closes, item.cutoff].find((m) => typeof m === "string" && MOMENTO_MOODLE.test(m));
  if (!momento && !/^\d{4}-\d{2}-\d{2}$/.test(item.due)) return null;
  const fim = Date.parse(momento ? `${momento}:00-03:00` : `${item.due}T23:59:59-03:00`);
  const restante = fim - agora;
  if (!Number.isFinite(fim) || restante <= 0 || restante > JANELA_PRAZO_MOODLE_H * 60 * 60_000) return null;
  return { tipo: "faculdade", titulo: `Prazo do Moodle: ${item.name}`, texto: `${item.course} · vence ${brasilia(fim)} (horário de Brasília).`, chave: `moodle-prazo:${item.id}` };
}
