import { PluggyClient } from "pluggy-sdk";
import { db, upsert } from "./db.ts";
import { localDay } from "./format.ts";

// Normaliza a previsão da origem antes de persistir o mês da fatura.
export function forecastBillMonth(forecast: string | null | undefined, mapped: string | undefined): string | null {
  return forecast && /^\d{4}-\d{2}/.test(forecast) ? forecast.slice(0, 7) : mapped ?? null;
}

export const bankUpdatedAt = () =>
  (db.prepare("SELECT max(updated_at) v FROM items").get() as { v: string | null }).v;

// Faturas e vencimentos vêm como data pura (00:00Z): o dia é o do UTC.
const day = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString().slice(0, 10) : null);

function pluggy() {
  const { PLUGGY_CLIENT_ID, PLUGGY_CLIENT_SECRET, PLUGGY_ITEM_IDS } = process.env;
  if (!PLUGGY_CLIENT_ID || !PLUGGY_CLIENT_SECRET || !PLUGGY_ITEM_IDS)
    throw new Error("Configure PLUGGY_CLIENT_ID, PLUGGY_CLIENT_SECRET e PLUGGY_ITEM_IDS no .env.local");
  return { client: new PluggyClient({ clientId: PLUGGY_CLIENT_ID, clientSecret: PLUGGY_CLIENT_SECRET }), PLUGGY_ITEM_IDS };
}

// Checagem leve: só pergunta à Pluggy quando ela buscou no banco (sem baixar extrato).
export async function remoteUpdatedAt() {
  const { client, PLUGGY_ITEM_IDS } = pluggy();
  const items = await Promise.all(PLUGGY_ITEM_IDS.split(",").map((s) => s.trim()).filter(Boolean).map((id) => client.fetchItem(id)));
  return items.map((i) => new Date(i.lastUpdatedAt ?? i.updatedAt).toISOString()).sort().at(-1) ?? null;
}

// Puxa tudo dos itens configurados e grava no SQLite. Só leitura na Pluggy.
export async function sync() {
  const { client, PLUGGY_ITEM_IDS } = pluggy();
  const cats = await client.fetchCategories();
  // A API devolve descriptionTranslated (pt-BR), o tipo do SDK é que não declara.
  const catName = new Map(
    cats.results.map((c) => [c.id, (c as { descriptionTranslated?: string }).descriptionTranslated ?? c.description]),
  );
  const since = day(new Date(Date.now() - 365 * 864e5))!; // Open Finance libera ~12 meses
  for (const t of ["accounts", "transactions", "bills", "investments"]) db.exec(`DELETE FROM ${t} WHERE id LIKE 'demo-%'`);
  const count = { accounts: 0, transactions: 0, bills: 0, investments: 0 };

  for (const itemId of PLUGGY_ITEM_IDS.split(",").map((s) => s.trim()).filter(Boolean)) {
    // Quando a Pluggy buscou no banco de verdade (o item do Meu Pluggy só atualiza pelo site ou 1x/dia).
    const item = await client.fetchItem(itemId);
    upsert("items", [{ id: itemId, updated_at: new Date(item.lastUpdatedAt ?? item.updatedAt).toISOString(), status: item.executionStatus ?? item.status }]);
    const accounts = (await client.fetchAccounts(itemId)).results;
    upsert(
      "accounts",
      accounts.map((a) => ({
        id: a.id, item_id: itemId, type: a.type, subtype: a.subtype,
        name: a.marketingName ?? a.name, number: a.number, balance: a.balance,
        credit_limit: a.creditData?.creditLimit ?? null,
        available_limit: a.creditData?.availableCreditLimit ?? null,
        due_date: day(a.creditData?.balanceDueDate), updated_at: new Date().toISOString(),
      })),
    );
    count.accounts += accounts.length;

    for (const a of accounts) {
      // Faturas antes das transações: o billId da compra vira o mês da fatura.
      const billMonth = new Map<string, string>();
      if (a.type === "CREDIT") {
        const bills = (await client.fetchCreditCardBills(a.id, { pageSize: 500 })).results;
        upsert("bills", bills.map((b) => ({
          id: b.id, account_id: a.id, due_date: day(b.dueDate), close_date: day(b.billClosingDate), total: b.totalAmount,
        })), ["DELETE FROM bills WHERE account_id = ?", a.id]);
        for (const b of bills) billMonth.set(b.id, day(b.dueDate)!.slice(0, 7));
        count.bills += bills.length;
      }

      const txs = await client.fetchAllTransactions(a.id, { dateFrom: since });
      upsert(
        "transactions",
        txs.map((t) => ({
          // Transações vêm com hora em UTC (conta: hora real; cartão: meia-noite de Brasília = 03:00Z).
          // Pix às 22h de Brasília já é o dia seguinte em UTC, então o dia é o de Brasília.
          id: t.id, account_id: a.id, date: localDay(t.date), description: t.description,
          // O sinal de amount muda entre conta e cartão; type é o que vale.
          amount: t.type === "DEBIT" ? -Math.abs(t.amount) : Math.abs(t.amount),
          category: (t.categoryId && catName.get(t.categoryId)) ?? t.category ?? "Sem categoria",
          category_raw: t.category,
          installment: t.creditCardMetadata?.installmentNumber ?? null,
          total_installments: t.creditCardMetadata?.totalInstallments ?? null,
          bill_id: t.creditCardMetadata?.billId ?? null,
          // Mês (YYYY-MM) da fatura em que a compra cai, como o banco mostra.
          bill_month: a.type !== "CREDIT" ? null
            : forecastBillMonth((t.creditCardMetadata as { billForecastDate?: string } | null)?.billForecastDate,
              billMonth.get(t.creditCardMetadata?.billId ?? "")),
        })),
        // Pendente que vira lançada pode mudar de id; e o que o banco cancelou some. Antes de `since` fica o histórico.
        ["DELETE FROM transactions WHERE account_id = ? AND date > ?", a.id, since],
      );
      count.transactions += txs.length;
    }

    const inv = (await client.fetchInvestments(itemId, undefined, { pageSize: 500 })).results;
    upsert(
      "investments",
      inv.map((i) => ({
        id: i.id, item_id: itemId, type: i.type, subtype: i.subtype, name: i.name,
        balance: i.balance, profit: i.amountProfit, date: day(i.date),
      })),
      ["DELETE FROM investments WHERE item_id = ?", itemId], // cofrinhos manuais têm item_id 'manual'
    );
    count.investments += inv.length;
  }
  return { ...count, bankUpdatedAt: bankUpdatedAt() };
}
