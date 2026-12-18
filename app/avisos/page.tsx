"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import type { Aviso } from "@/lib/avisos.ts";
import AtivarPush from "@/components/AtivarPush";
import { Linha, Title } from "@/components/ui";

const quando = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });

export default function Avisos() {
  const [itens, setItens] = useState<Aviso[] | null>(null);
  const [naoLidos, setNaoLidos] = useState(0);

  const carregar = useCallback(() =>
    fetch("/api/avisos", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (!d) return;
        setItens(d.itens);
        setNaoLidos(d.naoLidos);
      })
      .catch(() => { /* sem conexão: mantém o que já tem */ }), []);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  async function marcar(corpo: { id: number } | { todos: true }) {
    // keepalive: a requisição sobrevive à navegação quando o aviso tem link.
    await fetch("/api/avisos", { method: "POST", keepalive: true, headers: { "Content-Type": "application/json" }, body: JSON.stringify(corpo) }).catch(() => {});
    await carregar();
  }

  return (
    <div className="space-y-5">
      <Title actions={<div className="flex flex-wrap items-center gap-3"><AtivarPush /><button type="button" onClick={() => marcar({ todos: true })} disabled={naoLidos === 0}
          className="hit min-h-11 rounded-lg bg-panel px-3 py-1.5 text-sm text-muted hover:text-ink disabled:opacity-50">
          Marcar tudo como lido
        </button></div>}>Avisos</Title>

      {itens && itens.length === 0 && <p className="card p-4 text-sm text-muted">Nenhum aviso ainda.</p>}

      <ul className="card lista-agrupada">
        {itens?.map((a) => {
          const corpo = (
            <>
              <span aria-label={a.lido ? undefined : "não lido"} role={a.lido ? undefined : "img"}
                className={`mt-1.5 size-2 shrink-0 rounded-full ${a.lido ? "bg-transparent" : "bg-ink"}`} />
              <span className="min-w-0 flex-1">
                <span className={`block break-words ${a.lido ? "text-muted" : "font-medium"}`}>{a.titulo}</span>
                {a.texto && <span className="mt-0.5 block break-words text-sm text-muted">{a.texto}</span>}
                <span className="mt-1 block text-xs text-muted">{quando.format(new Date(a.em))}</span>
              </span>
            </>
          );
          const cls = "flex w-full items-start gap-3 text-left";
          return (
            <Linha as="li" key={a.id} className="min-w-0">
              {a.url ? (
                <Link href={a.url} onClick={() => !a.lido && marcar({ id: a.id })} className={cls}>{corpo}</Link>
              ) : (
                <button type="button" onClick={() => !a.lido && marcar({ id: a.id })} className={cls}>{corpo}</button>
              )}
            </Linha>
          );
        })}
      </ul>
    </div>
  );
}
