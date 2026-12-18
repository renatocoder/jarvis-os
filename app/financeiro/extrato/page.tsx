import { connection } from "next/server";
import { accounts, categories, months, transactions, type Tx } from "@/lib/data";
import Link from "next/link";
import { brl, localDay, monthLabel, thisMonth } from "@/lib/format";
import { AutoForm } from "@/components/Client";
import { Money, Title } from "@/components/ui";

const one = (v: string | string[] | undefined) => (typeof v === "string" && v ? v : undefined);
const dayLabel = (d: string) => {
  const today = localDay();
  const yesterday = localDay(new Date(Date.now() - 864e5));
  if (d === today) return "Hoje";
  if (d === yesterday) return "Ontem";
  return new Date(`${d}T12:00:00`).toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "short" });
};

// Extrato da conta, como no app do banco: por dia. Compras do cartão ficam na fatura.
// ponytail: sem "saldo do dia" — refazer o saldo a partir do atual deu negativo numa conta pré-paga (falta
// lançamento no Open Finance). Voltar se algum banco mandar o saldo histórico.
export default async function Extrato({ searchParams }: PageProps<"/financeiro/extrato">) {
  await connection();
  const sp = await searchParams;
  const ms = months("BANK").filter((m) => m <= thisMonth());
  const banks = accounts().filter((a) => a.type === "BANK");
  const category = one(sp.categoria);
  // Vindo do gráfico de categorias: mostra conta e cartão juntos, que é o que somou o gasto.
  const f = { month: one(sp.mes) ?? ms[0], account: one(sp.conta), category, type: category ? undefined : ("BANK" as const) };
  const txs = transactions(f);
  const inSum = txs.filter((t) => t.amount > 0).reduce((s, t) => s + t.amount, 0);
  const outSum = txs.filter((t) => t.amount < 0).reduce((s, t) => s + t.amount, 0);

  const days = new Map<string, Tx[]>();
  for (const t of txs) days.set(t.date, [...(days.get(t.date) ?? []), t]);

  const balance = banks.filter((a) => !f.account || a.id === f.account).reduce((s, a) => s + a.balance, 0);

  return (
    <>
      <Title>{category ? category : "Extrato"}</Title>
      {category ? (
        <p className="-mt-4 mb-6 text-sm text-muted md:-mt-6">
          Conta e cartão em {monthLabel(f.month)} · <Link href={`/financeiro/extrato?mes=${f.month}`} className="text-fg underline underline-offset-4">ver extrato completo</Link>
        </p>
      ) : (
        <section className="mb-8">
          <p className="text-sm text-muted">Saldo em conta</p>
          <p className="valor mt-1 text-4xl font-light tracking-tight text-ink md:text-5xl">{brl(balance)}</p>
        </section>
      )}

      <div className="mb-6 flex flex-wrap items-end justify-between gap-4 border-y border-line py-4">
        <AutoForm className="flex flex-wrap gap-2">
          <select name="mes" defaultValue={f.month} aria-label="Mês">
            {ms.map((m) => <option key={m} value={m}>{monthLabel(m)}</option>)}
          </select>
          {banks.length > 1 && (
            <select name="conta" defaultValue={f.account ?? ""} aria-label="Conta">
              <option value="">Todas as contas</option>
              {banks.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          )}
          <select name="categoria" defaultValue={f.category ?? ""} aria-label="Categoria">
            <option value="">Todas as categorias</option>
            {categories().map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <noscript><button className="btn-primary">Filtrar</button></noscript>
        </AutoForm>
        <dl className="flex gap-6 text-sm">
          <div><dt className="text-xs text-muted">Entradas</dt><dd><Money v={inSum} /></dd></div>
          <div><dt className="text-xs text-muted">Saídas</dt><dd><Money v={outSum} signed={false} /></dd></div>
        </dl>
      </div>

      <div className="space-y-6">
        {[...days].map(([d, list]) => (
          <section key={d}>
            <h2 className="mb-1 text-sm font-medium text-muted first-letter:uppercase">{dayLabel(d)}</h2>
            <ul className="divide-y divide-line">
              {list.map((t) => (
                <li key={t.id} className="flex items-center justify-between gap-4 py-3.5">
                  <div className="min-w-0">
                    <div className="truncate text-[15px]">{t.description}</div>
                    <div className="text-xs text-muted">{category ? t.account : t.category}</div>
                  </div>
                  <span className="shrink-0 whitespace-nowrap text-[15px]"><Money v={t.amount} /></span>
                </li>
              ))}
            </ul>
          </section>
        ))}
        {!txs.length && <p className="py-10 text-center text-muted">Nenhum lançamento neste mês.</p>}
      </div>
    </>
  );
}
