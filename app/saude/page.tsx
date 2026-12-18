import Link from "next/link";
import { connection } from "next/server";
import { routine, today } from "@/lib/life";
import { dayLog, dayPlan, GOAL_KG, habits, HABITS, hm, lastSets, load, plan, recovery, streak, watchWeek, week, weights, type WatchDay } from "@/lib/saude";
import { Hero, Linha, Title } from "@/components/ui";
import { AutoForm } from "@/components/Client";
import { HabitChips } from "@/components/Habits";
import { Pausa } from "@/components/Pausa";
import { pausaProps } from "@/lib/pausa";
import { Logbook } from "@/components/Logbook";
import { WeightChart } from "@/components/Charts";
import { setWeight } from "./actions";

const DOW = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const kgText = (n: number) => `${String(n).replace(".", ",")} kg`;

// Saúde e treino: hábitos do dia (rotina marca sozinho), treino com todas as séries, peso, dieta/recovery e a semana.
export default async function Saude({ searchParams }: PageProps<"/saude">) {
  await connection();
  const now = today();
  const store = load();
  const p = plan();
  const dp = dayPlan(now, p);
  const sp = await searchParams;
  // Trocar o treino do dia (se inverteu os dias): ?treino=Limbs B.
  const chosen = p.workouts.find((w) => w.name === sp.treino) ?? dp.lifts;
  const log = dayLog(now, store);
  const hs = habits(now, store);
  const ws = weights(store);
  const lastKg = ws.at(-1);
  const meals = (routine(now) ?? []).filter((b) => b.tag === "refeicao");
  const wk = week(now, store);
  const ww = watchWeek(now, store);
  const rec = recovery(now, store);

  return (
    <div className="container-leitura">
      <Title sub={dp.text && `${DOW[new Date(`${now}T12:00:00`).getDay()]}: ${dp.text}`}>Saúde</Title>

      <div className="grid grid-cols-1 items-start gap-6">
        <div className="min-w-0 pilha">
          <section className="space-y-4 card">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="section">Hábitos de hoje</h2>
              <span className="text-sm text-muted">{hs.filter((h) => h.done).length} de {hs.length}</span>
            </div>
            <HabitChips date={now} list={hs} />
          </section>

          <Pausa date={now} {...pausaProps(now, hs)} />

          <Watch days={ww} rec={rec} />

          <section className="space-y-4 card">
            <div className="flex flex-wrap items-baseline justify-between gap-3">
              <h2 className="section">Treino de hoje{chosen && ` · ${chosen.name}`}</h2>
              {p.workouts.length > 0 && (
                <AutoForm className="min-w-0 max-w-full">
                  <label className="flex min-w-0 flex-col gap-2 text-sm text-muted">
                    Trocar o treino
                    <select name="treino" defaultValue={chosen?.name ?? ""} aria-label="Trocar o treino" className="max-w-full min-h-[var(--hit)]">
                      <option value="">{dp.lifts ? "Treino do dia" : "Sem musculação hoje"}</option>
                      {p.workouts.map((w) => <option key={w.name} value={w.name}>{w.name}</option>)}
                    </select>
                  </label>
                </AutoForm>
              )}
            </div>
            {(dp.jiu || dp.rest) && <p className="mb-1 text-sm text-muted">{[dp.jiu && "Jiu-jitsu hoje", dp.rest && "Dia de descanso"].filter(Boolean).join(" · ")}</p>}
            {chosen ? (
              <Logbook date={now} workout={chosen.name} exercises={chosen.exercises.map(({ name, sets }) => {
                const today = Object.entries(log.entries).find(([k]) => k.toLowerCase() === name.toLowerCase())?.[1] ?? null;
                return { name, sets, today, last: lastSets(name, now, store) };
              })} />
            ) : <p className="py-2 text-sm text-muted">Sem musculação no plano de hoje. Pra registrar mesmo assim, escolha o treino acima.</p>}
          </section>
        </div>

        <aside className="min-w-0 pilha">
          <section className="space-y-4 card">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="section">Peso</h2>
              {lastKg && <span className="text-sm text-muted">faltam {kgText(Math.max(0, Math.round((GOAL_KG - lastKg.kg) * 10) / 10))}</span>}
            </div>
            {lastKg ? (
              <div>
                <Hero className="text-3xl">{kgText(lastKg.kg)}</Hero>
                <p className="mt-2 text-sm text-muted">Meta: {kgText(GOAL_KG)}</p>
              </div>
            ) : <p className="text-sm text-muted">Nenhum peso registrado. Registre o primeiro peso abaixo.</p>}
            <details>
              <summary className="hit flex min-h-[var(--hit)] cursor-pointer list-none items-center text-sm [&::-webkit-details-marker]:hidden">+ Registrar peso</summary>
              <form action={setWeight} className="mt-3 flex flex-wrap items-end gap-3">
                <input type="hidden" name="date" value={now} />
                <label className="flex min-w-0 flex-1 basis-40 flex-col gap-2 text-sm text-muted">
                  Peso de hoje (kg)
                  <input name="kg" inputMode="decimal" placeholder="Peso de hoje (kg)" aria-label="Peso de hoje em kg" className="w-full min-w-0" required />
                </label>
                <button className="btn-primary">Salvar</button>
              </form>
            </details>
            {ws.length > 1 ? <WeightChart data={ws} goal={GOAL_KG} /> : <p className="text-sm text-muted">O gráfico aparece com dois pesos registrados.</p>}
          </section>

          <section className="space-y-4 text-sm card">
            <h2 className="section">Dieta e recuperação de hoje</h2>
            {dp.carbs && <p><span className="text-muted">Carbo do dia:</span> ~{dp.carbs} g</p>}
            {meals.length > 0 && <p><span className="text-muted">Refeições:</span> {meals.filter((m) => m.done).length} de {meals.length} feitas</p>}
            {p.supplements.length > 0 && (
              <div>
                <p className="text-muted">Suplementos</p>
                <ul className="mt-1 space-y-0.5">{p.supplements.map((s) => <li key={s.when}><span className="text-fg">{s.when}:</span> <span className="text-muted">{s.items.replace(/\.$/, "")}</span></li>)}</ul>
              </div>
            )}
            {dp.recovery && <p><span className="text-muted">Recuperação:</span> {dp.recovery}</p>}
            <div className="lista-agrupada">
              <Linha><Link href="/tarefas" className="hit flex min-h-[var(--hit)] w-full items-center text-fg underline-offset-4 hover:underline">Pendências de saúde (médicos e exames)</Link></Linha>
              <Linha><Link href="/mercado" className="hit flex min-h-[var(--hit)] w-full items-center text-fg underline-offset-4 hover:underline">Lista de mercado</Link></Linha>
            </div>
          </section>
        </aside>
      </div>

      <section className="mt-6 space-y-4 card">
        <h2 className="section">Semana</h2>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[34rem] text-sm">
            <thead>
              <tr className="text-sm text-muted">
                <th className="pb-2 text-left font-normal">Hábito</th>
                {wk.map((d) => <th key={d.date} className={`pb-2 font-normal ${d.date === now ? "text-ink" : ""}`}>{DOW[new Date(`${d.date}T12:00:00`).getDay()]} {d.date.slice(8)}</th>)}
                <th className="pb-2 text-right font-normal">Seguidos</th>
              </tr>
            </thead>
            <tbody>
              {HABITS.map((h, i) => (
                <tr key={h.key} className="border-t border-line">
                  <td className="py-1.5 pr-2">{h.label}</td>
                  {wk.map((d) => (
                    <td key={d.date} className="py-1.5 text-center">
                      <span aria-label={d.habits[i].done ? "feito" : "não feito"} className={`inline-block size-3 rounded-full ${d.habits[i].done ? "bg-fg" : "bg-line"}`} />
                    </td>
                  ))}
                  <td className="py-1.5 text-right tabular-nums text-muted">{streak(h.key, now, store)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

const n = (x: number) => x.toLocaleString("pt-BR");
const vs = (c: { pct: number } | null, lowerIsBetter = false) => {
  if (!c || Math.abs(c.pct) < 3) return c ? "na média" : "";
  const good = lowerIsBetter ? c.pct < 0 : c.pct > 0;
  return `${c.pct > 0 ? "+" : "−"}${Math.abs(c.pct)}% vs média${good ? "" : " · atenção"}`;
};

// Relógio (Galaxy Fit 3 via Health Connect): última noite, recuperação, atividade de hoje e a semana.
function Watch({ days, rec }: { days: WatchDay[]; rec: ReturnType<typeof recovery> }) {
  const today = days.at(-1)!;
  const any = days.some((d) => Object.keys(d).length > 2 || d.treinos.length);
  if (!any) return (
    <section className="space-y-4 card">
      <h2 className="section">Relógio</h2>
      <p className="font-medium text-fg">Sem dados do relógio ainda.</p>
      <p className="text-sm text-muted">Configure o app HC Webhook no celular para enviar sono e atividade. Os registros aparecerão aqui após a primeira sincronização.</p>
    </section>
  );
  const stages = [["profundo", today.sono_profundo_min, "bg-fg"], ["REM", today.sono_rem_min, "bg-fg/60"], ["leve", today.sono_leve_min, "bg-fg/30"], ["acordado", today.sono_acordado_min, "bg-line"]] as const;
  const total = stages.reduce((a, [, m]) => a + (m ?? 0), 0);
  const stat = (label: string, value: string | undefined, sub?: string) => value && (
    <div className="min-w-0"><div className="text-sm text-muted">{label}</div><div className="text-base tabular-nums text-fg">{value}</div>{sub && <div className="text-sm text-muted">{sub}</div>}</div>
  );
  return (
    <section className="space-y-4 card">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="section">Relógio</h2>
        {today.sono_min != null && <span className="text-sm text-muted">noite: {today.deitou}–{today.acordou}</span>}
      </div>
      {today.sono_min != null && (
        <div>
          <div className="mb-3 flex flex-wrap items-baseline gap-2"><Hero className="text-2xl">{hm(today.sono_min)}</Hero><span className="text-sm text-muted">dormido</span></div>
          {total > 0 && <>
            <div className="flex h-2 overflow-hidden rounded-full" aria-hidden>{stages.map(([k, m, c]) => m ? <div key={k} className={c} style={{ width: `${(m / total) * 100}%` }} /> : null)}</div>
            <div className="mt-2 flex flex-wrap gap-x-3 text-sm text-muted">{stages.map(([k, m]) => m ? <span key={k}>{k} {hm(m)}</span> : null)}</div>
          </>}
        </div>
      )}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {stat("HRV", today.hrv != null ? `${today.hrv} ms` : undefined, vs(rec.hrv))}
        {stat("FC de repouso", today.fc_repouso != null ? `${today.fc_repouso} bpm` : undefined, vs(rec.fc, true))}
        {stat("SpO2 à noite", today.spo2 != null ? `${String(today.spo2).replace(".", ",")}%` : undefined, today.spo2_min != null ? `mín ${String(today.spo2_min).replace(".", ",")}%` : undefined)}
        {stat("Passos", today.passos != null ? n(today.passos) : undefined, today.distancia_km != null ? `${String(today.distancia_km).replace(".", ",")} km` : undefined)}
        {stat("Calorias", today.cal_ativas != null ? `${n(today.cal_ativas)} kcal` : undefined, today.cal_total != null ? `${n(today.cal_total)} no total` : "ativas")}
        {stat("Água", today.agua_ml != null ? `${String(today.agua_ml / 1000).replace(".", ",")} L` : undefined, "meta 4 L")}
        {stat("FC hoje", today.fc_media != null ? `${today.fc_media} bpm` : undefined, today.fc_max != null ? `máx ${today.fc_max}` : undefined)}
        {stat("Corpo", today.gordura_pct != null ? `${String(today.gordura_pct).replace(".", ",")}% gordura` : undefined, today.massa_magra_kg != null ? `${String(today.massa_magra_kg).replace(".", ",")} kg magra` : undefined)}
      </div>
      {today.treinos.length > 0 && <ul className="text-sm">{today.treinos.map((t) => <li key={t}>{t}</li>)}</ul>}
      <div className="overflow-x-auto">
        <table className="w-full min-w-[26rem] text-sm">
          <thead><tr className="text-sm text-muted"><th className="pb-2 text-left font-normal">Dia</th><th className="pb-2 text-right font-normal">Sono</th><th className="pb-2 text-right font-normal">HRV</th><th className="pb-2 text-right font-normal">Passos</th><th className="pb-2 text-right font-normal">Treino</th></tr></thead>
          <tbody>
            {days.map((d) => (
              <tr key={d.date} className="border-t border-line tabular-nums">
                <td className="py-1">{DOW[new Date(`${d.date}T12:00:00`).getDay()]} {d.date.slice(8)}</td>
                <td className="py-1 text-right">{d.sono_min != null ? hm(d.sono_min) : "—"}</td>
                <td className="py-1 text-right">{d.hrv ?? "—"}</td>
                <td className="py-1 text-right">{d.passos != null ? n(d.passos) : "—"}</td>
                <td className="py-1 text-right text-muted">{d.treinos.length ? d.treinos.length : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
