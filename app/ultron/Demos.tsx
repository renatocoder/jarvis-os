"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import type { DemoUltron, StatusLead } from "@/lib/ultron-demos";
import type { TipoEvento } from "@/lib/ultron-leads";
import { marcarDemo, registrarEventoDemo } from "./actions";

// Só constantes de apresentação no cliente; o módulo de disco permanece no servidor.
const etapas: StatusLead[] = ["gerada", "contatada", "respondeu", "demo vista", "venda"];
const contatos: { tipo: TipoEvento; rotulo: string }[] = [
  { tipo: "enviada", rotulo: "Enviada" }, { tipo: "respondeu", rotulo: "Respondeu" },
  { tipo: "follow_up", rotulo: "Follow-up" }, { tipo: "parar", rotulo: "Parar" },
];
const dataContato = new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" });

function PainelDemo({ demo, fechar }: { demo: DemoUltron; fechar: () => void }) {
  const dialogo = useRef<HTMLDialogElement>(null);
  const mensagem = useRef<HTMLTextAreaElement>(null);
  const [aviso, setAviso] = useState("");
  const [nota, setNota] = useState("");
  const pedidoContato = useRef<{ tipo: TipoEvento; nota: string; reqId: string } | null>(null);
  const [pendente, iniciar] = useTransition();
  const sair = () => { dialogo.current?.close(); fechar(); };

  useEffect(() => {
    const el = dialogo.current;
    if (!el) return;
    const desktop = window.matchMedia("(min-width: 1024px)");
    const abrir = () => {
      el.close();
      if (desktop.matches) el.show();
      else el.showModal();
    };
    abrir();
    desktop.addEventListener("change", abrir);
    return () => { desktop.removeEventListener("change", abrir); el.close(); };
  }, []);

  async function copiar() {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(demo.whatsapp);
        setAviso("Mensagem copiada.");
        return;
      }
    } catch { /* HTTP no Tailscale e permissões do navegador usam a seleção abaixo. */ }
    mensagem.current?.focus();
    mensagem.current?.select();
    mensagem.current?.setSelectionRange(0, demo.whatsapp.length);
    try {
      if (document.execCommand("copy")) { setAviso("Mensagem copiada."); return; }
    } catch { /* O texto continua selecionado para copiar manualmente. */ }
    setAviso("Selecione e copie o texto da mensagem abaixo.");
  }

  function marcar(status: StatusLead) {
    iniciar(async () => {
      const resultado = await marcarDemo(demo.slug, status);
      setAviso(resultado.erro ?? resultado.mensagem ?? "");
    });
  }

  function registrar(tipo: TipoEvento) {
    iniciar(async () => {
      // Uma falha de transporte permite repetir a mesma requisição com segurança.
      const anterior = pedidoContato.current;
      const pedido = anterior?.tipo === tipo && anterior.nota === nota ? anterior : { tipo, nota,
        reqId: Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("") };
      pedidoContato.current = pedido;
      try {
        const resultado = await registrarEventoDemo(demo.slug, pedido.tipo, pedido.nota, pedido.reqId);
        setAviso(resultado.erro ?? resultado.mensagem ?? "");
        if (!resultado.erro) { setNota(""); pedidoContato.current = null; }
      } catch {
        setAviso("Não foi possível confirmar o evento. Tente novamente com o mesmo botão.");
      }
    });
  }

  return <dialog ref={dialogo} aria-labelledby="demo-titulo" onCancel={(evento) => { evento.preventDefault(); sair(); }}
    className="fixed inset-0 m-0 h-dvh max-h-dvh w-full max-w-none overflow-auto border-0 bg-bg p-4 text-fg open:block backdrop:bg-black/40 lg:sticky lg:inset-auto lg:top-4 lg:h-auto lg:max-h-[90dvh] lg:border lg:border-line">
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 id="demo-titulo" className="break-words font-medium">{demo.nome}</h3>
          <p className="text-xs text-muted">{demo.status} · {demo.marca ? "com marca" : "sem marca"}</p>
        </div>
        <button type="button" onClick={sair} className="btn-secondary min-h-11 shrink-0">Fechar</button>
      </div>
      <iframe title={`Demo de ${demo.nome}`} sandbox="allow-scripts" src={`/api/ultron/demo/${demo.slug}`}
        className="h-[50dvh] min-h-60 w-full border border-line bg-white lg:h-[55dvh]" />
      <p className="text-xs text-muted">Prévia do HTML e do logo. Outros arquivos locais de CSS e imagens ainda não são servidos.</p>
      <label htmlFor="demo-mensagem" className="block text-sm">Mensagem</label>
      <textarea ref={mensagem} id="demo-mensagem" readOnly value={demo.whatsapp || "Mensagem não disponível."} rows={4}
        className="w-full min-w-0 rounded-lg bg-panel p-3 text-sm" />
      <div className="flex flex-wrap gap-2">
        <button type="button" className="btn-secondary min-h-11 disabled:opacity-50" disabled={!demo.whatsapp} onClick={copiar}>Copiar mensagem</button>
        <button type="button" className="btn-secondary min-h-11 disabled:opacity-50" disabled={pendente || etapas.indexOf(demo.status) > 1} onClick={() => marcar("contatada")}>Marquei contatada</button>
        <button type="button" className="btn-secondary min-h-11 disabled:opacity-50" disabled={pendente || etapas.indexOf(demo.status) > 2} onClick={() => marcar("respondeu")}>Respondeu</button>
        <button type="button" className="btn-secondary min-h-11 disabled:opacity-50" disabled={pendente || etapas.indexOf(demo.status) > 3} onClick={() => marcar("demo vista")}>Demo vista</button>
        <button type="button" className="btn-secondary min-h-11 disabled:opacity-50" disabled={pendente} onClick={() => marcar("venda")}>Venda</button>
      </div>
      <section aria-labelledby="demo-contato" className="space-y-3 border-t border-line pt-4">
        <h4 id="demo-contato" className="font-medium">Contato · {demo.statusContato === "follow_up" ? "Follow-up" : demo.statusContato}</h4>
        <p className="text-xs text-muted">Registre o que aconteceu. Os botões só salvam o registro.</p>
        <label htmlFor="demo-nota" className="block text-sm">Nota opcional</label>
        <textarea id="demo-nota" value={nota} onChange={(evento) => setNota(evento.target.value)} maxLength={280} rows={2}
          disabled={pendente || demo.statusContato === "parar"} aria-describedby="demo-nota-limite"
          className="w-full min-w-0 rounded-lg bg-panel p-3 text-sm disabled:opacity-50" />
        <p id="demo-nota-limite" className="text-xs text-muted">Até 280 caracteres, em uma linha.</p>
        <div className="flex flex-wrap gap-2">
          {contatos.map(({ tipo, rotulo }) => <button key={tipo} type="button" onClick={() => registrar(tipo)}
            disabled={pendente || demo.statusContato === "parar"} className="btn-secondary min-h-11 disabled:opacity-50">{rotulo}</button>)}
        </div>
        {demo.statusContato === "parar" && <p className="text-sm text-muted">Contato encerrado.</p>}
        <h5 className="text-sm font-medium">Histórico · Brasília</h5>
        {demo.eventos.length ? <ol className="max-h-72 space-y-3 overflow-auto text-sm">
          {[...demo.eventos].sort((a, b) => a.em.localeCompare(b.em)).reverse().map((evento, indice) => <li key={`${evento.em}-${indice}`} className="min-w-0 border-t border-line pt-2">
            <p>{contatos.find(({ tipo }) => tipo === evento.tipo)?.rotulo} · <time dateTime={evento.em} className="text-xs text-muted">{dataContato.format(new Date(evento.em))}</time></p>
            {evento.nota && <p className="mt-1 break-words">{evento.nota}</p>}
          </li>)}
        </ol> : <p className="text-sm text-muted">Nenhum evento registrado.</p>}
      </section>
      <p role="status" className="text-sm text-muted">{pendente ? "Salvando…" : aviso}</p>
    </div>
  </dialog>;
}

export function Demos({ demos }: { demos: DemoUltron[] }) {
  const [slug, setSlug] = useState<string | null>(null);
  const selecionada = demos.find((demo) => demo.slug === slug);
  const origem = useRef<HTMLButtonElement | null>(null);
  const fechar = () => { setSlug(null); origem.current?.focus(); };
  return <section aria-labelledby="ultron-demos" className="space-y-3 border-t border-line pt-5">
    <h2 id="ultron-demos" className="section">Demos</h2>
    <dl className="flex flex-wrap gap-x-5 gap-y-2 text-sm" aria-label="Pipeline das demos">
      {etapas.map((etapa) => <div key={etapa} className="flex gap-2"><dt className="text-muted">{etapa}</dt><dd className="tabular-nums">{demos.filter((demo) => demo.status === etapa).length}</dd></div>)}
    </dl>
    {!demos.length && <p className="py-3 text-sm text-muted">Nenhuma demo gerada ainda.</p>}
    <div className={`grid min-w-0 items-start gap-4 ${selecionada ? "lg:grid-cols-[minmax(0,1fr)_minmax(20rem,0.8fr)]" : ""}`}>
      <div className="grid min-w-0 grid-cols-1 gap-3 lg:grid-cols-3">
        {demos.map((demo) => <button key={demo.slug} type="button" aria-haspopup="dialog" aria-expanded={slug === demo.slug}
          onClick={(evento) => { origem.current = evento.currentTarget; setSlug(demo.slug); }}
          className={`card min-w-0 space-y-3 p-4 text-left focus-visible:outline-2 focus-visible:outline-offset-2 ${slug === demo.slug ? "ring-1 ring-ink" : ""}`}>
          <span className="block break-words font-medium">{demo.nome}</span>
          <span className="inline-block border border-line px-2 py-1 text-xs text-muted">{demo.marca ? "com marca" : "sem marca"}</span>
          <span className="block text-sm">{demo.status}</span>
          <span className="block text-xs text-muted">Contato: {demo.statusContato === "follow_up" ? "Follow-up" : demo.statusContato}</span>
          <time dateTime={demo.data} className="block text-xs text-muted">{demo.data.split("-").reverse().join("/")}</time>
        </button>)}
      </div>
      {selecionada && <PainelDemo key={selecionada.slug} demo={selecionada} fechar={fechar} />}
    </div>
  </section>;
}
