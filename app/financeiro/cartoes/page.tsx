import Link from "next/link";
import { connection } from "next/server";
import { accounts, cardBills, installments } from "@/lib/data";
import { brl, dateLabel, monthLabel } from "@/lib/format";
import { ScrollRow } from "@/components/Client";
import { Empty, Money, Title } from "@/components/ui";

const one = (v: string | string[] | undefined) => (typeof v === "string" && v ? v : undefined);

// Vermelho só para atraso; o resto é tinta.
const BADGE = {
  Paga: "text-up ring-1 ring-up/30",
  Vencida: "bg-down/15 text-down",
  Fechada: "text-ink ring-1 ring-ink/30",
  Aberta: "bg-accent text-on-accent",
  Futura: "text-muted ring-1 ring-line",
} as const;

export default async function Cartoes({ searchParams }: PageProps<"/financeiro/cartoes">) {
  await connection();
  const cards = accounts().filter((a) => a.type === "CREDIT");
  if (!cards.length) return (<><Title>Cartões</Title><Empty /></>);

  const sp = await searchParams;
  const card = cards.find((c) => c.id === one(sp.cartao)) ?? cards[0];
  const bills = cardBills(card.id);
  const open = bills.find((b) => b.status === "Aberta");
  const bill = bills.find((b) => b.month === one(sp.fatura)) ?? open ?? bills.at(-1);
  // Fechada e não paga: é a que tem que pagar agora (ou está atrasada).
  const toPay = bills.findLast((b) => b.status === "Fechada" || b.status === "Vencida");
  const used = card.credit_limit ? Math.min(100, ((card.credit_limit - (card.available_limit ?? 0)) / card.credit_limit) * 100) : 0;
  const inst = installments().filter((i) => i.account === card.name);
  const href = (q: Record<string, string>) => `/financeiro/cartoes?${new URLSearchParams({ cartao: card.id, ...q })}`;

  const late = toPay?.status === "Vencida";

  return (
    <>
      <Title>Cartões</Title>

      {cards.length > 1 && (
        <ScrollRow className="mb-6">
          {cards.map((c) => (
            <Link key={c.id} href={`/financeiro/cartoes?cartao=${c.id}`} aria-current={c.id === card.id ? "page" : undefined} className="chip min-h-[var(--hit)]">
              {c.name} · {c.number.slice(-4)}
            </Link>
          ))}
        </ScrollRow>
      )}

      <section className="flex flex-wrap items-end justify-between gap-6">
        <div>
          <p className="text-lg font-medium text-fg">{card.name}</p>
          <p className="text-sm text-muted">Cartão de crédito · final {card.number.slice(-4)}</p>
        </div>
        {card.credit_limit != null && (
          <div className="w-full max-w-xs">
            <div className="flex justify-between text-sm"><span className="text-muted">Limite disponível</span><span className="valor">{brl(card.available_limit ?? 0)}</span></div>
            <div className="mt-2.5 h-1 overflow-hidden rounded-full bg-raised" role="meter" aria-valuenow={Math.round(used)} aria-valuemin={0} aria-valuemax={100} aria-label="Limite usado">
              <div className="h-full rounded-full bg-fg" style={{ width: `${used}%` }} />
            </div>
            <div className="mt-2 text-xs text-muted">{Math.round(used)}% usado de <span className="valor">{brl(card.credit_limit)}</span></div>
          </div>
        )}
      </section>

      {toPay && (
        <Link href={href({ fatura: toPay.month })}
          className={`mt-6 flex items-center justify-between gap-3 rounded-xl px-5 py-4 text-sm transition-colors ${late ? "bg-down/10 text-down hover:bg-down/15" : "bg-raised hover:bg-line"}`}>
          <span>Fatura de {monthLabel(toPay.month)} {late ? `venceu ${dateLabel(toPay.due)}` : `fechada · vence ${dateLabel(toPay.due)}`}</span>
          <span className="valor font-medium">{brl(toPay.total)}</span>
        </Link>
      )}

      {bill && (
        <section className="card mt-6">
          <ScrollRow className="border-b border-line pb-4">
            {bills.map((b) => (
              <Link key={b.month} href={href({ fatura: b.month })} scroll={false} aria-current={b.month === bill.month ? "page" : undefined} className="chip min-h-[var(--hit)]">
                {monthLabel(b.month)}
              </Link>
            ))}
          </ScrollRow>

          <div className="mt-5 flex flex-wrap items-end justify-between gap-4">
            <div>
              <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${BADGE[bill.status]}`}>Fatura {bill.status.toLowerCase()}</span>
              <div className="valor mt-3 text-4xl font-light tracking-tight text-ink md:text-5xl">{brl(bill.total)}</div>
            </div>
            <dl className="flex gap-6 text-sm">
              <div><dt className="text-xs text-muted">{bill.status !== "Aberta" && bill.status !== "Futura" ? "Fechou em" : "Fecha em"}</dt><dd>{dateLabel(bill.close)}</dd></div>
              <div><dt className="text-xs text-muted">Vence em</dt><dd>{dateLabel(bill.due)}</dd></div>
            </dl>
          </div>

          <ul className="mt-5 divide-y divide-line text-sm">
            {bill.txs.map((t) => (
              <li key={t.id} className="flex items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <div className="truncate">{t.description}</div>
                  <div className="text-xs text-muted">
                    {dateLabel(t.date)}
                    {t.total_installments ? ` · parcela ${t.installment}/${t.total_installments}` : ""}
                  </div>
                </div>
                <span className="shrink-0 whitespace-nowrap"><Money v={t.amount > 0 ? t.amount : -t.amount} signed={t.amount > 0} /></span>
              </li>
            ))}
            {!bill.txs.length && (
              <li className="py-3 text-muted">
                {bill.status !== "Aberta" && bill.status !== "Futura" ? "Lançamentos detalhados indisponíveis para esta fatura. O total é o informado pelo banco." : "Nenhuma compra nesta fatura ainda."}
              </li>
            )}
          </ul>
        </section>
      )}

      {inst.length > 0 && (
        <section className="card mt-4">
          <div className="mb-2 flex items-baseline justify-between">
            <h2 className="section">Parcelas a vencer</h2>
            <span className="valor text-sm text-muted">{brl(inst.reduce((s, i) => s + i.remaining, 0))} no total</span>
          </div>
          <ul className="divide-y divide-line text-sm">
            {inst.map((i, k) => (
              <li key={k} className="flex justify-between gap-3 py-2.5">
                <div className="min-w-0"><div className="truncate">{i.description}</div><div className="text-xs text-muted">faltam {i.n_left}x de <span className="valor">{brl(i.value)}</span></div></div>
                <span className="valor whitespace-nowrap">{brl(i.remaining)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
