import Link from "next/link";
import { toggleHabit } from "@/app/saude/actions";
import { Linha, Marcador } from "./ui";
import type { HabitState } from "@/lib/saude";

// Chips de hábito: os manuais alternam com um toque; os que a rotina marcou mostram "rotina" e não alternam aqui
// (desmarca no bloco do Hoje, senão os dois lugares brigariam).
export function HabitChips({ date, list }: { date: string; list: HabitState[] }) {
  if (list.length === 0) {
    return <Linha className="flex-col items-start gap-1">
      <p className="text-fg">Nenhum hábito para hoje.</p>
      <p className="text-sm text-muted">Organize seus hábitos na área Saúde.</p>
      <Link href="/saude" className="btn-ghost">Abrir Saúde</Link>
    </Linha>;
  }

  return (
    <ul>
      {list.map((h) => (
        <Linha as="li" key={h.key} className="flex-wrap">
          <form action={toggleHabit} className="shrink-0">
            <input type="hidden" name="date" value={date} />
            <input type="hidden" name="key" value={h.key} />
            <Marcador type="submit" done={h.done} disabled={h.auto && !h.manual}
              aria-label={`${h.done ? "Desmarcar" : "Marcar"} ${h.label}`}
              title={h.by === "relógio" ? "Marcado pelo relógio" : h.auto ? "Marcado pela rotina: desmarque o bloco na agenda do Hoje" : h.done ? `Desmarcar ${h.label}` : `Marcar ${h.label}`} />
          </form>
          <span className="min-w-0 flex-1 basis-1/2 break-words">{h.label}</span>
          {h.by && <span className="text-xs text-muted">{h.by}</span>}
        </Linha>
      ))}
    </ul>
  );
}
