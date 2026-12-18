// Dados fictícios pra ver o painel sem Pluggy: `npm run demo`. Apaga com `rm -r data/`.
import { upsert } from "../lib/db.ts";

export function seedDemo() {
  const now = new Date();
  const d = (monthsAgo: number, dayOfMonth: number) =>
    new Date(now.getFullYear(), now.getMonth() - monthsAgo, dayOfMonth).toISOString().slice(0, 10);

  upsert("accounts", [
    { id: "demo-cc", item_id: "demo", type: "BANK", subtype: "CHECKING_ACCOUNT", name: "Conta Corrente Demo", number: "0001", balance: 4820.55, updated_at: now.toISOString() },
    { id: "demo-card", item_id: "demo", type: "CREDIT", subtype: "CREDIT_CARD", name: "Cartão Demo", number: "**** 4242", balance: 2310.4, credit_limit: 8000, available_limit: 5689.6, due_date: d(-1, 10), updated_at: now.toISOString() },
  ]);

  const tx: Record<string, string | number | null>[] = [];
  const add = (acc: string, m: number, day: number, description: string, amount: number, category: string, raw = category, inst?: [number, number]) =>
    tx.push({ id: `demo-${tx.length}`, account_id: acc, date: d(m, day), description, amount, category, category_raw: raw, installment: inst?.[0] ?? null, total_installments: inst?.[1] ?? null, bill_id: null });

  for (let m = 0; m < 6; m++) {
    add("demo-cc", m, 5, "Salário", 6500, "Salário", "Salary");
    add("demo-cc", m, 6, "Aluguel", -1800, "Moradia", "Housing");
    add("demo-cc", m, 8, "Pagamento fatura", -2100, "Pagamento de cartão", "Credit card payment");
    add("demo-cc", m, 9, "Aplicação CDB", -500, "Investimentos", "Investments");
    add("demo-card", m, 3, "Netflix", -55.9, "Streaming", "Video streaming");
    add("demo-card", m, 4, "Spotify", -21.9, "Streaming", "Music streaming");
    add("demo-card", m, 12, "Academia", -119.9, "Saúde", "Gyms and fitness centers");
    add("demo-card", m, 15, "Supermercado", -(600 + m * 37), "Mercado", "Groceries");
    add("demo-card", m, 18, "iFood", -(280 + (m % 3) * 90), "Delivery", "Food delivery");
    add("demo-card", m, 22, "Uber", -(140 + m * 11), "Transporte", "Taxi and ride-hailing");
    add("demo-cc", m, 7, "Dinheiro reservado Carro", -300, "Transferência - Mesma instituição", "Transfer - Internal");
    add("demo-card", m, 1, "Notebook 10x", -450, "Eletrônicos", "Electronics", [6 - m, 10]);
  }
  upsert("transactions", tx);

  upsert("bills", [0, 1, 2].map((m) => ({ id: `demo-bill-${m}`, account_id: "demo-card", due_date: d(m - 1, 10), total: 2100 + m * 80 })));
  upsert("investments", [
    { id: "demo-inv-1", item_id: "demo", type: "FIXED_INCOME", subtype: "CDB", name: "CDB 110% CDI", balance: 12500, profit: 980, date: d(0, 1) },
    { id: "demo-inv-2", item_id: "demo", type: "MUTUAL_FUND", subtype: "MULTIMARKET_FUND", name: "Fundo Multimercado", balance: 4300, profit: 210, date: d(0, 1) },
    { id: "demo-inv-3", item_id: "demo", type: "EQUITY", subtype: "STOCK", name: "Ações", balance: 2900, profit: -120, date: d(0, 1) },
  ]);
}

if (import.meta.main) {
  seedDemo();
  console.log("Dados de demonstração gravados em data/jarvis.db");
}
