import { connection } from "next/server";
import { pending, SECTIONS, shopping } from "@/lib/mercado";
import { addToList, clearBought, toggleBought } from "./actions";
import { Linha, Marcador, Title } from "@/components/ui";

// Mercado: lista de compras por seção, pensada pro celular (marcar no carrinho, apagar os comprados no fim).
export default async function Mercado() {
  await connection();
  const lists = shopping();
  const left = pending().length;
  const done = lists.reduce((n, s) => n + s.items.filter((i) => i.done).length, 0);

  return (
    <div className="container-leitura">
      <Title sub={left ? `${left} ${left === 1 ? "item" : "itens"} pra comprar` : done ? "Tudo no carrinho" : "Lista vazia"}>Mercado</Title>

      <div className="space-y-6">
        {lists.map((s) => (
          <section key={s.name}>
            <h2 className="section mb-3">{s.name}</h2>
            <ul className="card lista-agrupada">
              {s.items.map((x) => (
                <Linha as="li" key={x.line}>
                  <form action={toggleBought} className="flex min-w-0 w-full items-center gap-3">
                    <input type="hidden" name="line" value={x.line} />
                    <input type="hidden" name="text" value={x.text} />
                    <Marcador type="submit" done={!!x.done} aria-label={x.done ? `Desmarcar ${x.text}` : `Marcar ${x.text}`} />
                    <button type="submit" aria-pressed={!!x.done}
                      className={`btn-ghost relative hit min-h-11 min-w-0 flex-1 break-words py-3 text-left text-base ${x.done ? "text-muted line-through" : "text-fg"}`}>
                      {x.text}
                    </button>
                  </form>
                </Linha>
              ))}
            </ul>
          </section>
        ))}
        {!lists.length && <p className="text-sm text-muted">Nada na lista. Adicione um item abaixo.</p>}
      </div>

      <form action={addToList} className="linha mt-6 flex-wrap gap-2 py-3">
        <input name="text" placeholder="O que falta comprar?" aria-label="Item" className="min-h-11 min-w-0 flex-1 basis-48" autoComplete="off" required maxLength={120} />
        <select name="section" aria-label="Seção" defaultValue="Outros" className="min-h-11 min-w-0">
          {SECTIONS.map((s) => <option key={s}>{s}</option>)}
        </select>
        <button className="btn-secondary">Adicionar</button>
      </form>

      {done > 0 && (
        <form action={clearBought} className="mt-8">
          <button className="btn-secondary">Limpar comprados ({done})</button>
        </form>
      )}
    </div>
  );
}
