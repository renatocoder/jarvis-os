"use client";
import Link from "next/link";
import ValoresToggle from "./ValoresToggle";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { ago } from "@/lib/format";
import { ativo, CELULAR, FINANCE, MAIS, MAIS_CELULAR, maisAtivo, PRINCIPAL, seloAvisos } from "@/lib/nav";
import type { IconeNav, ItemNav } from "@/lib/nav";
import { IconBell, IconBook, IconBot, IconBriefcase, IconChat, IconCheck, IconGraph, IconGrowth, IconHeart, IconHome, IconList, IconMail, IconMore, IconRefresh, IconStudy, IconWallet } from "./Icons";

const ICONES = {
  home: IconHome, check: IconCheck, book: IconBook, briefcase: IconBriefcase,
  heart: IconHeart, wallet: IconWallet, study: IconStudy, mail: IconMail,
  growth: IconGrowth, list: IconList, bot: IconBot, graph: IconGraph, bell: IconBell, chat: IconChat,
} satisfies Record<IconeNav, typeof IconHome>;

// Dado do banco com mais de 12 h: vale pedir atualização no Meu Pluggy.
const isOld = (iso?: string) => !iso || Date.now() - new Date(iso).getTime() > 12 * 3600_000;
const openChat = (botao: HTMLButtonElement) => window.dispatchEvent(new CustomEvent("jarvis:chat", { detail: botao }));
const foco = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
const iconBtn = `hit grid size-11 place-items-center rounded-full text-muted transition-colors motion-reduce:transition-none hover:bg-raised hover:text-fg disabled:opacity-50 ${foco}`;
const grupo = "rounded-2xl bg-raised px-3";
const separador = "border-t border-line first:border-t-0";
const linha = `flex min-h-11 w-full items-center gap-3 rounded-xl px-1.5 py-2 text-sm text-muted transition-colors motion-reduce:transition-none hover:bg-bg/60 hover:text-fg aria-[current=page]:text-ink ${foco}`;

export default function Nav() {
  const path = usePathname();
  const router = useRouter();
  const [state, setState] = useState<"idle" | "busy" | string>("idle");
  const [stale, setStale] = useState(false);
  // Guarda a rota em que o menu abriu: ao navegar, ele fecha sozinho (sem efeito).
  const [moreAt, setMoreAt] = useState<string | null>(null);
  const more = moreAt === path;
  const moreButton = useRef<HTMLButtonElement>(null);
  const desktopMoreButton = useRef<HTMLButtonElement>(null);
  const [desktopMore, setDesktopMore] = useState<{ path: string; aberto: boolean } | null>(null);
  const maisDesktop = desktopMore?.path === path ? desktopMore.aberto : maisAtivo(path);
  const active = (href: string) => ativo(path, href);
  const maisCelular = MAIS_CELULAR.some((item) => "href" in item && active(item.href));
  const slot = more || maisCelular ? CELULAR.length : CELULAR.findIndex((item) => active(item.href));
  const setMore = useCallback((v: boolean) => {
    setMoreAt(v ? path : null);
    if (v) window.dispatchEvent(new CustomEvent("jarvis:overlay", { detail: "more" })); // fecha o player de música
  }, [path]);
  useEffect(() => { // o player abriu: o menu cede
    const off = (e: Event) => (e as CustomEvent).detail !== "more" && setMoreAt(null);
    window.addEventListener("jarvis:overlay", off);
    return () => window.removeEventListener("jarvis:overlay", off);
  }, []);
  useEffect(() => {
    if (!more) return;
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setMore(false);
      moreButton.current?.focus();
    };
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [more, setMore]);

  // O servidor sincroniza sozinho; a tela só relê o banco local a cada minuto (sem atropelar quem está digitando).
  useEffect(() => {
    const t = setInterval(() => {
      if (!(document.activeElement instanceof HTMLInputElement)) router.refresh();
    }, 60_000);
    return () => clearInterval(t);
  }, [router]);

  // Sino: conta de avisos não lidos, só com a aba visível (a cada 30 s, ao voltar à aba e ao trocar de rota).
  const [avisos, setAvisos] = useState(0);
  useEffect(() => {
    const buscar = () => {
      if (document.visibilityState !== "visible") return;
      fetch("/api/avisos", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => d && setAvisos(d.naoLidos))
        .catch(() => {});
    };
    buscar();
    const t = setInterval(buscar, 30_000);
    document.addEventListener("visibilitychange", buscar);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", buscar); };
  }, [path]);
  const selo = seloAvisos(avisos);
  const rotuloAvisos = `Avisos (${avisos} não lidos)`;
  const rotuloMais = avisos > 0 ? `Mais, ${avisos} avisos não lidos` : "Mais";

  const post = () => fetch("/api/sync", { method: "POST" }).then((r) => r.json()).catch(() => ({ error: "sem conexão com o servidor" }));

  // A Pluggy só busca no banco do Meu Pluggy 1x/24h e recusa forçar; então mostra a idade real do dado.
  async function sync() {
    setState("busy");
    const r = await post();
    router.refresh();
    if (r.error) return done(`Não foi possível sincronizar: ${r.error}`);
    const old = isOld(r.bankUpdatedAt);
    setStale(old);
    setState(r.bankUpdatedAt ? `Banco atualizado ${ago(r.bankUpdatedAt)}` : "Dados atualizados");
    if (!old) done();
  }

  // Ele atualiza no site do Meu Pluggy; aqui pergunta a cada 15 s (até 5 min) e só sincroniza quando o dado novo chegar.
  async function refreshAtSource() {
    window.open("https://meu.pluggy.ai", "_blank", "noopener");
    setStale(false);
    setState("Esperando o banco… atualize no Meu Pluggy");
    const check = () => fetch("/api/sync").then((r) => r.json()).catch(() => ({}));
    const before = (await check()).bankUpdatedAt;
    for (let i = 0; i < 20; i++) {
      await new Promise((ok) => setTimeout(ok, 15_000));
      const r = await check();
      if (r.bankUpdatedAt && r.bankUpdatedAt !== before) {
        await post();
        router.refresh();
        return done("Dados novos do banco");
      }
    }
    done("O banco ainda não mandou dados novos. Tente de novo mais tarde.");
  }

  function done(msg?: string) {
    if (msg) setState(msg);
    setTimeout(() => { setState("idle"); setStale(false); }, 6000);
  }

  const exact = (href: string) => path === href;
  const busy = state === "busy";
  const financeiro = active("/financeiro");

  function entrada(item: ItemNav, celular = false) {
    const Icon = ICONES[item.icone];
    if (item.acao === "chat") {
      return (
        <button type="button" onClick={(e) => {
          const origem = celular ? moreButton.current : e.currentTarget;
          if (celular) setMore(false);
          openChat(origem ?? e.currentTarget);
        }} aria-haspopup="dialog" aria-controls="jarvis-chat" className={linha}>
          <Icon /> {item.rotulo}
        </button>
      );
    }
    return (
      <Link href={item.href} aria-label={item.href === "/avisos" ? rotuloAvisos : undefined}
        aria-current={active(item.href) ? "page" : undefined} className={linha}>
        <Icon /> {item.rotulo}
        {item.href === "/avisos" && selo && <span aria-hidden className="ml-auto grid min-w-5 place-items-center rounded-full bg-accent px-1.5 text-xs font-medium leading-5 text-on-accent">{selo}</span>}
        {active(item.href) && <span aria-hidden className="ml-auto size-1.5 shrink-0 rounded-full bg-ink" />}
      </Link>
    );
  }

  return (
    <>
      {/* Celular: barra de cima enxuta. */}
      <header className="vidro sticky top-0 z-20 flex items-center justify-between rounded-none! border-b border-line bg-bg/90 px-4 py-2 md:hidden">
        <span className="text-xl font-semibold tracking-tight">Jarvis</span>
        <div className="flex">
          <ValoresToggle />
          {financeiro && <button onClick={sync} disabled={busy} className={iconBtn} aria-label="Sincronizar bancos"><IconRefresh className={`size-[18px] motion-reduce:animate-none ${busy ? "animate-spin" : ""}`} /></button>}
          <button onClick={(e) => openChat(e.currentTarget)} aria-haspopup="dialog" aria-controls="jarvis-chat" className={iconBtn} aria-label="Abrir o chat do Jarvis"><IconChat /></button>
        </div>
      </header>

      {/* Celular: abas embaixo, como app de banco. Aberto o "Mais", a barra sobe acima do véu e leva o indicador junto. */}
      <nav aria-label="Seções" className={`vidro fixed inset-x-0 bottom-0 ${more ? "z-[45]" : "z-20"} grid grid-cols-6 rounded-none! border-t border-line bg-bg/90 pb-[env(safe-area-inset-bottom)] md:hidden`}>
        <span aria-hidden className="absolute left-0 top-0 h-0.5 w-1/6 transition-[transform,opacity] duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none"
          style={{ transform: `translateX(${slot * 100}%)`, opacity: slot < 0 ? 0 : 1 }}>
          <span className="mx-auto block h-full w-8 rounded-full bg-accent" />
        </span>
        {CELULAR.map(({ href, rotulo, icone }) => {
          const Icon = ICONES[icone];
          return (
            <Link key={href} href={href} aria-current={active(href) ? "page" : undefined}
              className={`flex min-h-11 min-w-0 flex-col items-center gap-1 px-0.5 py-2.5 text-xs text-muted transition-colors motion-reduce:transition-none aria-[current=page]:text-accent ${foco}`}>
              <Icon />
              <span className="max-w-full break-words text-center">{rotulo}</span>
            </Link>
          );
        })}
        <button ref={moreButton} type="button" onClick={() => setMore(!more)} aria-expanded={more} aria-controls="nav-mais-celular" aria-label={rotuloMais}
          data-on={maisCelular || undefined}
          className={`relative flex min-h-11 flex-col items-center gap-1 py-2.5 text-xs text-muted transition-colors motion-reduce:transition-none data-[on]:text-accent aria-expanded:text-accent ${foco}`}>
          {avisos > 0 && <span aria-hidden className="absolute right-2 top-1.5 size-1.5 rounded-full bg-accent" />}
          <IconMore className={`size-[18px] transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none ${more ? "rotate-90" : ""}`} />
          Mais
        </button>
      </nav>

      {/* Menu do "Mais": fora da <nav> (o blur dela viraria o bloco de contenção do fixed) e acima do player de música. */}
      <div aria-hidden onClick={() => setMore(false)}
        className={`fixed inset-0 z-40 bg-bg/70 transition-opacity duration-200 motion-reduce:transition-none md:hidden ${more ? "opacity-100" : "pointer-events-none opacity-0"}`} />
      <div id="nav-mais-celular" inert={!more}
        className={`vidro fixed bottom-[calc(env(safe-area-inset-bottom)+4.25rem)] right-2 z-50 max-h-[calc(100dvh-env(safe-area-inset-top)-env(safe-area-inset-bottom)-8rem)] w-60 max-w-[calc(100vw-1rem)] origin-bottom-right overflow-y-auto overscroll-contain p-1.5 transition-[opacity,transform,visibility] duration-150 motion-reduce:transition-none md:hidden ${more ? "visible translate-y-0 opacity-100" : "invisible translate-y-2 opacity-0"}`}>
        <ul aria-label="Mais seções" className={grupo}>
          {MAIS_CELULAR.map((item) => <li key={item.rotulo} className={separador}>{entrada(item, true)}</li>)}
        </ul>
      </div>

      {/* Computador: barra lateral. */}
      <aside onKeyDown={(e) => {
        if (e.key !== "Escape" || !maisDesktop) return;
        setDesktopMore({ path, aberto: false });
        desktopMoreButton.current?.focus();
      }} className="sticky top-0 hidden h-dvh w-[248px] shrink-0 flex-col overflow-y-auto border-r border-line px-4 py-6 md:flex">
        <div className="px-3 text-lg font-semibold tracking-tight">Jarvis</div>
        <nav aria-label="Seções" className="mt-8 space-y-4">
          <ul className={grupo}>
            {PRINCIPAL.map(({ href, rotulo, icone }) => {
              const Icon = ICONES[icone];
              return (
                <li key={href} className={separador}>
                  <Link href={href} aria-current={(href === "/financeiro" ? false : active(href)) || exact(href) ? "page" : undefined}
                    className={linha}>
                    <Icon /> {rotulo}
                  </Link>
                  {href === "/financeiro" && active(href) && (
                    <div className="ml-[2.1rem] mt-0.5 flex flex-col gap-0.5 border-l border-line pl-3">
                      {FINANCE.slice(1).map(([h, l]) => (
                        <Link key={h} href={h} aria-current={exact(h) ? "page" : undefined}
                          className={`flex min-h-11 items-center rounded-md px-2 py-1.5 text-sm text-muted transition-colors motion-reduce:transition-none hover:text-fg aria-[current=page]:text-ink ${foco}`}>{l}</Link>
                      ))}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          <div>
            <button ref={desktopMoreButton} type="button" onClick={() => setDesktopMore({ path, aberto: !maisDesktop })}
              aria-expanded={maisDesktop} aria-controls="nav-mais" aria-label={rotuloMais} data-on={maisAtivo(path) || undefined}
              className={`${linha} px-3 data-[on]:text-ink aria-expanded:text-ink`}>
              <IconMore className={`size-[18px] transition-transform duration-150 motion-reduce:transition-none ${maisDesktop ? "rotate-90" : ""}`} />
              Mais
              {avisos > 0 && <span aria-hidden className="ml-auto size-1.5 rounded-full bg-accent" />}
            </button>
            <ul id="nav-mais" hidden={!maisDesktop} className={`mt-2 ${grupo}`}>
              {MAIS.map((item) => <li key={item.rotulo} className={separador}>{entrada(item)}</li>)}
            </ul>
          </div>
        </nav>
        <div className="mt-auto space-y-1 pt-6">
          <ValoresToggle comRotulo />
          {financeiro && <button onClick={sync} disabled={busy} className={`flex min-h-11 w-full items-center gap-3 rounded-lg px-3 py-2 text-sm text-muted transition-colors motion-reduce:transition-none hover:bg-raised hover:text-fg disabled:opacity-60 ${foco}`}>
            <IconRefresh className={`size-[18px] motion-reduce:animate-none ${busy ? "animate-spin" : ""}`} /> {busy ? "Sincronizando…" : "Sincronizar bancos"}
          </button>}
        </div>
      </aside>

      {state !== "idle" && state !== "busy" && (
        <p role="status" className="fixed inset-x-4 bottom-20 z-30 mx-auto max-w-sm rounded-lg border border-line bg-raised px-4 py-3 text-center text-sm md:bottom-6 md:left-auto md:right-6 md:mx-0">
          {state}
          {stale && (
            <button onClick={refreshAtSource} className={`btn-secondary mt-2 block w-full ${foco}`}>
              Atualizar no Meu Pluggy
            </button>
          )}
          {stale && <button onClick={() => { setStale(false); setState("idle"); }} className={`mt-1 min-h-11 px-3 text-xs text-muted hover:text-fg ${foco}`}>Fechar</button>}
        </p>
      )}
    </>
  );
}
