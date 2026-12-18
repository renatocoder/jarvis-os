"use client";
import { useActionState, useState } from "react";
import { saveSets } from "@/app/saude/actions";

type Set = { kg: number; reps: number };
// sets: séries prescritas no Manual (2 = top set + back-off). Sem registro, o logbook abre com essa quantidade de linhas.
export type ExerciseLog = { name: string; sets: number | null; today: Set[] | null; last: { date: string; sets: Set[] } | null };
const setLabel = (i: number, n: number | null) => (n === 2 ? ["Top", "Back-off"][i] : n === 1 && i === 0 ? "Top" : null) ?? String(i + 1);
const fmt = (sets: Set[]) => sets.map((x) => `${String(x.kg).replace(".", ",")}×${x.reps}`).join(", ");
const dm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

// Logbook do treino do dia: todas as séries, já preenchidas com o que foi feito hoje ou na última vez.
export function Logbook({ date, workout, exercises }: { date: string; workout: string; exercises: ExerciseLog[] }) {
  return <ul className="lista-agrupada">{exercises.map((e) => <Exercise key={e.name} date={date} workout={workout} e={e} />)}</ul>;
}

function Exercise({ date, workout, e }: { date: string; workout: string; e: ExerciseLog }) {
  const start = e.today ?? e.last?.sets ?? Array.from({ length: e.sets ?? 1 }, () => ({ kg: 0, reps: 0 }));
  const [rows, setRows] = useState(start.map((x) => ({ kg: x.kg ? String(x.kg).replace(".", ",") : "", reps: x.reps ? String(x.reps) : "" })));
  const [state, save, saving] = useActionState(saveSets, null);
  const saved = state && !state.error;
  return (
    <li className="linha !block py-3">
      <details>
        <summary className="hit flex min-h-[var(--hit)] cursor-pointer list-none flex-wrap items-baseline justify-between gap-x-3 [&::-webkit-details-marker]:hidden">
          <span className="font-medium">{e.name}{e.sets && <span className="ml-1.5 text-sm font-normal text-muted">{e.sets} {e.sets > 1 ? "séries" : "série"}</span>}</span>
          <span className="text-sm text-muted">
            {e.today ? <span className="text-fg">hoje: {fmt(e.today)}</span> : e.last ? `última vez ${dm(e.last.date)}: ${fmt(e.last.sets)}` : "primeira vez"}
          </span>
        </summary>
        <form action={save} className="mt-2 space-y-1.5">
          <input type="hidden" name="date" value={date} />
          <input type="hidden" name="workout" value={workout} />
          <input type="hidden" name="exercise" value={e.name} />
          {rows.map((r, i) => (
            <div key={i} className="flex items-center gap-2">
              <span className="w-14 text-right text-sm text-muted">{setLabel(i, e.sets)}</span>
              <input name="kg" inputMode="decimal" placeholder="kg" aria-label={`Série ${i + 1}: carga em kg`} value={r.kg}
                onChange={(ev) => setRows(rows.map((x, k) => (k === i ? { ...x, kg: ev.target.value } : x)))} className="w-20 !py-2 text-center" />
              <span className="text-muted">×</span>
              <input name="reps" inputMode="numeric" placeholder="reps" aria-label={`Série ${i + 1}: repetições`} value={r.reps}
                onChange={(ev) => setRows(rows.map((x, k) => (k === i ? { ...x, reps: ev.target.value } : x)))} className="w-16 !py-2 text-center" />
            </div>
          ))}
          <div className="flex flex-wrap items-center gap-3 pt-1 text-sm">
            <button type="button" onClick={() => setRows([...rows, rows.at(-1) ?? { kg: "", reps: "" }])} className="btn-ghost hit">+ série</button>
            {rows.length > 1 && <button type="button" onClick={() => setRows(rows.slice(0, -1))} className="btn-ghost hit">− série</button>}
            <button disabled={saving} className="btn-secondary ml-auto">
              {saving ? "Salvando…" : saved ? "Salvo" : "Salvar"}
            </button>
          </div>
          {state?.error && <p role="alert" className="text-sm text-fg">{state.error}</p>}
        </form>
      </details>
    </li>
  );
}
