// npm test — roda num banco em memória.
import { test } from "node:test";
import assert from "node:assert/strict";

process.env.JARVIS_DB = ":memory:";
const { seedDemo } = await import("../scripts/demo.ts");
const data = await import("./data.ts");

test("custos do carro somam centavos exatos e não convertem ausência em zero", async () => {
  const { custoCentavos } = await import("./carro.ts");
  assert.equal(custoCentavos("R$ 1.234,56"), 123456);
  assert.equal(custoCentavos("1234.56"), 123456);
  assert.equal(custoCentavos("0.10")! + custoCentavos("0.20")!, 30);
  assert.equal(custoCentavos("0"), 0);
  assert.equal(custoCentavos(""), null);
  assert.equal(custoCentavos("sem dado"), null);
});

test("fechamento no mês anterior distribui compras entre X+1 e X+2", async () => {
  const { db, upsert } = await import("./db.ts");
  try {
    upsert("accounts", [{ id: "test-close", type: "CREDIT", due_date: "2026-11-05" }]);
    upsert("bills", [{ id: "test-close-bill", account_id: "test-close", due_date: "2026-11-05", close_date: "2026-10-28", total: 10.25 }]);
    upsert("transactions", [
      { id: "test-close-before", account_id: "test-close", date: "2026-10-10", amount: -10.25 },
      { id: "test-close-on", account_id: "test-close", date: "2026-10-28", amount: -3.15 },
      { id: "test-close-after", account_id: "test-close", date: "2026-10-29", amount: -20.5 },
    ]);
    const bills = data.cardBills("test-close");
    assert.deepEqual(bills.map((b) => [b.month, b.total]), [["2026-11", 10.25], ["2026-12", 23.65]]);
    assert.deepEqual(bills[0].txs.map((t) => t.id), ["test-close-before"]);
    assert.deepEqual(bills[1].txs.map((t) => t.id), ["test-close-after", "test-close-on"]);
  } finally {
    for (const table of ["transactions", "bills"]) db.prepare(`DELETE FROM ${table} WHERE account_id=?`).run("test-close");
    db.prepare("DELETE FROM accounts WHERE id=?").run("test-close");
  }
});

test("upsert vazio preserva compras, faturas e investimentos já sincronizados", async () => {
  const { db, upsert } = await import("./db.ts");
  try {
    upsert("accounts", [{ id: "test-clear", type: "CREDIT" }]);
    upsert("transactions", [{ id: "test-clear-tx", account_id: "test-clear", date: "2026-10-01", bill_month: "2026-10", amount: -12.34 }]);
    assert.equal(data.transactions({ account: "test-clear" }).length, 1);
    assert.equal(data.cardBills("test-clear").reduce((s, b) => s + b.total, 0), 12.34);
    upsert("transactions", [], ["DELETE FROM transactions WHERE account_id=?", "test-clear"]);
    assert.equal(data.transactions({ account: "test-clear" }).length, 1);
    assert.equal(data.cardBills("test-clear").reduce((s, b) => s + b.total, 0), 12.34);
    upsert("bills", [{ id: "test-clear-bill", account_id: "test-clear", due_date: "2026-10-10", total: 45.67 }]);
    upsert("bills", [], ["DELETE FROM bills WHERE account_id=?", "test-clear"]);
    assert.equal(db.prepare("SELECT total FROM bills WHERE id=?").get("test-clear-bill")?.total, 45.67);
    upsert("investments", [{ id: "test-clear-investment", item_id: "test-clear", balance: 98.76 }]);
    upsert("investments", [], ["DELETE FROM investments WHERE item_id=?", "test-clear"]);
    assert.equal(db.prepare("SELECT balance FROM investments WHERE id=?").get("test-clear-investment")?.balance, 98.76);
  } finally {
    db.prepare("DELETE FROM investments WHERE item_id=?").run("test-clear");
    db.prepare("DELETE FROM bills WHERE account_id=?").run("test-clear");
    db.prepare("DELETE FROM transactions WHERE account_id=?").run("test-clear");
    db.prepare("DELETE FROM accounts WHERE id=?").run("test-clear");
  }
});

test("sync repetido não duplica e só gasto real entra nas categorias", () => {
  seedDemo();
  seedDemo(); // mesmo id = substitui
  const month = data.months()[0];
  const cats = data.byCategory(month);
  const names = cats.map((c) => c.category);
  assert.ok(!names.includes("Pagamento de cartão"), "fatura paga não é gasto");
  assert.ok(!names.includes("Investimentos"), "aplicação não é gasto");
  assert.ok(!names.includes("Transferência - Mesma instituição"), "cofrinho não é gasto");
  assert.deepEqual(data.cofrinhoNames(), ["Carro"]);
  assert.equal(cats.find((c) => c.category === "Streaming")?.total, 77.8);
  assert.equal(data.transactions({ month }).length, 12);

  const t = data.totals();
  const due = data.cardBills("demo-card").filter((b) => b.status !== "Paga" && b.status !== "Futura").reduce((s, b) => s + b.total, 0);
  assert.ok(due > 0 && Math.abs(t.net - (4820.55 + 19700 - due)) < 0.01, "patrimônio desconta só a fatura atual");
  assert.equal(data.installments()[0].n_left, 4); // parcela 6 de 10 no mês atual
  assert.ok(data.recurring().some((r) => r.description === "Netflix"));
  assert.match(data.summaryForAI(), /Streaming/);

  const bills = data.cardBills("demo-card");
  assert.equal(bills.filter((b) => b.status === "Aberta").length, 1, "uma fatura aberta");
  const order = bills.map((b) => b.status).join(",");
  assert.match(order, /^((Paga|Vencida|Fechada),)*Aberta(,Futura)*$/, order);
});

test("empréstimo não é renda, estorno abate gasto, parcela renomeada é uma compra só", async () => {
  const { upsert } = await import("./db.ts");
  const m = new Date().toLocaleDateString("sv-SE").slice(0, 7);
  const before = data.monthly(1)[0];
  const tx = (id: string, account_id: string, day: string, description: string, amount: number, category: string, category_raw: string, i?: [number, number]) =>
    ({ id, account_id, date: `${day}`, description, amount, category, category_raw, installment: i?.[0] ?? null, total_installments: i?.[1] ?? null, bill_id: null });
  const next = (k: number) => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() + k); return d.toLocaleDateString("sv-SE").slice(0, 7) + "-02"; };
  upsert("transactions", [
    tx("t-loan", "demo-cc", `${m}-01`, "Depósito do Empréstimo", 500, "Empréstimos", "Loans and financing"),
    tx("t-refund", "demo-card", `${m}-01`, "Estorno Academia", 119.9, "Saúde", "Gyms and fitness centers"),
    tx("t-p1", "demo-card", `${m}-01`, "MERCADOLIVRE*MERCADOLIVRE", -22.53, "Compras", "Online shopping", [1, 3]),
    tx("t-p2", "demo-card", next(1), "MERCADOLIVRE*MERC", -22.52, "Compras", "Online shopping", [2, 3]),
    tx("t-p3", "demo-card", next(2), "MERCADOLIVRE*MERC", -22.52, "Compras", "Online shopping", [3, 3]),
  ]);
  const after = data.monthly(1)[0];
  assert.equal(after.income, before.income, "empréstimo fora das entradas");
  assert.ok(Math.abs(after.spent - (before.spent - 119.9 + 22.53)) < 0.01, "estorno abate o gasto");
  assert.ok(!data.byCategory(m).some((c) => c.category === "Saúde"), "academia estornada some da categoria");
  const ml = data.installments().filter((i) => i.description.startsWith("MERCADOLIVRE"));
  assert.equal(ml.length, 1);
  assert.equal(ml[0].n_left, 2);
  assert.ok(!data.recurring().some((r) => r.description.startsWith("MERCADOLIVRE")), "parcela não é assinatura");
});
