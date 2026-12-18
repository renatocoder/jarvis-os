"use client";
import { useCallback, useEffect, useRef, useState, useTransition, type CSSProperties } from "react";
import { spotifyControl, spotifyPlay, spotifySearch, spotifySetting, spotifyState, type Music as M } from "@/app/spotify/actions";
import { IconNext, IconPause, IconPlay, IconPrev, IconRepeat, IconShuffle, IconVolume } from "./Icons";

const clock = (ms: number) => { const s = Math.floor(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
const pill = "grid min-h-11 min-w-11 shrink-0 place-items-center rounded-full text-fg transition-colors hover:bg-raised disabled:bg-raised disabled:text-muted";
const side = "relative grid min-h-11 min-w-11 shrink-0 place-items-center rounded-full text-muted transition-colors hover:bg-raised hover:text-fg disabled:bg-raised disabled:text-muted";

// Player do Spotify, flutuante em todas as telas (fica no layout). Consulta a cada 5 s com o popup aberto e a cada 15 s fechado,
// sempre só com a aba visível. Entre as consultas a barra de progresso anda sozinha.
const Dot = () => <span aria-hidden className="absolute bottom-0.5 left-1/2 size-1 -translate-x-1/2 rounded-full bg-ink" />;
// Equalizador: três barras que só existem enquanto toca (a barra parada diz "pausado" sem texto).
const Eq = () => (
  <span aria-hidden className="flex h-3 shrink-0 items-end gap-px">
    {[0, 1, 2].map((i) => <span key={i} className="h-full w-0.5 origin-bottom animate-[eq_900ms_ease-in-out_infinite] rounded-full bg-ink motion-reduce:animate-none" style={{ animationDelay: `${i * 160}ms` }} />)}
  </span>
);

export function Music() {
  const [m, setM] = useState<M>({});
  const [loaded, setLoaded] = useState(false);
  const [open, setOpen] = useState(false);
  const [lists, setLists] = useState(false);
  const [q, setQ] = useState("");
  const [vol, setVol] = useState<number | null>(null);
  const [at, setAt] = useState(0); // quando o progresso foi lido
  const [t, setT] = useState(0); // relógio local, anda 1 s por vez
  const [pending, start] = useTransition();
  const box = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const apply = useCallback((r: M) => { const d = Date.now(); setAt(d); setT(d); setLoaded(true); setM((o) => ({ ...o, ...r, error: r.error })); }, []);

  useEffect(() => {
    let first = true;
    const poll = () => { if (document.visibilityState === "visible") spotifyState(first).then((r) => { if (r.connected) first = false; apply(r); }).catch(() => apply({ error: "Não foi possível atualizar o Spotify. Tente novamente." })); };
    poll();
    const id = setInterval(poll, open ? 5000 : 15000);
    document.addEventListener("visibilitychange", poll);
    return () => { clearInterval(id); document.removeEventListener("visibilitychange", poll); };
  }, [open, apply]);

  useEffect(() => { // anda a barra de progresso
    if (!open || !m.now?.playing) return;
    const id = setInterval(() => setT(Date.now()), 1000);
    return () => clearInterval(id);
  }, [open, m.now?.playing]);

  useEffect(() => { // abriu: avisa o resto da tela; o menu "Mais" abrindo fecha o player
    if (open) window.dispatchEvent(new CustomEvent("jarvis:overlay", { detail: "music" }));
    const off = (e: Event) => (e as CustomEvent).detail !== "music" && setOpen(false);
    window.addEventListener("jarvis:overlay", off);
    return () => window.removeEventListener("jarvis:overlay", off);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    panel.current?.focus();
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); trigger.current?.focus(); } };
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("keydown", esc);
    document.addEventListener("pointerdown", away);
    return () => { document.removeEventListener("keydown", esc); document.removeEventListener("pointerdown", away); };
  }, [open]);

  const act = (f: () => Promise<M>) => start(async () => {
    setVol(null);
    try { apply(await f()); }
    catch { apply({ error: "Não foi possível concluir a ação. Confira o Spotify e tente novamente." }); }
  });
  const n = m.now;
  const progress = n ? Math.max(0, Math.min(n.duration, n.progress + (n.playing ? t - at : 0))) : 0;
  const btn = pill;
  return (
    <div ref={box} className="music-flutuante pointer-events-none fixed bottom-[calc(5rem+env(safe-area-inset-bottom))] right-4 z-30 flex max-h-[calc(100dvh-6rem-env(safe-area-inset-bottom)-env(safe-area-inset-top))] max-w-[calc(100vw-2rem)] flex-col items-end gap-2 md:bottom-6 md:right-6 md:max-h-[calc(100dvh-3rem)]">
      {(
        <div ref={panel} id="music-panel" role="dialog" aria-label="Música" tabIndex={-1} inert={!open}
          className={`material-backdrop pointer-events-auto relative min-h-0 w-[min(21rem,calc(100vw-2rem))] overflow-y-auto overscroll-contain rounded-2xl border border-line p-4 transition-[opacity,visibility] duration-200 motion-reduce:transition-none ${open ? "visible opacity-100" : "invisible hidden opacity-0"}`}>
          <div className="relative">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="section">Música</h2>
            <button type="button" className="btn-ghost" onClick={() => { setOpen(false); trigger.current?.focus(); }}>Fechar</button>
          </div>
          {!loaded ? <div aria-busy="true" className="space-y-3">
            <div aria-hidden className="skel aspect-[2/1] rounded-xl" />
            <p role="status" className="text-sm text-muted">Carregando Spotify…</p>
          </div> : !m.connected ? (
            m.ready
              ? <div className="space-y-2"><p className="text-fg">Spotify desconectado.</p><p className="text-sm text-muted">Conecte sua conta pelo computador para ouvir e controlar suas músicas.</p><a href="/api/spotify/login" className="btn-secondary">Conectar Spotify</a></div>
              : <div className="space-y-2"><p className="text-fg">Spotify indisponível.</p><p className="text-sm text-muted">Configure a integração do Spotify no computador para conectar sua conta.</p></div>
          ) : (
            <>
              {n?.art
                // eslint-disable-next-line @next/next/no-img-element
                ? <img key={n.art} src={n.art} alt="" className="aspect-square w-full animate-[fade_200ms_ease-out] rounded-xl object-cover motion-reduce:animate-none" />
                : <div className="grid aspect-[2/1] w-full place-items-center rounded-xl bg-raised text-sm text-muted">Nada tocando</div>}
              <div key={n ? `${n.title}${n.artist}` : "vazio"} className="mt-3 animate-[rise_200ms_ease-out] motion-reduce:animate-none">
                <p className="break-words text-lg font-semibold text-ink">{n ? n.title : "Escolha uma playlist ou busque"}</p>
                <p className="break-words text-sm text-muted">{n ? n.artist : "Abra o Spotify em algum aparelho para começar."}</p>
              </div>
              <div className="mt-3">
                <progress className="progresso" value={progress} max={n?.duration || 1} aria-label="Progresso da música" aria-valuetext={`${clock(progress)} de ${clock(n?.duration ?? 0)}`} />
                <div aria-hidden className="mt-1 flex flex-wrap justify-between gap-2 text-xs text-muted tabular-nums"><span>{clock(progress)}</span><span>{clock(n?.duration ?? 0)}</span></div>
              </div>
              <div className="mt-3 flex flex-wrap items-center justify-center gap-1">
                <button className={`${side} relative ${n?.shuffle ? "!text-ink" : ""}`} disabled={pending || !n} aria-pressed={!!n?.shuffle} aria-label="Aleatório" onClick={() => act(() => spotifySetting("shuffle", String(!n?.shuffle)))}><IconShuffle />{n?.shuffle && <Dot />}</button>
                <button className={btn} disabled={pending} aria-label="Anterior" onClick={() => act(() => spotifyControl("previous"))}><IconPrev className="size-6" /></button>
                <button className="relative grid size-14 shrink-0 place-items-center rounded-full bg-accent text-on-accent transition-colors duration-200 disabled:bg-raised disabled:text-muted" disabled={pending}
                  aria-label={n?.playing ? "Pausar" : "Tocar"} onClick={() => act(() => spotifyControl(n?.playing ? "pause" : "play"))}>
                  <IconPause className={`absolute size-6 transition-[opacity,transform] duration-200 ${n?.playing ? "scale-100 opacity-100" : "scale-50 opacity-0"}`} />
                  <IconPlay className={`absolute size-6 transition-[opacity,transform] duration-200 ${n?.playing ? "scale-50 opacity-0" : "scale-100 opacity-100"}`} />
                </button>
                <button className={btn} disabled={pending} aria-label="Próxima" onClick={() => act(() => spotifyControl("next"))}><IconNext className="size-6" /></button>
                <button className={`${side} relative ${n && n.repeat !== "off" ? "!text-ink" : ""}`} disabled={pending || !n} aria-label={`Repetir: ${n?.repeat ?? "off"}`}
                  onClick={() => act(() => spotifySetting("repeat", n?.repeat === "off" ? "context" : n?.repeat === "context" ? "track" : "off"))}>
                  <IconRepeat />{n && n.repeat !== "off" && n.repeat !== "track" && <Dot />}{n?.repeat === "track" && <span className="absolute right-1.5 top-1 text-xs font-semibold">1</span>}
                </button>
              </div>
              {n?.volume != null && (
                <label className="mt-2 flex items-center gap-2 text-muted">
                  <IconVolume className="size-4 shrink-0" />
                  <input type="range" min={0} max={100} value={vol ?? n.volume} aria-label="Volume"
                    className="min-h-11 w-full cursor-pointer appearance-none rounded-xl border-muted bg-transparent [&::-webkit-slider-runnable-track]:h-1 [&::-webkit-slider-runnable-track]:rounded-full [&::-webkit-slider-runnable-track]:bg-[image:var(--fill)] [&::-moz-range-track]:h-1 [&::-moz-range-track]:rounded-full [&::-moz-range-track]:bg-[image:var(--fill)] [&::-webkit-slider-thumb]:-mt-1 [&::-webkit-slider-thumb]:size-3 [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-[var(--c-ink)] [&::-moz-range-thumb]:size-3 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:border-0 [&::-moz-range-thumb]:bg-[var(--c-ink)]"
                    style={{ "--fill": `linear-gradient(to right, var(--c-ink) calc(6px + (100% - 12px) * ${(vol ?? n.volume) / 100}), color-mix(in srgb, currentColor 30%, transparent) 0)` } as CSSProperties}
                    onChange={(e) => setVol(Number(e.target.value))}
                    onPointerUp={() => vol != null && act(() => spotifySetting("volume", String(vol)))}
                    onKeyUp={() => vol != null && act(() => spotifySetting("volume", String(vol)))} />
                </label>
              )}
              <form className="mt-3" onSubmit={(e) => { e.preventDefault(); act(() => spotifySearch(q)); }}>
                <label htmlFor="music-search" className="mb-2 block text-sm text-muted">Buscar música</label>
                <input id="music-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nome da música ou artista"
                  className="w-full" />
              </form>
              {(m.tracks?.length ?? 0) > 0 && (
                <ul className="mt-2 divide-y divide-line">
                  {m.tracks!.map((t, i) => (
                    <li key={t.uri} style={{ animationDelay: `${Math.min(i, 8) * 20}ms` }} className="animate-[rise_200ms_ease-out_both] motion-reduce:animate-none"><button disabled={pending} onClick={() => act(() => spotifyPlay(t.uri))} className="block min-h-11 min-w-11 w-full rounded-xl px-2 py-3 text-left text-sm hover:bg-raised disabled:text-muted">
                      <span className="block break-words">{t.title}</span><span className="block break-words text-muted">{t.artist}</span>
                    </button></li>
                  ))}
                </ul>
              )}
              {!m.tracks?.length && (m.playlists?.length ?? 0) > 0 && (
                <div className="mt-3">
                  <button onClick={() => setLists(!lists)} aria-expanded={lists}
                    className="btn-secondary w-full justify-between">
                    Playlists <svg viewBox="0 0 24 24" aria-hidden className={`size-4 shrink-0 fill-none stroke-current transition-transform duration-200 motion-reduce:transition-none ${lists ? "rotate-180" : ""}`} strokeWidth={1.75} strokeLinecap="round" strokeLinejoin="round"><path d="m6 9 6 6 6-6" /></svg>
                  </button>
                  <div className={`grid transition-[grid-template-rows] duration-200 motion-reduce:transition-none ${lists ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}>
                    <ul inert={!lists} className="mt-2 max-h-48 min-h-0 divide-y divide-line overflow-y-auto">
                      {m.playlists!.map((p) => (
                        <li key={p.uri}><button disabled={pending} onClick={() => { act(() => spotifyPlay(p.uri)); setLists(false); }}
                          className="block min-h-11 min-w-11 w-full break-words rounded-xl px-2 py-3 text-left text-sm text-muted hover:bg-raised hover:text-ink disabled:text-muted">{p.name}</button></li>
                      ))}
                    </ul>
                  </div>
                </div>
              )}
            </>
          )}
          {m.error && <div role="alert" className="mt-3 space-y-2 border-t border-line pt-3">
            <p className="break-words text-sm text-fg">{m.error}</p>
            <p className="text-sm text-muted">Confira a conexão e abra o Spotify em um aparelho. Depois, tente novamente.</p>
            <button type="button" className="btn-secondary" disabled={pending} onClick={() => act(() => spotifyState(true))}>Tentar de novo</button>
          </div>}
          </div>
        </div>
      )}
      <div className={`material-backdrop pointer-events-auto flex max-w-full shrink-0 flex-wrap items-center justify-end gap-1 rounded-2xl border p-1 text-sm transition-colors duration-200 ${n?.playing ? "border-muted text-ink" : "border-line text-muted"}`}>
        <button ref={trigger} onClick={() => setOpen(!open)} aria-expanded={open} aria-controls="music-panel" aria-label={`${open ? "Fechar" : "Abrir"} player${n ? `: ${n.title} · ${n.artist}` : " de música"}`} title={n ? `${n.title} · ${n.artist}` : "Música"} className="flex min-h-11 min-w-11 flex-1 items-center gap-2 rounded-xl px-2 py-2 hover:bg-raised hover:text-fg">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {n?.art ? <img src={n.art} alt="" className="size-8 shrink-0 rounded-full object-cover" /> : <span className="grid size-8 shrink-0 place-items-center"><IconPlay /></span>}
          <span className="min-w-0 max-w-[9rem] break-words">{n ? n.title : "Música"}</span>
          {n?.playing && <Eq />}
        </button>
        {m.connected && (
          <>
            <button className={pill} disabled={pending} aria-label="Anterior" onClick={() => act(() => spotifyControl("previous"))}><IconPrev className="size-4" /></button>
            <button className={pill} disabled={pending} aria-label={n?.playing ? "Pausar" : "Tocar"} onClick={() => act(() => spotifyControl(n?.playing ? "pause" : "play"))}>{n?.playing ? <IconPause className="size-4" /> : <IconPlay className="size-4" />}</button>
            <button className={pill} disabled={pending} aria-label="Próxima" onClick={() => act(() => spotifyControl("next"))}><IconNext className="size-4" /></button>
          </>
        )}
      </div>
    </div>
  );
}
