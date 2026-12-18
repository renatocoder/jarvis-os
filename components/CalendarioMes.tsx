import Link from "next/link";
import { addDays, today, type Task } from "@/lib/life";
import type { GEvent } from "@/lib/google";
import { monday } from "./Calendar";

const DOW = ["seg", "ter", "qua", "qui", "sex", "sáb", "dom"];

// Grade do mês (6 semanas, segunda a domingo). Clicar no dia abre a vista Dia. No celular só mostra o dia e a contagem.
export function CalendarioMes({ ym, tasks, events, base }: { ym: string; tasks: Task[]; events: GEvent[]; base: string }) {
  const now = today();
  const first = `${ym}-01`;
  const start = monday(first);
  const days = Array.from({ length: 42 }, (_, i) => addDays(start, i));
  const href = (d: string, vista = "mes") => `${base}${base.includes("?") ? "&" : "?"}vista=${vista}&data=${d}`;
  const prev = addDays(first, -1).slice(0, 7) + "-01";
  const next = addDays(first, 32).slice(0, 7) + "-01";
  const title = new Date(`${first}T12:00:00`).toLocaleDateString("pt-BR", { month: "long", year: "numeric" });

  return (
    <section className="min-w-0" aria-label="Calendário do mês">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 className="section capitalize !text-muted">{title}</h2>
        <nav className="flex items-center gap-1 text-sm" aria-label="Navegar no mês">
          <Link href={href(prev)} aria-label="Mês anterior" className="btn-ghost">‹</Link>
          <Link href={href(now)} className="btn-ghost">Hoje</Link>
          <Link href={href(next)} aria-label="Próximo mês" className="btn-ghost">›</Link>
        </nav>
      </div>
      <div className="grid grid-cols-7 rounded-[var(--radius-card)] border-l border-t border-line bg-panel">
        {DOW.map((d) => <div key={d} className="border-b border-r border-line py-1 text-center text-xs text-muted">{d}</div>)}
        {days.map((d) => {
          const ts = tasks.filter((t) => t.due === d);
          const es = events.filter((e) => e.day === d);
          const itens = [...es.map((e) => ({ k: e.id, n: e.title, ev: true, done: false })), ...ts.map((t) => ({ k: t.file, n: t.name, ev: false, done: t.done }))];
          const out = d.slice(0, 7) !== ym;
          return (
            <Link key={d} href={href(d, "dia")} aria-label={`${d}: ${itens.length} itens`} aria-current={d === now ? "date" : undefined}
              className={`min-h-16 min-w-0 border-b border-r border-line p-1 hover:bg-raised md:min-h-24 ${out ? "text-muted" : ""}`}>
              <span className={`grid min-h-7 w-full max-w-7 place-items-center rounded-full text-xs ${d === now ? "bg-accent font-medium text-on-accent" : ""}`}>{Number(d.slice(8))}</span>
              <span className="mt-0.5 hidden space-y-0.5 md:block">
                {itens.slice(0, 3).map((i) => (
                  <span key={i.k} className={`block break-words text-xs leading-snug ${i.done ? "text-muted line-through" : i.ev ? "text-muted" : ""}`}>{i.n}</span>
                ))}
                {itens.length > 3 && <span className="block text-xs text-muted">+{itens.length - 3}</span>}
              </span>
              {itens.length > 0 && <span className="mt-1 block text-center text-xs text-muted md:hidden">{itens.length}</span>}
            </Link>
          );
        })}
      </div>
    </section>
  );
}
