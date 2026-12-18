// Escolha por folga de cota; na mesma faixa de dez pontos, preserva o balanceamento por tarefas.
export type Dev = "claude" | "codex";
export type Fornecedor = Dev | "gemini";
export type Cota = { h5?: number; d7?: number }; // % usado; undefined = sem leitura
type Por<T> = Record<Dev, T>;

export function folga(c: Cota): number {
  if (c.h5 !== undefined && c.d7 !== undefined) return 0.4 * (100 - c.h5) + 0.6 * (100 - c.d7);
  if (c.h5 !== undefined) return 100 - c.h5;
  if (c.d7 !== undefined) return 100 - c.d7;
  return 50;
}

// Sem margem de propósito (pedido do usuário): usa quase tudo; o 429 real ainda para e troca de dev.
export const LIMITE_PCT = 99;
const janelaEmLimite = (c: Cota): string | null => c.h5 !== undefined && c.h5 >= LIMITE_PCT ? `5h ${c.h5}%`
  : c.d7 !== undefined && c.d7 >= LIMITE_PCT ? `7d ${c.d7}%` : null;
const faixa = (c: Cota) => Math.floor(folga(c) / 10);
const razaoFolga = (a: Cota, b: Cota) => folga(a) === folga(b) ? "empate" : `folga ${Math.round(folga(a))} vs ${Math.round(folga(b))}`;

export function avisoSoCodex(soCodex: boolean, claude: Cota): string | null {
  return soCodex && claude.h5 !== undefined && claude.d7 !== undefined && claude.h5 < 50 && claude.d7 < 50
    ? `so-codex ligado e Claude com folga (5h ${claude.h5}%, 7d ${claude.d7}%)` : null;
}

export function bloqueioRecente(o: { agora: number; marcadoEm?: number; cota: Cota; lidaEm?: number }): boolean {
  if (o.marcadoEm === undefined || !Number.isFinite(o.marcadoEm) || o.agora - o.marcadoEm >= 5 * 36e5) return false;
  const comLeitura = o.cota.h5 !== undefined || o.cota.d7 !== undefined;
  return !(comLeitura && o.lidaEm !== undefined && o.lidaEm > o.marcadoEm && !janelaEmLimite(o.cota));
}

export const revisorDe = (dev: Dev): Dev => (dev === "claude" ? "codex" : "claude");

export function devAposLimite(dev: Dev, outro: { emLimite: boolean; vivas: number; paralelo: number; worktreeLimpa: boolean }): Dev | null {
  return !outro.emLimite && outro.vivas < outro.paralelo && outro.worktreeLimpa ? revisorDe(dev) : null;
}

export function escolherDev(o: { vivas: Por<number>; dia: Por<number>; emLimite: Por<boolean>; paralelo: number; cota: Por<Cota> }): { dev: Dev | null; razao: string } {
  const livres = (["codex", "claude"] as Dev[]).filter((d) => !o.emLimite[d] && o.vivas[d] < o.paralelo && !janelaEmLimite(o.cota[d]));
  // sort é estável: em empate total sobra a ordem acima (codex primeiro)
  livres.sort((a, b) => faixa(o.cota[b]) - faixa(o.cota[a]) || o.vivas[a] - o.vivas[b] || o.dia[a] - o.dia[b]);
  const dev = livres[0];
  if (!dev) return { dev: null, razao: janelaEmLimite(o.cota.claude) && janelaEmLimite(o.cota.codex) ? `todos >=${LIMITE_PCT}%` : "ocupados ou no limite" };
  const outro = revisorDe(dev), janela = janelaEmLimite(o.cota[outro]);
  const motivo = janela ? `${outro} ${janela}` : o.emLimite[outro] ? `${outro} em limite`
    : o.vivas[outro] >= o.paralelo ? `${outro} ocupado` : faixa(o.cota[dev]) === faixa(o.cota[outro]) ? "empate" : razaoFolga(o.cota[dev], o.cota[outro]);
  return { dev, razao: `${dev}: ${motivo}` };
}

export function escolherLeitor(o: { cota: Record<Fornecedor, Cota> }): { quem: Fornecedor | null; razao: string } {
  // Gemini primeiro no empate: só recebe o pedido para pesquisar fontes públicas, nunca o repositório.
  const livres = (["gemini", "codex", "claude"] as Fornecedor[]).filter((f) => !janelaEmLimite(o.cota[f]));
  livres.sort((a, b) => folga(o.cota[b]) - folga(o.cota[a]));
  const quem = livres[0], outro = livres[1];
  if (!quem) return { quem: null, razao: `todos >=${LIMITE_PCT}%` };
  return { quem, razao: `${quem}: ${outro ? razaoFolga(o.cota[quem], o.cota[outro]) : "único com folga"}` };
}
