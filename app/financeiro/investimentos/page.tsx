import { connection } from "next/server";
import { cofrinhoNames, investments } from "@/lib/data";
import { saveCofrinhos } from "./actions";
import { brl, color, invType } from "@/lib/format";
import { Donut } from "@/components/Charts";
import { Money, Title } from "@/components/ui";

const money = (v: number) => v.toLocaleString("pt-BR", { minimumFractionDigits: 2 });

export default async function Investimentos() {
  await connection();
  const inv = investments();
  const cofrinhos = inv.filter((i) => i.id.startsWith("manual-"));
  const synced = inv.filter((i) => !i.id.startsWith("manual-"));
  const others = synced.filter((i) => i.balance > 0);
  // Nomes vistos no extrato viram sugestão; a lista mostra só os cofrinhos que você cadastrou (os apagados no app somem).
  const suggestions = cofrinhoNames().filter((n) => !cofrinhos.some((c) => c.name === n));
  const total = inv.reduce((s, i) => s + i.balance, 0);
  const profit = others.reduce((s, i) => s + (i.profit ?? 0), 0);
  const byType = Object.entries(Object.groupBy(inv.filter((i) => i.balance > 0), (i) => invType(i.type)))
    .map(([name, xs]) => ({ name, value: xs!.reduce((s, i) => s + i.balance, 0) }))
    .sort((a, b) => b.value - a.value);

  return (
    <>
      <Title>Investimentos</Title>
      <section>
        <p className="text-sm text-muted">Total investido</p>
        <p className="valor mt-1 text-[2.75rem] font-light leading-none tracking-tight text-ink md:text-6xl">{brl(total)}</p>
        {others.length > 0 && <p className="mt-3 text-sm text-muted">Rendimento acumulado <Money v={profit} /></p>}
      </section>

      <div className="mt-8 grid grid-cols-1 gap-4 lg:grid-cols-5">
        <section className="card self-start lg:col-span-3">
          <h2 className="section">Cofrinhos</h2>
          <p className="mt-1 text-sm text-muted">O Mercado Pago não envia o saldo dos cofrinhos pelo Open Finance. Informe o valor exibido no app.</p>
          <form action={saveCofrinhos} className="mt-4">
            <ul className="divide-y divide-line text-sm">
              {cofrinhos.map((c) => (
                <li key={c.id} className="flex items-center gap-3 py-3">
                  <label htmlFor={`c-${c.id}`} className="min-w-0 flex-1 truncate">{c.name}</label>
                  <input id={`c-${c.id}`} name={`c:${c.name}`} inputMode="decimal" defaultValue={money(c.balance)}
                    aria-label={`Saldo de ${c.name}`} className="valor w-32 text-right" />
                </li>
              ))}
              <li className="flex flex-wrap items-center gap-3 py-3">
                <input name="new_name" list="cofrinho-names" placeholder="Novo cofrinho" aria-label="Nome do novo cofrinho" className="min-w-0 flex-1" autoComplete="off" />
                <input name="new_value" inputMode="decimal" placeholder="R$ 0,00" aria-label="Saldo do novo cofrinho" className="w-32 text-right" />
                <datalist id="cofrinho-names">{suggestions.map((n) => <option key={n} value={n} />)}</datalist>
              </li>
            </ul>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <p className="text-xs text-muted">Para remover um cofrinho, apague o valor e salve.</p>
              <button className="btn-primary">Salvar saldos</button>
            </div>
          </form>
        </section>

        <section className="card self-start lg:col-span-2">
          <h2 className="section mb-2">Investimentos</h2>
          {others.length ? (
            <ul className="divide-y divide-line text-sm">
              {others.map((i) => (
                <li key={i.id} className="flex justify-between gap-3 py-3">
                  <div className="min-w-0"><div className="truncate">{i.name}</div><div className="text-xs text-muted">{invType(i.type)}</div></div>
                  <div className="shrink-0 text-right">
                    <div className="valor">{brl(i.balance)}</div>
                    {!!i.profit && <div className="text-xs"><Money v={i.profit} /></div>}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">
              {synced.length
                ? `Conectado, mas o banco só informou posições zeradas (${synced.length}: ${synced.slice(0, 4).map((i) => i.name).join(", ")}). Se há dinheiro investido, confira no Meu Pluggy se o produto foi autorizado.`
                : "Nenhuma aplicação sincronizada. Ao conectar uma corretora ou o BTG, elas aparecem aqui."}
            </p>
          )}
          {byType.length > 1 && (
            <div className="mt-6 border-t border-line pt-5">
              <div className="mx-auto max-w-[180px]"><Donut data={byType} /></div>
              <ul className="mt-3 space-y-1.5 text-sm">
                {byType.map((t, i) => (
                  <li key={t.name} className="flex items-center gap-3">
                    <span className="size-2 rounded-full" style={{ background: color(i) }} />
                    <span className="flex-1">{t.name}</span>
                    <span className="text-muted">{Math.round((t.value / total) * 100)}%</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      </div>
    </>
  );
}
