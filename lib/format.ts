export const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

export const monthLabel = (m: string) =>
  new Date(`${m}-15T12:00:00`).toLocaleDateString("pt-BR", { month: "short", year: "2-digit" }).replace(/\.? de /, "/");

// "há 3 min", "há 2 h", "ontem" — como os apps mostram a última atualização.
export const ago = (iso: string) => {
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60_000);
  if (min < 1) return "agora";
  if (min < 60) return `há ${min} min`;
  if (min < 24 * 60) return `há ${Math.round(min / 60)} h`;
  return new Date(iso).toLocaleDateString("pt-BR", { day: "2-digit", month: "short" });
};

export const dateLabel = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("pt-BR", { day: "2-digit", month: "short" });

const TYPES: Record<string, string> = {
  FIXED_INCOME: "Renda fixa", MUTUAL_FUND: "Fundos", EQUITY: "Ações", SECURITY: "Previdência",
  ETF: "ETFs", COE: "COE", OTHER: "Outros", COFRINHO: "Cofrinhos",
};
export const invType = (t: string) => TYPES[t] ?? t;

// Categorias nos tokens de dados --c-g1…g10 (AA nos dois temas); passou de 10, repete.
export const color = (i: number) => `var(--c-g${(i % 10) + 1})`;

// Mês corrente no fuso local (YYYY-MM). Parcelas do cartão criam meses futuros no extrato.
export const localDay = (date: Date | string = new Date()) => new Date(date).toLocaleDateString("sv-SE", { timeZone: "America/Sao_Paulo" });
export const thisMonth = () => localDay().slice(0, 7);

// "2026-10-24T23:59" → "24/10 23:59"; quando abre/fecha uma atividade do Moodle.
export const dt = (v: string) => `${v.slice(8, 10)}/${v.slice(5, 7)} ${v.slice(11, 16)}`;
// Linha "abre 20/10 08:00 · fecha 24/10 23:59 · aceita até 26/10 23:59" (abre só aparece se ainda não abriu).
export const openClose = (t: { opens: string | null; closes: string | null; cutoff: string | null }, now = new Date().toLocaleString("sv-SE", { timeZone: "America/Sao_Paulo" }).slice(0, 16).replace(" ", "T")) =>
  [t.opens && t.opens > now && `abre ${dt(t.opens)}`, t.closes && `fecha ${dt(t.closes)}`, t.cutoff && `aceita até ${dt(t.cutoff)}`].filter(Boolean).join(" · ");
