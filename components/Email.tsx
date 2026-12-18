"use client";
import { useActionState, useCallback, useEffect, useId, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { mailAction, sendAction, type SendResult } from "@/app/email/actions";
import { IconArchive, IconStar, IconTrash, IconUnread } from "./Icons";
import { Card, Linha } from "./ui";

// Resposta (`reply` = id da mensagem; o servidor relê o destinatário no Gmail) ou email novo (to + assunto).
// Enviar sempre pergunta antes: um clique errado não manda email.
export function Compose({ reply, to, submitClassName }: { reply?: string; to?: string; submitClassName: string }) {
  const [res, act, pending] = useActionState<SendResult | null, FormData>(sendAction, null);
  const id = useId();
  return (
    <form key={res?.ok ? res.at : "novo"} action={act} className="min-w-0 space-y-6"
      onSubmit={(e) => {
        const f = new FormData(e.currentTarget);
        if (!confirm(`Enviar para ${reply ? to : f.get("to")}?`)) e.preventDefault();
      }}>
      {reply && <input type="hidden" name="reply" value={reply} />}
      <div className="card lista-agrupada overflow-hidden [&_:focus-visible]:-outline-offset-2">
        {!reply && <>
          <Linha className="!block space-y-2 !py-4">
            <label htmlFor={`${id}-to`} className="block text-sm font-medium text-fg">Para</label>
            <input id={`${id}-to`} name="to" type="text" inputMode="email" placeholder="email@exemplo.com" aria-describedby={`${id}-hint`} required autoComplete="off" className="w-full" />
            <p id={`${id}-hint`} className="text-sm text-muted">Separe vários destinatários por vírgula.</p>
          </Linha>
          <Linha className="!block space-y-2 !py-4">
            <label htmlFor={`${id}-subject`} className="block text-sm font-medium text-fg">Assunto</label>
            <input id={`${id}-subject`} name="subject" placeholder="Assunto" required maxLength={300} autoComplete="off" className="w-full" />
          </Linha>
        </>}
        <Linha className="!block space-y-2 !py-4">
          <label htmlFor={reply ? "quick-reply" : `${id}-body`} className="block text-sm font-medium text-fg">{reply ? "Sua resposta" : "Mensagem"}</label>
          <textarea id={reply ? "quick-reply" : `${id}-body`} name="body" rows={reply ? 5 : 8} placeholder={reply ? "Sua resposta" : "Mensagem"} required maxLength={20000} className="block min-h-11 w-full min-w-0 resize-y rounded-xl border-1 border-muted bg-panel px-3 py-2.5 text-base leading-relaxed text-fg placeholder:text-muted focus:border-accent" />
        </Linha>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button className={submitClassName} disabled={pending}>{pending ? "Enviando…" : "Enviar"}</button>
        <span role="status" className="min-w-0 text-sm text-muted">{pending ? "Enviando email…" : res?.ok ? `Enviado para ${res.ok}.` : ""}</span>
        {res?.error && <span role="alert" className="w-full text-sm text-fg">{res.error}</span>}
      </div>
    </form>
  );
}

// ---- Leitura: ações, atalhos e atualização automática ----
type Current = { id: string; starred: boolean; unread: boolean } | null;

// `ids`: conversas da lista na ordem; `base`: "/email?box=…&q=…" (sem a conversa aberta).
export function MailTools({ ids, base, current }: { ids: string[]; base: string; current: Current }) {
  const router = useRouter();
  const [busy, start] = useTransition();
  const [help, setHelp] = useState(false);
  const [error, setError] = useState("");
  const open = useRef<string | undefined>(current?.id); // conversa aberta agora (a ação pode terminar depois de trocar de conversa)
  useEffect(() => { open.current = current?.id; }, [current?.id]);
  const go = useCallback((t?: string) => router.push(t ? `${base}${base.includes("?") ? "&" : "?"}t=${t}` : base), [router, base]);

  const run = useCallback((op: string, then?: "list") => {
    if (!current) return;
    start(async () => {
      const r = await mailAction(current.id, op);
      if (r.error) return setError(r.error);
      setError("");
      if (then && open.current === current.id) go(); // só volta à lista se ainda estiver nessa conversa
    });
  }, [current, go]);

  // Abrir uma conversa não lida marca como lida (uma vez por conversa).
  const marked = useRef("");
  useEffect(() => {
    if (current?.unread && marked.current !== current.id) { marked.current = current.id; start(async () => { await mailAction(current.id, "read"); }); }
  }, [current]);

  // A lista se atualiza com a aba visível.
  useEffect(() => {
    const id = setInterval(() => { if (document.visibilityState === "visible") router.refresh(); }, 180_000);
    return () => clearInterval(id);
  }, [router]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (busy || e.ctrlKey || e.metaKey || e.altKey || el.closest("input, textarea, select, [contenteditable]")) return;
      const i = current ? ids.indexOf(current.id) : -1;
      const k = e.key;
      if (k === "Enter" && el.closest("summary, button, a, input, textarea, select, [contenteditable]")) return;
      if (k === "j") go(ids[Math.min(i + 1, ids.length - 1)]);
      else if (k === "k") go(ids[Math.max(i - 1, 0)]);
      else if (k === "Enter" && !current && ids[0]) go(ids[0]);
      else if (k === "r" && current) { e.preventDefault(); document.getElementById("quick-reply")?.focus(); }
      else if (k === "e" && current) run("archive", "list");
      else if (k === "#" && current) { if (confirm("Mover a conversa para a lixeira?")) run("trash", "list"); }
      else if (k === "s" && current) run(current.starred ? "unstar" : "star");
      else if (k === "u" && current) run("unread", "list");
      else if (k === "/") {
        e.preventDefault();
        const search = document.getElementById("mail-search");
        const details = search?.closest("details");
        if (details) details.open = true;
        search?.focus();
      }
      else if (k === "c") router.push("/email?novo=1");
      else if (k === "?") setHelp((h) => !h);
      else if (k === "Escape") { setHelp(false); if (current) go(); }
      else return;
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, [ids, current, go, run, router, busy]);

  const ib = "btn-ghost hit grid min-w-[var(--hit)] min-h-[var(--hit)] shrink-0 place-items-center";
  return (
    <>
      {current && (
        <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Ações da conversa">
          <button className={ib} disabled={busy} title="Arquivar (e)" aria-label="Arquivar" onClick={() => run("archive", "list")}><IconArchive className="size-[1.125rem]" /></button>
          <button className={ib} disabled={busy} title="Lixeira (#)" aria-label="Lixeira" onClick={() => confirm("Mover a conversa para a lixeira?") && run("trash", "list")}><IconTrash className="size-[1.125rem]" /></button>
          <button className={`${ib} ${current.starred ? "!text-accent" : ""}`} disabled={busy} title="Estrela (s)" aria-label="Estrela" aria-pressed={current.starred} onClick={() => run(current.starred ? "unstar" : "star")}><IconStar className="size-[1.125rem]" /></button>
          <button className={ib} disabled={busy} title="Marcar como não lida (u)" aria-label="Marcar como não lida" onClick={() => run("unread", "list")}><IconUnread className="size-[1.125rem]" /></button>
          {busy && <span role="status" className="text-sm text-muted">Atualizando email…</span>}
          {error && <span role="alert" className="w-full text-sm text-fg">{error}</span>}
        </div>
      )}
      <div>
        <button onClick={() => setHelp((h) => !h)} aria-expanded={help} className="btn-ghost hit mt-2">{help ? "Esconder atalhos" : "Atalhos do teclado (?)"}</button>
        {help && (
          <Card className="mt-4">
            <dl aria-label="Atalhos do teclado" className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-3 text-sm text-muted md:grid-cols-[auto_minmax(0,1fr)_auto_minmax(0,1fr)]">
              {[["j / k", "próxima / anterior"], ["Enter", "abrir a primeira"], ["r", "responder"], ["e", "arquivar"], ["#", "lixeira"], ["s", "estrela"], ["u", "marcar não lida"], ["/", "buscar"], ["c", "novo email"], ["Esc", "voltar à lista"]]
                .map(([a, b]) => (<div key={a} className="contents"><dt className="text-fg">{a}</dt><dd>{b}</dd></div>))}
            </dl>
          </Card>
        )}
      </div>
    </>
  );
}
