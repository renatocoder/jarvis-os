// Quarentena de testes instáveis (funções puras; o gate.ts as usa e o flow.ts grava o arquivo fora da jaula).
// quarentena.json: { "lib/x.test.ts": { desde, motivo } }
export type Quarentena = Record<string, { desde: string; motivo: string }>;

const CAMINHO = /([\w@./-]+\.test\.[mc]?[tj]s)/;
// Arquivos de teste que falharam, lidos da saída do node --test (reporter spec ou tap).
export function arquivosFalhos(saida: string): string[] {
  const achados = new Set<string>();
  for (const l of saida.split("\n")) {
    const m = CAMINHO.exec(l);
    if (m && (/^\s*(not ok|✖)/.test(l) || /\.test\.[mc]?[tj]s:\d+(:\d+)?\s*$/.test(l))) achados.add(m[1]);
  }
  return [...achados];
}

const naQuarentena = (arq: string, q: Quarentena) => Object.keys(q).some((k) => arq === k || arq.endsWith(`/${k}`));

// null indica que ainda não houve repetição: só a quarentena pode aprovar a primeira rodada.
export function decidirRepeticao(falhas1: string[], falhas2: string[] | null, q: Quarentena): { ok: boolean; registrar: string[] } {
  if (falhas2 === null) return { ok: falhas1.length > 0 && falhas1.every((f) => naQuarentena(f, q)), registrar: [] };
  if (falhas2.some((f) => !naQuarentena(f, q))) return { ok: false, registrar: [] };
  return { ok: true, registrar: falhas1.filter((f) => !falhas2.includes(f)) };
}

// Falha só de testes em quarentena passa com aviso; qualquer outra falha (ou falha sem arquivo identificado) reprova.
export function aplicarQuarentena(saida: string, q: Quarentena): { ok: boolean; aviso?: string } {
  const falhos = arquivosFalhos(saida);
  if (!decidirRepeticao(falhos, null, q).ok) return { ok: false };
  return { ok: true, aviso: `QUARENTENA: falha só em teste instável conhecido (${falhos.join(", ")})` };
}
