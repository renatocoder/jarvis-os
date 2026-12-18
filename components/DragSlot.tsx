"use client";
import { useEffect, useRef, useState } from "react";
import { moveBlock, saveEventAction } from "@/app/actions";
import { setDue } from "@/app/tarefas/actions";
import type { EventOpen } from "./EventDialog";

// Arrastar no calendário, como no Notion Calendar: evento do Google (hora, dia, duração), bloco da rotina (hora)
// e tarefa (prazo, soltando num dia). Mouse arrasta depois de 4 px; no celular, segurar 400 ms e arrastar.
// rotina: start/text = o bloco como a tela viu (o servidor confere antes de mover).
export type Drag = { kind: "google"; open: EventOpen } | { kind: "rotina"; date: string; line: number; start: string; text: string };

const hm = (m: number) => `${String(Math.floor(Math.min(m, 1439) / 60)).padStart(2, "0")}:${String(Math.min(m, 1439) % 60).padStart(2, "0")}`;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const inside = (el: Element, x: number, y?: number) => {
  const r = el.getBoundingClientRect();
  return x >= r.left && x < r.right && (y == null || (y >= r.top && y < r.bottom));
};

type Hooks = { start(target: Element): void; move(dx: number, dy: number, x: number, y: number): void; end(): void; cancel(): void };

// Gesto comum. Os checks (formulários) ficam de fora: clicar neles continua marcando.
// Depois de arrastar, o clique que viria junto é engolido (não abre o evento).
function useDrag(ref: React.RefObject<HTMLDivElement | null>, h: Hooks, enabled = true) {
  const st = useRef<{ x: number; y: number; id: number; on: boolean; target: Element; timer?: ReturnType<typeof setTimeout> } | null>(null);
  const moved = useRef(false);

  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    // Arrastando com o dedo, a tela não rola; segurar não abre o menu do navegador.
    const tm = (e: TouchEvent) => { if (st.current?.on) e.preventDefault(); };
    const cm = (e: Event) => { if (st.current) e.preventDefault(); };
    el.addEventListener("touchmove", tm, { passive: false });
    el.addEventListener("contextmenu", cm);
    return () => { el.removeEventListener("touchmove", tm); el.removeEventListener("contextmenu", cm); };
  }, [ref, enabled]);

  const begin = () => {
    const s = st.current;
    if (!s) return;
    s.on = true;
    moved.current = true;
    try { ref.current?.setPointerCapture(s.id); } catch {}
    navigator.vibrate?.(10);
    h.start(s.target);
  };
  const stop = () => { clearTimeout(st.current?.timer); const s = st.current; st.current = null; return s; };

  if (!enabled) return {};
  return {
    onPointerDown(e: React.PointerEvent) {
      const t = e.target as Element;
      if (e.button !== 0 || t.closest("form")) return;
      moved.current = false;
      st.current = { x: e.clientX, y: e.clientY, id: e.pointerId, on: false, target: t };
      if (e.pointerType !== "mouse") st.current.timer = setTimeout(begin, 400);
    },
    onPointerMove(e: React.PointerEvent) {
      const s = st.current;
      if (!s) return;
      const dx = e.clientX - s.x, dy = e.clientY - s.y;
      if (!s.on) {
        if (Math.hypot(dx, dy) < (e.pointerType === "mouse" ? 4 : 8)) return;
        if (e.pointerType !== "mouse") { stop(); return; } // mexeu antes de segurar: é rolagem
        begin();
      }
      h.move(dx, dy, e.clientX, e.clientY);
    },
    onPointerUp() { if (stop()?.on) h.end(); },
    onPointerCancel() { if (stop()?.on) h.cancel(); },
    onClickCapture(e: React.MouseEvent) { if (moved.current) { e.stopPropagation(); e.preventDefault(); moved.current = false; } },
  };
}

// Item da grade de horas. A posição sai de s/e; arrastando (e depois de soltar, até a página atualizar) vale a nova.
export function DragSlot({ s, e, from, to, hour, day, drag, className, style, title, children }: {
  s: number; e: number; from: number; to: number; hour: number; day: string; drag?: Drag;
  className: string; style: React.CSSProperties; title: string; children: React.ReactNode;
}) {
  const [pos, setPos] = useState<{ s: number; e: number; dx: number; day: string } | null>(null);
  const [err, setErr] = useState("");
  const last = useRef(pos);
  const mode = useRef<"move" | "resize">("move");
  const set = (p: typeof pos) => { last.current = p; setPos(p); };
  const dur = e - s;
  const snap = (dy: number) => Math.round(dy / (hour / 4)) * 15;
  const ref = useRef<HTMLDivElement>(null);

  const gesture = useDrag(ref, {
    start(t) { mode.current = t.closest("[data-resize]") ? "resize" : "move"; setErr(""); },
    move(_, dy, x) {
      const d = snap(dy);
      if (mode.current === "resize") return set({ s, e: clamp(e + d, s + 15, to * 60), dx: 0, day });
      const ns = clamp(s + d, from * 60, to * 60 - dur);
      // Semana: o dia é a coluna sob o ponteiro (só evento do Google muda de dia).
      let nd = day, dx = 0;
      const own = ref.current?.closest("[data-day]");
      if (drag?.kind === "google" && own) {
        const col = [...(own.parentElement?.querySelectorAll(":scope > [data-day]") ?? [])].find((c) => inside(c, x));
        if (col) { nd = (col as HTMLElement).dataset.day!; dx = col.getBoundingClientRect().left - own.getBoundingClientRect().left; }
      }
      set({ s: ns, e: ns + dur, dx, day: nd });
    },
    async end() {
      const p = last.current;
      if (!drag || !p || (p.s === s && p.e === e && p.day === day)) return set(null);
      let r;
      if (drag.kind === "google") {
        const f = new FormData();
        const i = drag.open.input;
        f.set("title", i.title); f.set("date", p.day); f.set("start", hm(p.s)); f.set("end", hm(p.e));
        f.set("eid", drag.open.eid!); f.set("cal", drag.open.cal!); f.set("before", JSON.stringify(i));
        r = await saveEventAction(null, f);
      } else r = await moveBlock(drag.date, drag.line, hm(p.s), hm(p.e), { start: drag.start, text: drag.text });
      if (r.error) { set(null); setErr(r.error); }
    },
    cancel() { set(null); },
  }, !!drag);

  const cur = pos ?? { s, e, dx: 0, day };
  return (
    <div ref={ref} {...gesture} title={err ? `Não deu para mover: ${err}` : title}
      className={`${className} ${drag ? "touch-manipulation select-none" : ""} ${pos ? "z-20 shadow-lg ring-1 ring-muted" : ""} ${err ? "ring-2 ring-muted" : ""}`}
      style={{ ...style, top: ((cur.s - from * 60) / 60) * hour + 1, height: Math.max(((cur.e - cur.s) / 60) * hour - 2, 14), transform: cur.dx ? `translateX(${cur.dx}px)` : undefined }}>
      {children}
      {err && <span role="alert" className="card absolute left-0 top-full z-30 w-64 max-w-[calc(100vw-2rem)] !p-3 text-sm text-fg">Não deu para mover: {err}. Tente de novo.</span>}
      {pos && <span className="absolute right-1 top-0.5 z-[2] rounded-[var(--radius-card)] bg-panel px-2 text-xs text-fg">{hm(pos.s)}–{hm(pos.e)}</span>}
      {drag && <div data-resize aria-hidden className="absolute inset-x-0 bottom-0 z-[2] h-2 cursor-ns-resize" />}
    </div>
  );
}

// Tarefa arrastável: soltar sobre um dia ([data-day]: faixa "dia todo" ou coluna da grade) muda o prazo.
// Enquanto arrasta, uma cópia segue o ponteiro (fixa, pra não ser cortada pelo calendário).
export function DragTask({ file, className = "", children }: { file: string; className?: string; children: React.ReactNode }) {
  const [ghost, setGhost] = useState<{ x: number; y: number; w: number; ox: number; oy: number } | null>(null);
  const over = useRef<Element | null>(null);
  const mark = (t: Element | null) => {
    if (t === over.current) return;
    over.current?.removeAttribute("data-over");
    t?.setAttribute("data-over", "");
    over.current = t;
  };
  const ref = useRef<HTMLDivElement>(null);
  const handlers = useDrag(ref, {
    start() {
      const r = ref.current!.getBoundingClientRect();
      setGhost({ x: r.left, y: r.top, w: r.width, ox: r.left, oy: r.top });
    },
    move(dx, dy, x, y) {
      setGhost((gh) => gh && { ...gh, x: gh.ox + dx, y: gh.oy + dy });
      mark([...document.querySelectorAll("[data-day]")].find((c) => inside(c, x, y)) ?? null);
    },
    async end() {
      const day = (over.current as HTMLElement | null)?.dataset.day;
      mark(null);
      setGhost(null);
      if (day) await setDue(file, day).catch((e) => { console.error(e); alert("Não deu certo. Tente de novo."); });
    },
    cancel() { mark(null); setGhost(null); },
  });
  return (
    <>
      <div ref={ref} {...handlers} className={`touch-manipulation select-none ${ghost ? "opacity-40" : ""} ${className}`}>{children}</div>
      {ghost && (
        <div aria-hidden className="pointer-events-none fixed z-50 rounded-[var(--radius-card)] bg-panel shadow-lg ring-1 ring-muted"
          style={{ left: ghost.x, top: ghost.y, width: ghost.w }}>{children}</div>
      )}
    </>
  );
}

// Celular: tocar no nome da tarefa abre o seletor de data nativo; escolher muda o prazo.
export function DueButton({ file, due, className, children }: { file: string; due?: string; className?: string; children: React.ReactNode }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div className="relative min-w-0 flex-1">
      <button type="button" className={`min-h-11 w-full cursor-pointer text-left ${className ?? ""}`}
        onClick={() => { try { ref.current?.showPicker(); } catch { ref.current?.focus(); } }}>
        <span className="sr-only">Mudar prazo de </span>{children}
      </button>
      <input ref={ref} type="date" defaultValue={due} aria-label="Mudar prazo" tabIndex={-1}
        className="pointer-events-none absolute inset-0 opacity-0"
        onChange={(e) => { if (e.target.value) setDue(file, e.target.value).catch((err) => { console.error(err); alert("Não deu certo. Tente de novo."); }); }} />
    </div>
  );
}
