import Link from "next/link";
import { connection } from "next/server";
import { accounts, byCategory, cardBills, investments, monthly, months, totals } from "@/lib/data";
import { ago, brl, color, dateLabel, monthLabel, thisMonth } from "@/lib/format";
import { Donut, MonthlyBars } from "@/components/Charts";
import { ScrollRow } from "@/components/Client";
import { Empty, Figure, Hero, Title } from "@/components/ui";

export default async function Financeiro({ searchParams }: PageProps<"/financeiro">) {
  await connection();
  const accs = accounts();
  if (!accs.length) return (<><Title>Dinheiro</Title><Empty /></>);

  const t = totals();
  const ms = months();
  const { mes } = await searchParams;
  const now = thisMonth();
  const month = typeof mes === "string" && ms.includes(mes) ? mes : (ms.find((m) => m <= now) ?? ms[0]);
  // 6 meses até hoje + os futuros (parcelas), do mais antigo pro mais novo.
  const chips = [...ms.filter((m) => m > now), ...ms.filter((m) => m <= now).slice(0, 6)].reverse();
  const cats = month ? byCategory(month) : [];
  const spent = cats.reduce((s, c) => s + c.total, 0);
  const top = cats.slice(0, 7);
  const donut = [...top.map((c) => ({ name: c.category, value: c.total })),
    ...(cats.length > 7 ? [{ name: "Outros", value: cats.slice(7).reduce((s, c) => s + c.total, 0) }] : [])];

  // Cartão aparece como no app do banco: pela fatura atual, não pelo limite usado (que inclui parcelas futuras).
  const bills = new Map(accs.filter((a) => a.type === "CREDIT").map((a) => [a.id, cardBills(a.id)]));
  const open = [...bills.values()].map((bs) => bs.find((b) => b.status === "Aberta")).filter((b) => !!b);
  const late = [...bills.values()].flatMap((bs) => bs.filter((b) => b.status === "Vencida"));
  const toPay = [...bills.values()].flatMap((bs) => bs.filter((b) => b.status === "Fechada"));
  const billSub = late.length ? `vencida em ${dateLabel(late[0].due)}`
    : toPay.length ? `fechada · vence ${dateLabel(toPay[0].due)}`
    : open.length ? `fecha ${dateLabel(open[0].close)} · vence ${dateLabel(open[0].due)}` : undefined;
  const billValue = late.length ? late.reduce((s, b) => s + b.total, 0)
    : toPay.length ? toPay.reduce((s, b) => s + b.total, 0) : open.reduce((s, b) => s + b.total, 0);
  const cofrinhos = investments().filter((i) => i.type === "COFRINHO").length;

  return (
    <>
      {/* Saldo em conta é o número da casa, como no app do banco. */}
      <Title>Dinheiro</Title>
      <section className="pt-2 md:pt-0">
        <p className="text-sm text-muted">Saldo em conta</p>
        <Hero className="valor mt-1 text-[2.75rem] leading-none text-ink md:text-6xl">{brl(t.bank)}</Hero>
        {t.updated && <p className="mt-3 text-xs text-muted">Banco atualizado {ago(t.updated)}</p>}
      </section>

      <div className="mt-8 grid grid-cols-2 gap-x-6 gap-y-6 border-y border-line py-6 md:mt-10 md:grid-cols-3">
        <Link href="/financeiro/cartoes" className="rounded-md transition-opacity hover:opacity-80">
          <Figure label={late.length ? "Fatura vencida" : toPay.length ? "Fatura a pagar" : "Fatura atual"} value={billValue} sub={billSub} alert={!!late.length} />
        </Link>
        <Link href="/financeiro/investimentos" className="rounded-md transition-opacity hover:opacity-80">
          <Figure label="Investido" value={t.invested} sub={cofrinhos ? `${cofrinhos} ${cofrinhos > 1 ? "cofrinhos" : "cofrinho"}` : "investimentos"} />
        </Link>
        <div className="col-span-2 md:col-span-1">
          <Figure label="Patrimônio líquido" value={t.net} sub="conta + investido − fatura" />
        </div>
      </div>

      <div className="mt-6 grid grid-cols-1 gap-4 lg:grid-cols-5">
        <section className="card lg:col-span-3">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <h2 className="section">Gastos por categoria</h2>
            <ScrollRow className="max-w-full">
              {chips.map((m) => (
                <Link key={m} href={`/financeiro?mes=${m}`} scroll={false} aria-current={m === month ? "page" : undefined} className="chip min-h-[var(--hit)]">
                  {monthLabel(m)}{m > now ? " ·" : ""}
                </Link>
              ))}
            </ScrollRow>
          </div>
          <div className="grid items-center gap-6 sm:grid-cols-[minmax(0,200px)_1fr]">
            <div className="relative mx-auto w-full max-w-[200px]">
              <Donut data={donut} />
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-xs text-muted">{month > now ? "previsto" : "total"}</span>
                <span className="valor font-medium">{brl(spent)}</span>
              </div>
            </div>
            <ul className="min-w-0 space-y-1 text-sm">
              {donut.map((c, i) => (
                <li key={c.name}>
                  <Link href={`/financeiro/extrato?mes=${month}&categoria=${encodeURIComponent(c.name)}`}
                    className="-mx-2 flex items-center gap-3 rounded-md px-2 py-1.5 transition-colors hover:bg-raised">
                    <span className="size-2 shrink-0 rounded-full" style={{ background: color(i) }} />
                    <span className="min-w-0 flex-1 truncate">{c.name}</span>
                    <span className="hidden w-10 text-right text-muted sm:inline">{spent ? Math.round((c.value / spent) * 100) : 0}%</span>
                    <span className="valor shrink-0 text-right">{brl(c.value)}</span>
                  </Link>
                </li>
              ))}
              {!donut.length && <li className="text-muted">Nenhum gasto neste mês.</li>}
            </ul>
          </div>
        </section>

        <section className="card lg:col-span-2">
          <h2 className="section mb-2">Contas</h2>
          <ul className="divide-y divide-line text-sm">
            {accs.map((a) => (
              <li key={a.id}>
                <Link href={a.type === "CREDIT" ? `/financeiro/cartoes?cartao=${a.id}` : "/financeiro/extrato"} className="flex items-center justify-between gap-3 py-3.5 transition-opacity hover:opacity-80">
                  <div className="min-w-0">
                    <div className="truncate">{a.name}</div>
                    <div className="text-xs text-muted">{a.type === "CREDIT" ? `Cartão final ${a.number.slice(-4)} · fatura atual` : "Conta"}</div>
                  </div>
                  <span className="valor shrink-0">{brl(a.type === "CREDIT" ? (bills.get(a.id)?.find((b) => b.status === "Aberta")?.total ?? 0) : a.balance)}</span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      </div>

      <section className="card mt-4">
        <h2 className="section mb-4">Entradas e saídas nos últimos 12 meses</h2>
        <MonthlyBars data={monthly(12)} />
      </section>
    </>
  );
}
