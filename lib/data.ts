import { db } from "./db.ts";
import { brl, localDay, thisMonth } from "./format.ts";

// Dinheiro que só muda de bolso (pagar a fatura, transferir pra si, aplicar, guardar no cofrinho) não é gasto nem renda.
// ponytail: filtro por categoria da Pluggy + textos de cofrinho do Mercado Pago; se aparecer gasto falso, ajustar aqui.
const COFRINHO = /^(?:Dinheiro (?:reservado|retirado)|Reserva (?:programada|por gastos)) (.+)$/;
const REAL = `NOT (lower(coalesce(category_raw,'')) LIKE '%same person%'
  OR lower(coalesce(category_raw,'')) LIKE '%internal%'
  OR lower(coalesce(category_raw,'')) LIKE '%credit card payment%'
  OR lower(coalesce(category_raw,'')) LIKE '%investment%'
  OR description LIKE 'Pagamento%Cartão de crédito%'
  OR description LIKE 'Dinheiro reservado %' OR description LIKE 'Dinheiro retirado %'
  OR description LIKE 'Reserva programada %' OR description LIKE 'Reserva por gastos %'
  OR (amount > 0 AND lower(coalesce(category_raw,'')) LIKE '%loan%'))`;
// Empréstimo que cai na conta é dívida, não renda (a linha acima). Crédito no cartão que não é pagamento
// de fatura é estorno/cashback: abate o gasto em vez de virar entrada.
const CARD = "account_id IN (SELECT id FROM accounts WHERE type='CREDIT')";

// node:sqlite devolve objetos sem prototype; o React não serializa isso pros client components.
const all = <T>(sql: string, ...p: (string | number)[]) => db.prepare(sql).all(...p).map((r) => ({ ...r })) as T[];

export type Account = {
  id: string; type: "BANK" | "CREDIT"; subtype: string; name: string; number: string;
  balance: number; credit_limit: number | null; available_limit: number | null; due_date: string | null;
};
export const accounts = () => all<Account>("SELECT * FROM accounts ORDER BY type, balance DESC");

export function totals() {
  const r = db.prepare(`SELECT
    (SELECT coalesce(sum(balance),0) FROM accounts WHERE type='BANK') AS bank,
    (SELECT coalesce(sum(balance),0) FROM investments) AS invested,
    -- Hora em que a Pluggy buscou no banco (items); sem item (demo), a hora do sync.
    coalesce((SELECT max(updated_at) FROM items), (SELECT max(updated_at) FROM accounts)) AS updated`).get() as {
    bank: number; invested: number; updated: string | null;
  };
  // Cartão pesa só o que vence agora (aberta + fechada não paga). Parcela futura não é dívida deste mês.
  const card = accounts().filter((a) => a.type === "CREDIT")
    .flatMap((a) => cardBills(a.id)).filter((b) => b.status !== "Paga" && b.status !== "Futura")
    .reduce((s, b) => s + b.total, 0);
  return { ...r, card, net: r.bank + r.invested - card };
}

export const months = (type?: "BANK") =>
  all<{ m: string }>(`SELECT DISTINCT substr(date,1,7) m FROM transactions
    ${type ? "WHERE account_id IN (SELECT id FROM accounts WHERE type=?)" : ""} ORDER BY m DESC`, ...(type ? [type] : [])).map((r) => r.m);

export const monthly = (n = 12) =>
  all<{ m: string; income: number; spent: number }>(
    `SELECT substr(date,1,7) m,
       round(sum(CASE WHEN amount>0 AND NOT ${CARD} THEN amount ELSE 0 END),2) income,
       round(-sum(CASE WHEN amount<0 OR ${CARD} THEN amount ELSE 0 END),2) spent
     FROM transactions WHERE ${REAL} AND substr(date,1,7) <= ? GROUP BY m ORDER BY m DESC LIMIT ?`, thisMonth(), n,
  ).reverse();

export const byCategory = (month: string) =>
  all<{ category: string; total: number; n: number }>(
    `SELECT category, round(-sum(amount),2) total, count(*) n FROM transactions
     WHERE (amount<0 OR ${CARD}) AND ${REAL} AND date LIKE ? GROUP BY category HAVING total > 0 ORDER BY total DESC`, month + "%",
  );

export type Tx = { id: string; date: string; description: string; amount: number; category: string; account: string };
export function transactions(f: { month?: string; account?: string; category?: string; type?: "BANK" }) {
  const where = ["1=1"], p: string[] = [];
  const add = (sql: string, v?: string) => v && (where.push(sql), p.push(v));
  add("t.date LIKE ?", f.month && f.month + "%");
  add("t.account_id = ?", f.account);
  add("a.type = ?", f.type);
  add("t.category = ?", f.category);
  return all<Tx>(
    `SELECT t.id, t.date, t.description, t.amount, t.category, a.name account
     FROM transactions t LEFT JOIN accounts a ON a.id=t.account_id
     WHERE ${where.join(" AND ")} ORDER BY t.date DESC, t.id LIMIT 1000`, ...p,
  );
}

export const categories = () => all<{ c: string }>("SELECT DISTINCT category c FROM transactions ORDER BY c").map((r) => r.c);

const addMonth = (m: string, k: number) => {
  const d = new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + k, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};
const onDay = (m: string, day: number) => {
  const last = new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0).getDate();
  return `${m}-${String(Math.min(day, last)).padStart(2, "0")}`;
};

export type BillTx = { id: string; date: string; description: string; amount: number; installment: number | null; total_installments: number | null };
export type Bill = { month: string; total: number; due: string; close: string; status: "Paga" | "Vencida" | "Fechada" | "Aberta" | "Futura"; txs: BillTx[] };

// Faturas mês a mês, como o app do banco: fechadas (oficiais), a aberta e as futuras (parcelas).
export function cardBills(accountId: string): Bill[] {
  const official = all<{ due_date: string; close_date: string | null; total: number }>(
    "SELECT due_date, close_date, total FROM bills WHERE account_id=? ORDER BY due_date DESC", accountId);
  // Dia de fechamento/vencimento vem da última fatura oficial; sem ela, chuta 7 dias antes do vencimento.
  const ref = official[0];
  const dueDay = Number((ref?.due_date ?? accounts().find((a) => a.id === accountId)?.due_date ?? "--10").slice(8, 10)) || 10;
  const closeDay = ref?.close_date ? Number(ref.close_date.slice(8, 10)) : Math.max(1, dueDay - 7);
  const closesPrevMonth = closeDay > dueDay;
  const closeOf = (m: string) => onDay(closesPrevMonth ? addMonth(m, -1) : m, closeDay);

  const txs = all<BillTx & { bill_month: string | null; category_raw: string | null }>(
    `SELECT id, date, description, amount, installment, total_installments, bill_month, category_raw
     FROM transactions WHERE account_id=? ORDER BY date DESC`, accountId);
  const byMonth = new Map<string, BillTx[]>();
  for (const t of txs) {
    // Pagamento da fatura anterior não é item da fatura.
    if ((t.category_raw ?? "").toLowerCase().includes("credit card payment")) continue;
    let m = t.bill_month ?? t.date.slice(0, 7);
    if (!t.bill_month) {
      // Fechamento no mês anterior pode levar a compra até a fatura X+2.
      for (let k = 0; k < 2 && t.date.slice(0, 10) >= closeOf(m); k++) m = addMonth(m, 1);
    }
    byMonth.set(m, [...(byMonth.get(m) ?? []), t]);
  }

  // Pagamentos: "Pagamento recebido" no cartão ou "Pagamento de fatura" saindo da conta (o lado da conta chega antes).
  // ponytail: o lado da conta não diz qual cartão; com mais de um cartão, o pagamento conta para todos.
  const card = all<{ date: string; v: number }>(
    "SELECT date, amount v FROM transactions WHERE account_id=? AND amount>0 AND lower(coalesce(category_raw,'')) LIKE '%credit card payment%'", accountId);
  const bank = all<{ date: string; v: number }>(
    `SELECT t.date, -t.amount v FROM transactions t JOIN accounts a ON a.id=t.account_id
     WHERE a.type='BANK' AND t.amount<0 AND t.description LIKE 'Pagamento%Cartão de crédito%'`);
  const paidBetween = (from: string, to: string) => {
    const sum = (xs: { date: string; v: number }[]) => xs.filter((x) => x.date >= from && x.date < to).reduce((s, x) => s + x.v, 0);
    return Math.max(sum(card), sum(bank));
  };

  const today = localDay();
  const months = [...new Set([...official.map((b) => b.due_date.slice(0, 7)), ...byMonth.keys()])].sort();
  let openTaken = false;
  return months.map((m) => {
    const o = official.find((b) => b.due_date.startsWith(m));
    const close = o?.close_date ?? closeOf(m);
    const items = byMonth.get(m) ?? [];
    const total = o ? o.total : Math.round(-items.reduce((s, t) => s + t.amount, 0) * 100) / 100;
    const due = o?.due_date ?? onDay(m, dueDay);
    const status = today >= close
      ? (paidBetween(close, closeOf(addMonth(m, 1))) >= total - 0.01 ? "Paga" : today > due ? "Vencida" : "Fechada")
      : openTaken ? "Futura" : ((openTaken = true), "Aberta");
    return { month: m, close, status, txs: items, due, total };
  });
}

// Parcelas que ainda vão cair. Alguns bancos já mandam as parcelas futuras lançadas, outros só a do mês:
// em ambos os casos, faltam = total − última parcela já ocorrida.
export const installments = () =>
  all<{ description: string; account: string; value: number; n_left: number; remaining: number }>(
    `SELECT description, account, value, n_left, round(value * n_left, 2) remaining FROM (
       SELECT min(t.description) description, a.name account, round(-min(t.amount), 2) value,
         t.total_installments - coalesce(max(CASE WHEN t.date <= ? THEN t.installment END), min(t.installment) - 1) n_left
       FROM transactions t JOIN accounts a ON a.id=t.account_id
       WHERE t.total_installments > 1 AND t.amount < 0
       -- ponytail: compra = começo do nome + nº de parcelas + valor em reais. O banco encurta o nome depois da 1ª
       -- parcela (MERCADOLIVRE*MERCADOLIVRE → MERCADOLIVRE*MERC) e joga o centavo que sobra nela (22,53 x 22,52).
       GROUP BY t.account_id, substr(t.description,1,10), t.total_installments, round(-t.amount)
     ) WHERE n_left > 0 ORDER BY remaining DESC`, localDay(),
  );

// Nomes dos cofrinhos que aparecem no extrato. O saldo deles não vem pelo Open Finance, você informa à mão.
export const cofrinhoNames = () =>
  [...new Set(all<{ description: string }>("SELECT DISTINCT description FROM transactions")
    .map((t) => COFRINHO.exec(t.description)?.[1]).filter((n): n is string => !!n))].sort();

export const investments = () =>
  all<{ id: string; type: string; subtype: string | null; name: string; balance: number; profit: number | null }>(
    "SELECT * FROM investments ORDER BY balance DESC",
  );

// Recorrências: mesma descrição cobrada em 3+ meses diferentes (assinaturas, contas fixas). Parcela não é assinatura.
export const recurring = () =>
  all<{ description: string; months: number; avg: number }>(
    `SELECT description, count(DISTINCT substr(date,1,7)) months, round(-avg(amount),2) avg
     FROM transactions WHERE amount<0 AND ${REAL} AND coalesce(total_installments,0) <= 1
     GROUP BY description HAVING months >= 3 ORDER BY avg DESC LIMIT 25`,
  );

// Resumo em texto que vai pro modelo local: só agregados, nunca o extrato bruto.
export function summaryForAI() {
  const t = totals();
  const ms = monthly(6);
  const [last, prev] = months().filter((m) => m <= thisMonth());
  const lines = [
    `Saldo em contas: ${brl(t.bank)} | Investido: ${brl(t.invested)} | Fatura do cartão a pagar: ${brl(t.card)} | Patrimônio líquido: ${brl(t.net)}`,
    "Entradas x saídas por mês:",
    ...ms.map((m) => `- ${m.m}: entrou ${brl(m.income)}, saiu ${brl(m.spent)}, sobra ${brl(m.income - m.spent)}`),
  ];
  for (const m of [last, prev].filter(Boolean)) {
    lines.push(`Gastos por categoria em ${m}:`, ...byCategory(m).slice(0, 12).map((c) => `- ${c.category}: ${brl(c.total)} (${c.n}x)`));
  }
  const rec = recurring();
  if (rec.length) lines.push("Cobranças recorrentes (3+ meses):", ...rec.map((r) => `- ${r.description}: ~${brl(r.avg)} (${r.months} meses)`));
  const inst = installments();
  if (inst.length) lines.push("Parcelas a vencer:", ...inst.slice(0, 10).map((i) => `- ${i.description}: ${i.n_left}x de ${brl(i.value)}`));
  const inv = investments();
  if (inv.length) lines.push("Investimentos:", ...inv.slice(0, 15).map((i) => `- ${i.name} (${i.type}): ${brl(i.balance)}`));
  return lines.join("\n");
}
