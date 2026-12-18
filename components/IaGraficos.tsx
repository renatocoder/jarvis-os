"use client";
import { useState, useSyncExternalStore, type CSSProperties } from "react";
import { TIPOS, duracao, estadoNos, maiorDuracao, segmentos, type Etapa, type FaseReg, type Modo, type No } from "@/lib/ia-fases";

export type ItemFlow = { id: string; pedido: string; dev: string; rodando: boolean; modo: Modo; falhaEm?: Etapa; fases: FaseReg[] };

const COR: Record<string, string> = { claude: "var(--c-g3)", codex: "var(--c-g1)", local: "var(--c-muted)" };
type EstiloCor = CSSProperties & { "--cor": string };

// Relógio externo: só o callback do setInterval mexe nele; useSyncExternalStore re-renderiza (sem setState em effect).
let agora = 0;
const ouvintes = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;
function assinar(cb: () => void) {
  ouvintes.add(cb);
  if (!timer) timer = setInterval(() => { agora = Date.now(); ouvintes.forEach((f) => f()); }, 1000);
  return () => { ouvintes.delete(cb); if (ouvintes.size === 0 && timer) { clearInterval(timer); timer = undefined; } };
}
const lerAgora = () => agora;
const lerServidor = () => 0;

const fmt = (ms: number) => { const s = Math.round(ms / 1000); return s >= 60 ? `${Math.floor(s / 60)}m${String(s % 60).padStart(2, "0")}` : `${s}s`; };

// Gráficos da aba /ia: linha do tempo (escala comum) e fluxo. SVG/CSS puro; o servidor reenvia os dados via AutoRefresh.
export function IaGraficos({ itens, servidorAgora, log = "" }: { itens: ItemFlow[]; servidorAgora: number; log?: string }) {
  const [vista, setVista] = useState<"tempo" | "fluxo">("tempo");
  const relogio = useSyncExternalStore(assinar, lerAgora, lerServidor);
  const t = relogio || servidorAgora;
  const maior = maiorDuracao(itens.map((i) => i.fases), t);
  const aba = (v: "tempo" | "fluxo", nome: string) => (
    <button type="button" onClick={() => setVista(v)} aria-pressed={vista === v}
      className={vista === v ? "btn-primary" : "btn-secondary"}>{nome}</button>
  );
  return (
    <section className="card space-y-3 p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-medium">O que cada agente faz</h2>
        <div className="flex gap-2">{aba("tempo", "Linha do tempo")}{aba("fluxo", "Fluxo")}</div>
      </div>
      {itens.length === 0 && <p className="text-sm text-muted">Sem tarefas com fases gravadas ainda.</p>}
      {vista === "tempo" && itens.length > 0 && (
        <div className="space-y-3">
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
            {Object.entries(COR).map(([k, c]) => <span key={k} className="flex items-center gap-1"><span className="inline-block size-2.5 rounded-sm" style={{ background: c }} />{k}</span>)}
            <span>fases: {TIPOS.join(" · ")}</span>
          </div>
          {itens.map((i) => (
            <div key={i.id} className="space-y-1">
              <p className="truncate text-xs text-muted">{i.rodando ? "● " : ""}{i.dev} · {i.pedido.slice(0, 60)} · {fmt(duracao(i.fases, t))}</p>
              <div className="flex h-6 w-full overflow-hidden rounded bg-panel" role="img" aria-label={`${i.pedido.slice(0, 60)}: ${segmentos(i.fases, t).map((s) => `${s.tipo} ${fmt(s.dur)}`).join(", ")}`}>
                {segmentos(i.fases, t).map((s, k) => (
                  <div key={k} title={`${s.tipo} (${s.fornecedor}) ${fmt(s.dur)}`}
                    className="h-full overflow-hidden whitespace-nowrap border-r border-bg px-1 text-[11px] leading-6 text-ink motion-safe:transition-[width] motion-safe:duration-1000 motion-safe:ease-linear"
                    style={{ width: `${(s.dur / maior) * 100}%`, background: `color-mix(in srgb, ${COR[s.fornecedor] ?? COR.local} 20%, var(--c-bg))` }}>
                    {s.tipo}
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
      {vista === "fluxo" && log && (
        <div className="rounded-lg bg-panel p-3">
          <p className="mb-1 text-xs text-muted">{itens.some((i) => i.rodando) ? "● Ao vivo · comunicação entre os agentes" : "Última comunicação entre os agentes"}</p>
          <pre className="max-h-40 overflow-auto whitespace-pre-wrap text-[11px] leading-4 text-muted">{log}</pre>
        </div>
      )}
      {vista === "fluxo" && (
        <div className="space-y-4 overflow-x-auto pb-2">
          {itens.map((i) => {
            const nos = estadoNos(i.fases, i.modo, t, i.falhaEm);
            const cor = (n: No) => COR[n.fornecedor ?? i.dev] ?? COR.local;
            return (
              <div key={i.id} className="w-max space-y-1">
                <p className="max-w-[40rem] truncate text-xs text-muted">{i.rodando ? "● " : ""}{i.dev} · {i.pedido.slice(0, 60)}</p>
                <div className="flex items-center">
                  {nos.map((n, k) => (
                    <div key={n.etapa} className="flex items-center">
                      {k > 0 && (
                        <div aria-hidden className="relative h-0.5 w-10 shrink-0 bg-line" style={nos[k - 1].estado === "feito" || n.estado !== "futuro" ? { background: cor(nos[k - 1]) } : undefined}>
                          {n.estado === "ativo" && <span className="pipe-ponto" style={{ "--cor": cor(nos[k - 1]) } as EstiloCor} />}
                          <span className="absolute -right-0.5 -top-[4px] text-[11px] leading-none text-muted">▶</span>
                        </div>
                      )}
                      <div title={`${n.etapa} (${n.fornecedor ?? i.dev})`}
                        className={`w-24 shrink-0 rounded-lg border px-2 py-1.5 text-center ${n.estado === "ativo" ? "pipe-ativo" : ""} ${n.estado === "futuro" ? "border-line bg-panel opacity-40" : n.estado === "falha" ? "border-down" : ""}`}
                        style={{ "--cor": cor(n), ...(n.estado === "falha" ? { background: "color-mix(in srgb, var(--c-down) 20%, transparent)" } : n.estado === "feito" || n.estado === "ativo" ? { borderColor: cor(n), background: n.estado === "feito" ? `color-mix(in srgb, ${cor(n)} 35%, transparent)` : undefined } : {}) } as EstiloCor}>
                        <p className="text-xs font-medium">{n.etapa}</p>
                        <p className="text-[11px] text-muted">{n.fornecedor ?? i.dev}</p>
                        <p className="text-[11px] text-muted">{n.dur === null ? "–" : fmt(n.dur)}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}
