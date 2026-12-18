"use client";
import Link from "next/link";
import { useState, useTransition } from "react";
import { mailAction } from "@/app/email/actions";
import { Linha } from "./ui";
import { IconArchive, IconStar, IconTrash, IconUnread } from "./Icons";

type Row = { threadId: string; sender: string; subject: string; snippet: string; when: string; unread: boolean; starred: boolean };

const ib = "btn-ghost hit grid min-w-[var(--hit)] min-h-[var(--hit)] shrink-0 place-items-center";

// No celular, ações abaixo do conteúdo; no PC, colunas alinhadas e ações sempre visíveis.
export function MailRow({ r, href, selected }: { r: Row; href: string; selected: boolean }) {
  const [busy, start] = useTransition();
  const [gone, setGone] = useState(false);
  const [error, setError] = useState("");
  const [local, setLocal] = useState({ unread: r.unread, starred: r.starred });
  const run = (op: string, after?: () => void) => start(async () => {
    const res = await mailAction(r.threadId, op);
    if (res.error) return setError(res.error);
    setError(""); after?.();
  });
  if (gone) return null;
  return (
    <Linha as="li" className={`!grid !grid-cols-1 !gap-2 !px-3 md:!grid-cols-[minmax(0,1fr)_auto] md:!px-4 ${selected ? "!bg-raised" : "hover:!bg-raised"}`}>
      <Link href={href} aria-current={selected ? "page" : undefined} className="grid min-h-11 min-w-0 grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-2 rounded-xl py-2 [overflow-wrap:anywhere] md:grid-cols-[minmax(0,7rem)_minmax(0,1fr)_auto]">
        <span className={`min-w-0 text-[0.9375rem] ${local.unread ? "font-semibold text-ink" : "text-fg"}`}>{r.sender}{local.unread && <span className="sr-only"> · Não lida</span>}</span>
        <span className="order-last col-span-2 min-w-0 space-y-1 text-sm md:order-none md:col-span-1">
          <span className={`block ${local.unread ? "font-semibold text-ink" : "text-fg"}`}>{r.subject}</span>
          <span className="block text-muted">{r.snippet}</span>
        </span>
        <span className="text-right text-xs text-muted tabular-nums md:w-12">{r.when}</span>
      </Link>
      <div className="flex min-w-0 flex-wrap items-center justify-end md:max-w-[11rem]" role="group" aria-label="Ações">
        <button className={`${ib} ${local.starred ? "!text-accent" : ""}`} disabled={busy} aria-pressed={local.starred} aria-label={local.starred ? "Tirar estrela" : "Pôr estrela"}
          onClick={() => run(local.starred ? "unstar" : "star", () => setLocal((l) => ({ ...l, starred: !l.starred })))}>
          <IconStar className="size-[1.125rem]" />
        </button>
        <button className={ib} disabled={busy} title="Arquivar" aria-label="Arquivar" onClick={() => run("archive", () => setGone(true))}><IconArchive className="size-[1.125rem]" /></button>
        <button className={ib} disabled={busy} title="Lixeira" aria-label="Lixeira" onClick={() => confirm("Mover a conversa para a lixeira?") && run("trash", () => setGone(true))}><IconTrash className="size-[1.125rem]" /></button>
        <button className={ib} disabled={busy} title={local.unread ? "Marcar como lida" : "Marcar como não lida"} aria-label={local.unread ? "Marcar como lida" : "Marcar como não lida"}
          onClick={() => run(local.unread ? "read" : "unread", () => setLocal((l) => ({ ...l, unread: !l.unread })))}><IconUnread className="size-[1.125rem]" /></button>
      </div>
      {busy && <span role="status" className="sr-only">Atualizando email…</span>}
      {error && <p role="alert" className="col-span-full text-sm text-fg">{error}</p>}
    </Linha>
  );
}
