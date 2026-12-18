"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { luzBrilho, luzCor, luzEstado, luzModo, luzTemp, toggleLuz } from "@/app/actions";

type Estado = { on: boolean; mode: string; bright: number; temp: number; h: number; s: number; v: number };
const modos = [["white", "Branca"], ["colour", "Colorida"], ["scene", "Cena"]] as const;

export default function LuzControles() {
  const [estado, setEstado] = useState<Estado | null>(null);
  const [semResposta, setSemResposta] = useState(false);
  const [pending, start] = useTransition();
  const drag = useRef<Record<string, Estado | null>>({});
  useEffect(() => {
    void luzEstado().then((r) => { setSemResposta(!r); if (r) setEstado(r); }).catch(() => setSemResposta(true));
  }, []);

  function act(f: () => Promise<Estado | null>, rollback?: Estado) {
    start(async () => {
      try { const r = await f(); setSemResposta(!r); if (r) setEstado(r); else if (rollback) setEstado(rollback); }
      catch { setSemResposta(true); if (rollback) setEstado(rollback); }
    });
  }
  const s = estado;
  const slider = (label: string, key: "bright" | "temp" | "h" | "s" | "v", value: number, min: number, max: number, onFinal: (n: number, before: Estado) => void, style?: React.CSSProperties) => {
    const commit = (n: number) => { const before = drag.current[label]; if (before) onFinal(n, before); drag.current[label] = null; };
    return <label key={label} className="block text-xs text-muted">
      <span className="mb-1 flex justify-between"><span>{label}</span><span className="tabular-nums">{value}</span></span>
      <input type="range" min={min} max={max} value={value} aria-label={label} style={style} disabled={pending}
        className="h-2 w-full cursor-pointer accent-[var(--c-ink)]"
        onPointerDown={() => { drag.current[label] = s; }}
        onChange={(e) => setEstado((v) => v ? { ...v, [key]: Number(e.target.value) } : v)}
        onPointerUp={(e) => commit(Number(e.currentTarget.value))}
        onPointerCancel={() => { const before = drag.current[label]; if (before) setEstado(before); drag.current[label] = null; }}
        onKeyDown={() => { if (!drag.current[label]) drag.current[label] = s; }}
        onKeyUp={(e) => { if (["ArrowLeft", "ArrowRight", "Home", "End", "PageUp", "PageDown"].includes(e.key)) commit(Number(e.currentTarget.value)); }}
        onBlur={() => { const before = drag.current[label]; if (before) setEstado(before); drag.current[label] = null; }} />
    </label>;
  };
  const commit = (f: (n: number) => Promise<Estado | null>) => (n: number, before: Estado) => act(() => f(n), before);
  return <section aria-label="Controle da lâmpada" className="border-t border-line pt-4">
    <div className="mb-4 flex items-center justify-between"><h2 className="font-medium text-ink">Lâmpada</h2><button disabled={pending || !s} onClick={() => act(toggleLuz, s ?? undefined)} aria-pressed={s?.on} className="btn-secondary disabled:opacity-50">{s?.on ? "Apagar" : "Acender"}</button></div>
    {!s ? <p role="status" className="text-sm text-muted">{semResposta ? "sem resposta da lâmpada" : "Conectando…"}</p> : <div className="space-y-4">
      {slider("Brilho", "bright", s.bright, 1, 100, commit(luzBrilho))}
      {slider("Temperatura", "temp", s.temp, 0, 100, commit(luzTemp), { background: "linear-gradient(to right, var(--c-g3), var(--c-panel), var(--c-g1))" })}
      <div className="space-y-3 border-t border-line pt-3"><p className="text-xs font-medium text-fg">Cor</p>
        {slider("Matiz", "h", s.h, 0, 359, (n, b) => act(() => luzCor(n, b.s, b.v), b), { background: "linear-gradient(to right, var(--c-down), var(--c-g9), var(--c-up), var(--c-g10), var(--c-g8), var(--c-g7), var(--c-down))" })}
        {slider("Saturação", "s", s.s, 0, 100, (n, b) => act(() => luzCor(b.h, n, b.v), b))}
        {slider("Valor", "v", s.v, 1, 100, (n, b) => act(() => luzCor(b.h, b.s, n), b))}
      </div>
      <div><p className="mb-2 text-xs text-muted">Modo</p><div className="grid grid-cols-3 gap-1 rounded-xl bg-raised p-1">{modos.map(([id, nome]) => <button key={id} disabled={pending} onClick={() => act(() => luzModo(id), s)} aria-pressed={s.mode === id} className={`min-h-11 rounded-lg px-2 py-2 text-xs transition-colors motion-reduce:transition-none ${s.mode === id ? "bg-panel text-ink shadow" : "text-muted hover:text-fg"}`}>{nome}</button>)}</div></div>
      {semResposta && <p role="status" className="text-sm text-muted">sem resposta da lâmpada</p>}
    </div>}
  </section>;
}
