import Link from "next/link";
import { Linha, Marcador } from "./ui";
import { addDays, lanes, nowHM, today, type Task } from "@/lib/life";
import type { GEvent } from "@/lib/google";
import { setDone } from "@/app/tarefas/actions";
import { ScrollToNow } from "./Client";
import { CreateArea, EventDialog, EventTrigger, NewEventButton, type EventOpen } from "./EventDialog";
import { googleCanWrite, googleConnected } from "@/lib/google";
import { openClose } from "@/lib/format";
import { chipInfo } from "./prova";
import { DragSlot, DragTask, DueButton, type Drag } from "./DragSlot";

// Calendário estilo Notion Calendar: faixa "dia todo" em cima (tarefas com check, eventos de dia inteiro)
// e grade de horas embaixo. Semana (Tarefas) e dia (Hoje) usam a mesma grade. No celular, a semana vira agenda.
const DOW = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
export const mins = (hm: string) => Number(hm.slice(0, 2)) * 60 + Number(hm.slice(3, 5));
export const monday = (d: string) => addDays(d, -((new Date(`${d}T12:00:00`).getDay() + 6) % 7));

// Um item na grade: começo/fim em minutos. kind "rotina" tem ponto de destaque; "google" ponto neutro.
// open: evento do Google (clicar edita). drag: dá pra arrastar (hora/dia) e puxar a borda de baixo (duração).
export type Slot = { key: string; s: number; e: number; title: string; time: string; kind: "rotina" | "google"; done?: boolean; active?: boolean; check?: React.ReactNode; open?: EventOpen; drag?: Drag };

export const hourRange = (slots: Slot[], min = 7, max = 23) => ({
  from: Math.min(min, ...slots.map((x) => Math.floor(x.s / 60))),
  to: Math.max(max, ...slots.map((x) => Math.ceil(x.e / 60))),
});

export const eventSlots = (es: GEvent[]): Slot[] => {
  const write = googleCanWrite();
  return es.filter((e) => e.start).map((e) => {
    const open = editOf(e);
    return { key: e.id, s: mins(e.start!), e: mins(e.end!), title: e.title, time: `${e.start}–${e.end}`, kind: "google", open, drag: write && open ? { kind: "google", open } : undefined };
  });
};

// Evento do Google → o que a janela de edição precisa. Dia inteiro de vários dias edita a partir do 1º dia.
export const editOf = (e: GEvent): EventOpen | undefined => e.eid && e.cal ? {
  cal: e.cal, eid: e.eid,
  input: e.start ? { title: e.title, date: e.day, start: e.start, end: e.end === "24:00" ? "23:59" : e.end!, allDay: false } : { title: e.title, date: e.from ?? e.day, allDay: true },
} : undefined;

function Hours({ from, to, HOUR }: { from: number; to: number; HOUR: number }) {
  return (
    <div>
      {Array.from({ length: to - from }, (_, i) => from + i).map((h) =>
        <div key={h} className="pr-1.5 text-right text-xs text-muted" style={{ height: HOUR }}>{h > from ? `${String(h).padStart(2, "0")}:00` : ""}</div>)}
    </div>
  );
}

function Column({ day, slots, from, to, now, big, HOUR, creatable }: { day: string; slots: Slot[]; from: number; to: number; now?: boolean; big?: boolean; HOUR: number; creatable?: boolean }) {
  const m = mins(nowHM());
  return (
    <div data-day={day} className="relative border-l border-line data-[over]:bg-raised" style={{ backgroundImage: `repeating-linear-gradient(to bottom, transparent 0 ${HOUR - 1}px, var(--color-line) ${HOUR - 1}px ${HOUR}px)` }}>
      {creatable && <CreateArea day={day} from={from} hour={HOUR} />}
      {lanes(slots).map((x) => {
        const h = Math.max(((x.e - x.s) / 60) * HOUR - 2, 14);
        const tiny = h < 24; // bloco de 15–20 min: uma linha só, letra menor, sem hora
        return (
          <DragSlot key={`${x.key}-${x.s}-${x.e}-${day}`} s={x.s} e={x.e} from={from} to={to} hour={HOUR} day={day} drag={x.drag} title={`${x.time} ${x.title}`}
            className={`absolute flex rounded-[var(--radius-card)] px-1.5 ${x.check ? "min-h-11" : ""} ${tiny ? "items-center text-xs leading-tight" : `py-1 leading-snug ${big ? "text-sm" : "text-xs"}`} ${x.kind === "rotina" && x.active ? "bg-accent/15" : "bg-raised"} ${x.done ? "text-muted" : ""}`}
            style={{ left: `calc(${(x.col / x.n) * 100}% + 2px)`, width: `calc(${100 / x.n}% - 4px)` }}>
            {x.open && <EventTrigger open={x.open} title={`Editar: ${x.title}`} className="absolute inset-0 z-[1]"><span className="sr-only">Editar {x.title}</span></EventTrigger>}
            <div className={`flex min-w-0 gap-1.5 ${tiny ? "items-center" : "items-start"}`}>
              <span aria-hidden className={`mt-1 size-1.5 shrink-0 rounded-full ${x.kind === "rotina" ? "bg-accent" : "bg-muted"}`} />
              {x.check}
              <div className="min-w-0">
                {/* Bloco alto quebra o título em quantas linhas couberem (como no Notion); baixo, uma linha. */}
                <div className={`break-words ${x.done ? "line-through" : ""}`}
                  style={{ display: "-webkit-box", WebkitBoxOrient: "vertical", overflow: "hidden", WebkitLineClamp: Math.max(1, Math.floor((h - 6) / 16) - (h >= 40 ? 1 : 0)) }}>{x.title}</div>
                {h >= 40 && <div className="text-xs text-muted">{x.time}</div>}
              </div>
            </div>
          </DragSlot>
        );
      })}
      {now && m >= from * 60 && m < to * 60 && (
        <div data-now aria-hidden className="pointer-events-none absolute inset-x-0 z-10 h-px bg-accent" style={{ top: ((m - from * 60) / 60) * HOUR }}>
          <span className="absolute -left-1 -top-1 size-2 rounded-full bg-accent" />
        </div>
      )}
    </div>
  );
}

// Grade de horas com N colunas (1 = dia, 7 = semana). Abre rolada até a linha de agora.
// creatable: clicar num horário vazio cria evento no Google (key da coluna = a data).
export function TimeGrid({ columns, from, to, big, hour = 44, className = "max-h-[34rem]", creatable }: {
  columns: { key: string; slots: Slot[]; now?: boolean }[]; from: number; to: number; big?: boolean; hour?: number; className?: string; creatable?: boolean;
}) {
  return (
    <ScrollToNow className={`overflow-y-auto [scrollbar-gutter:stable] ${className}`}>
      <div className="grid" style={{ gridTemplateColumns: `3.25rem repeat(${columns.length}, minmax(0, 1fr))`, height: (to - from) * hour }}>
        <Hours from={from} to={to} HOUR={hour} />
        {columns.map((c) => <Column key={c.key} day={c.key} slots={c.slots} from={from} to={to} now={c.now} big={big} HOUR={hour} creatable={creatable} />)}
      </div>
    </ScrollToNow>
  );
}

export function Check({ t }: { t: Task }) {
  return (
    <form action={setDone} className="shrink-0">
      <input type="hidden" name="file" value={t.file} />
      <input type="hidden" name="done" value={t.done ? "0" : "1"} />
      <Marcador type="submit" done={t.done} aria-label={t.done ? `Reabrir ${t.name}` : `Concluir ${t.name}`} />
    </form>
  );
}

export function TaskChip({ t, now }: { t: Task; now: string }) {
  const info = chipInfo(t);
  const late = info.mostraCirculo && !t.done && t.due! < now;
  return (
    <DragTask file={t.file} className="linha flex cursor-grab items-center gap-1.5 px-1 py-1 hover:bg-raised">
      {info.mostraCirculo ? <Check t={t} /> : <span className="selo shrink-0">{info.selo}</span>}
      <span className={`min-w-0 break-words text-sm leading-snug ${t.done ? "text-muted line-through" : ""}`}
        title={[t.name, t.course, openClose(t)].filter(Boolean).join(" · ")}>
        {t.name}{t.closes && <span className="text-muted"> · até {t.closes.slice(11, 16)}</span>}{info.dataComDia && <span className="text-muted"> · {info.dataComDia}</span>}
        {late && <span className="selo mt-1" data-estado="atrasado">Atrasado</span>}
      </span>
    </DragTask>
  );
}

export function AllDay({ e }: { e: GEvent }) {
  const open = editOf(e);
  const cls = "linha flex min-h-[var(--hit)] w-full items-center break-words px-1.5 py-2 text-sm";
  return open ? <EventTrigger open={open} title={`Editar: ${e.title}`} className={`${cls} hover:bg-raised`}>{e.title}</EventTrigger>
    : <div className={cls} title={e.title}>{e.title}</div>;
}

export function Calendar({ week, n = 7, tasks, events, base }: { week: string; n?: 1 | 7; tasks: Task[]; events: GEvent[]; base: string }) {
  const now = today();
  const days = Array.from({ length: n }, (_, i) => addDays(week, i));
  const onDay = (d: string) => ({ ts: tasks.filter((t) => t.due === d), all: events.filter((e) => e.day === d && !e.start), timed: events.filter((e) => e.day === d && e.start).sort((a, b) => a.start!.localeCompare(b.start!)) });
  const columns = days.map((d) => ({ key: d, slots: eventSlots(onDay(d).timed), now: d === now }));
  const { from, to } = hourRange(columns.flatMap((c) => c.slots));
  const last = addDays(week, n - 1);
  const fmt = (d: string, o: Intl.DateTimeFormatOptions) => new Date(`${d}T12:00:00`).toLocaleDateString("pt-BR", o);
  const range = n === 1 ? fmt(week, { weekday: "long", day: "numeric", month: "long", year: "numeric" }) : `${fmt(week, { day: "numeric", month: "short" })} – ${fmt(last, { day: "numeric", month: "short", year: "numeric" })}`;
  const href = (w: string) => `${base}${base.includes("?") ? "&" : "?"}vista=${n === 1 ? "dia" : "semana"}&data=${w}`;
  const connected = googleConnected();

  return (
    <section className="min-w-0" aria-label={n === 1 ? "Calendário do dia" : "Calendário da semana"}>
      {connected && <EventDialog canWrite={googleCanWrite()} />}
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h2 className="section !text-muted">{range}</h2>
        <nav className="flex flex-wrap items-center gap-1 text-sm" aria-label="Navegar no calendário">
          {connected && <NewEventButton day={days.includes(now) ? now : week} />}
          <Link href={href(addDays(week, -n))} aria-label={n === 1 ? "Dia anterior" : "Semana anterior"} className="btn-ghost">‹</Link>
          <Link href={href(n === 1 ? now : monday(now))} className="btn-ghost">Hoje</Link>
          <Link href={href(addDays(week, n))} aria-label={n === 1 ? "Próximo dia" : "Próxima semana"} className="btn-ghost">›</Link>
        </nav>
      </div>

      {/* PC: grade da semana */}
      <div className="card lista-agrupada hidden max-w-full overflow-x-auto md:block" role="region" aria-label="Grade de horários" tabIndex={0}>
        <div className={n === 7 ? "min-w-[56rem]" : ""}>
        <div className="grid overflow-y-hidden border-b border-line [scrollbar-gutter:stable]" style={{ gridTemplateColumns: `3.25rem repeat(${n}, minmax(0, 1fr))` }}>
          <div />
          {days.map((d) => {
            const dt = new Date(`${d}T12:00:00`);
            return (
              <div key={d} className="border-l border-line px-2 py-2 text-center">
                <div className="text-xs text-muted">{DOW[dt.getDay()]}</div>
                <div className={`mx-auto mt-0.5 grid size-7 place-items-center rounded-full text-sm ${d === now ? "bg-accent font-medium text-on-accent" : ""}`}>{dt.getDate()}</div>
              </div>
            );
          })}
          <div className="self-start px-1 pt-1.5 text-right text-xs leading-tight text-muted">dia todo</div>
          {days.map((d) => {
            const { ts, all } = onDay(d);
            return (
              <div key={d} data-day={d} className="min-h-10 space-y-0.5 border-l border-t border-line p-1 data-[over]:bg-raised">
                {all.map((e) => <AllDay key={e.id} e={e} />)}
                {ts.map((t) => <TaskChip key={t.file} t={t} now={now} />)}
              </div>
            );
          })}
        </div>
        <TimeGrid columns={columns} from={from} to={to} creatable={connected} />
        </div>
      </div>

      {/* Celular: agenda por dia */}
      <ol className="space-y-5 md:hidden">
        {days.map((d) => {
          const { ts, all, timed } = onDay(d);
          const dt = new Date(`${d}T12:00:00`);
          const empty = !ts.length && !all.length && !timed.length;
          return (
            <li key={d} className="flex gap-3">
              <div className="w-10 shrink-0 text-center">
                <div className="text-xs text-muted">{DOW[dt.getDay()]}</div>
                <div className={`mx-auto mt-0.5 grid size-8 place-items-center rounded-full ${d === now ? "bg-accent font-medium text-on-accent" : ""}`}>{dt.getDate()}</div>
              </div>
              <div className="card lista-agrupada min-w-0 flex-1">
                {empty && <p className="px-4 py-3 text-sm text-muted">Livre</p>}
                {all.map((e) => <AllDay key={e.id} e={e} />)}
                {timed.map((e) => {
                  const open = editOf(e);
                  const body = <><span aria-hidden className="mt-1.5 size-1.5 shrink-0 rounded-full bg-muted" /><span className="shrink-0 text-muted">{e.start}</span><span className="min-w-0 break-words">{e.title}</span></>;
                  const cls = "linha flex min-h-[var(--hit)] w-full items-center gap-2 px-2.5 py-2 text-sm";
                  return open ? <EventTrigger key={e.id} open={open} className={cls}>{body}</EventTrigger> : <div key={e.id} className={cls}>{body}</div>;
                })}
                {ts.map((t) => (
                  <Linha key={t.file} className="flex items-center gap-3 py-1">
                    {chipInfo(t).mostraCirculo ? <Check t={t} /> : <span className="shrink-0 px-2 py-0.5 text-xs text-muted">Prova</span>}
                    <DueButton file={t.file} due={t.due ?? undefined} className="flex min-h-[var(--hit)] min-w-0 flex-1 flex-col justify-center">
                      <div className={`break-words text-base ${t.done ? "text-muted line-through" : ""}`}>{t.name}</div>
                      {chipInfo(t).mostraCirculo && !t.done && d < now && <span className="selo mt-1 w-fit" data-estado="atrasado">Atrasado</span>}
                      {(t.course || t.closes) && <div className="break-words text-sm text-muted">{[t.course, openClose(t)].filter(Boolean).join(" · ")}</div>}
                      {chipInfo(t).dataComDia && <div className="text-xs text-muted">{chipInfo(t).dataComDia}</div>}
                    </DueButton>
                  </Linha>
                ))}
              </div>
            </li>
          );
        })}
      </ol>
    </section>
  );
}
