"use client";
import { useActionState, useEffect, useRef, useState } from "react";
import { deleteEventAction, saveEventAction } from "@/app/actions";
import type { EventInput } from "@/lib/google";

// Janela de evento (criar/editar no Google Agenda). Qualquer parte da tela abre com openEvent(); uma janela por página.
export type EventOpen = { input: EventInput; cal?: string; eid?: string };
export const openEvent = (d: EventOpen) => window.dispatchEvent(new CustomEvent<EventOpen>("jarvis:event", { detail: d }));

// Botão em volta de um evento: clicar abre pra editar.
export function EventTrigger({ open, className, title, children }: { open: EventOpen; className?: string; title?: string; children: React.ReactNode }) {
  return (
    <button type="button" title={title} className={`text-left ${className ?? ""}`}
      onClick={(e) => { e.stopPropagation(); openEvent(open); }}>{children}</button>
  );
}

const hm = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

// Área vazia da grade de horas: clicar cria um evento de 1 h na meia hora clicada (como no Notion Calendar).
export function CreateArea({ day, from, hour }: { day: string; from: number; hour: number }) {
  return (
    <div aria-hidden className="absolute inset-0 cursor-cell"
      onClick={(e) => {
        const y = e.clientY - e.currentTarget.getBoundingClientRect().top;
        const m = Math.min(from * 60 + Math.floor((y / hour) * 2) * 30, 23 * 60);
        openEvent({ input: { title: "", date: day, start: hm(m), end: hm(m + 60), allDay: false } });
      }} />
  );
}

export function NewEventButton({ day }: { day: string }) {
  return (
    <button type="button" onClick={() => openEvent({ input: { title: "", date: day, start: "09:00", end: "10:00", allDay: false } })}
      className="btn-secondary">+ Evento</button>
  );
}

export function EventDialog({ canWrite }: { canWrite: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [ev, setEv] = useState<EventOpen | null>(null);
  const [allDay, setAllDay] = useState(false);
  const [saved, save, saving] = useActionState(saveEventAction, null);
  const [removed, remove, removing] = useActionState(deleteEventAction, null);

  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<EventOpen>).detail;
      setEv(d); setAllDay(d.input.allDay);
      ref.current?.showModal();
    };
    window.addEventListener("jarvis:event", on);
    return () => window.removeEventListener("jarvis:event", on);
  }, []);
  // Deu certo (sem erro): fecha.
  useEffect(() => { if (saved && !saved.error) ref.current?.close(); }, [saved]);
  useEffect(() => { if (removed && !removed.error) ref.current?.close(); }, [removed]);

  const error = [saved, removed].filter(Boolean).sort((a, b) => b!.at - a!.at)[0]?.error;
  const busy = saving || removing;
  return (
    <dialog ref={ref} onClose={() => setEv(null)} aria-label={ev?.eid ? "Editar evento" : "Novo evento"}
      className="card m-auto max-h-[calc(100dvh-2rem)] w-[min(26rem,calc(100vw-2rem))] overflow-y-auto text-fg backdrop:bg-bg/80">
      {ev && (
        <form key={`${ev.eid ?? "novo"}-${ev.input.date}-${ev.input.start}`} action={save} className="space-y-4">
          <h2 className="text-xl font-semibold">{ev.eid ? "Editar evento" : "Novo evento"}</h2>
          {!canWrite && (
            <p className="text-sm text-fg">
              O Jarvis ainda só lê sua agenda. <a href="/api/google" className="underline underline-offset-4">Reconecte o Google</a> (pelo PC) pra criar e editar.
            </p>
          )}
          <label className="flex flex-col gap-2 text-sm text-muted">Título
            <input name="title" defaultValue={ev.input.title} placeholder="Título" aria-label="Título" required autoFocus className="w-full" />
          </label>
          <label className="flex flex-col gap-2 text-sm text-muted">Data
            <input name="date" type="date" defaultValue={ev.input.date} aria-label="Data" required className="w-full" />
          </label>
          <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm text-fg">
            <input name="allDay" type="checkbox" checked={allDay} onChange={(e) => setAllDay(e.target.checked)} className="size-5 !min-h-0 shrink-0 !p-0 accent-accent" /> Dia inteiro
          </label>
          {!allDay && (
            <div className="flex flex-wrap gap-4">
              <label className="flex min-w-0 flex-[1_1_8rem] flex-col gap-2 text-sm text-muted">Começa
                <input name="start" type="time" defaultValue={ev.input.start} aria-label="Começa" required className="w-full" />
              </label>
              <label className="flex min-w-0 flex-[1_1_8rem] flex-col gap-2 text-sm text-muted">Termina
                <input name="end" type="time" defaultValue={ev.input.end} aria-label="Termina" required className="w-full" />
              </label>
            </div>
          )}
          {ev.eid && <>
            <input type="hidden" name="eid" value={ev.eid} />
            <input type="hidden" name="cal" value={ev.cal} />
            <input type="hidden" name="before" value={JSON.stringify(ev.input)} />
          </>}
          {error && <p role="alert" className="break-words text-sm text-fg">{error}</p>}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
            {ev.eid ? (
              <button formAction={remove} formNoValidate disabled={busy || !canWrite}
                onClick={(e) => { if (!confirm(`Apagar "${ev.input.title}" do Google Agenda?`)) e.preventDefault(); }}
                className="btn-ghost">Apagar</button>
            ) : <span />}
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => ref.current?.close()} className="btn-secondary">Cancelar</button>
              <button disabled={busy || !canWrite} className="btn-primary">
                {saving ? "Salvando…" : "Salvar"}
              </button>
            </div>
          </div>
        </form>
      )}
    </dialog>
  );
}
