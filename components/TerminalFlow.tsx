"use client";

import { useEffect, useId, useRef, useState } from "react";

export function TerminalFlow({ tid, compacto = false, destacar = false, telaCheia = false }: { tid: string; compacto?: boolean; destacar?: boolean; telaCheia?: boolean }) {
  const [aberto, setAberto] = useState(compacto || telaCheia);
  const [popupBloqueado, setPopupBloqueado] = useState(false);
  const [texto, setTexto] = useState("");
  const [erro, setErro] = useState(false);
  const pre = useRef<HTMLPreElement>(null);
  const seguir = useRef(true);
  const id = useId();

  useEffect(() => {
    if (!aberto) return;
    let desmontado = false;
    let controle: AbortController | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const visivel = () => document.visibilityState === "visible";
    const consultar = async () => {
      if (desmontado || !visivel()) return;
      const atual = new AbortController();
      controle = atual;
      try {
        const resposta = await fetch(`/api/ia/log/${encodeURIComponent(tid)}`, { cache: "no-store", signal: atual.signal });
        if (!resposta.ok) throw new Error("Falha na leitura");
        const novo = await resposta.text();
        if (!desmontado && !atual.signal.aborted) { setTexto(novo); setErro(false); }
      } catch {
        if (!desmontado && !atual.signal.aborted) setErro(true);
      } finally {
        if (!desmontado && !atual.signal.aborted && visivel()) timer = setTimeout(consultar, 1500);
      }
    };
    const visibilidade = () => {
      clearTimeout(timer);
      controle?.abort();
      if (visivel()) void consultar();
    };
    document.addEventListener("visibilitychange", visibilidade);
    void consultar();
    return () => {
      desmontado = true;
      clearTimeout(timer);
      controle?.abort();
      document.removeEventListener("visibilitychange", visibilidade);
    };
  }, [aberto, tid]);

  useEffect(() => {
    if (aberto && seguir.current && pre.current) pre.current.scrollTop = pre.current.scrollHeight;
  }, [aberto, texto]);

  return <div className="min-w-0 space-y-2">
    {((!compacto && !telaCheia) || destacar) && <div className="flex flex-wrap gap-2">
      {!compacto && !telaCheia && <button type="button" className="btn-secondary min-h-11" aria-expanded={aberto} aria-controls={aberto ? id : undefined}
        onClick={() => { seguir.current = true; setAberto(!aberto); }}>
        {aberto ? "Fechar terminal" : "Ver terminal"}
      </button>}
      {destacar && <button type="button" className="btn-secondary min-h-11" onClick={() => {
        const popup = window.open(`/ia/janela/${encodeURIComponent(tid)}`, `flow-${tid}`, "popup,width=420,height=600");
        setPopupBloqueado(!popup);
        popup?.focus();
      }}>Destacar terminal</button>}
    </div>}
    {popupBloqueado && <p role="status" className="text-sm text-muted">O navegador bloqueou a janela. Permita popups para destacar o terminal.</p>}
    {aberto && <div id={id} className="min-w-0 space-y-2">
      {erro && <p role="status" className="text-sm text-muted">Não foi possível atualizar o terminal. Tentando novamente…</p>}
      <pre ref={pre} aria-label="Terminal da tarefa, somente leitura" aria-live="off" tabIndex={0}
        className={`${telaCheia ? "h-[calc(100dvh-2rem)]" : compacto ? "max-h-40" : "max-h-80"} min-w-0 max-w-full overflow-auto whitespace-pre-wrap break-words rounded-lg bg-panel p-3 font-mono text-xs text-fg`}
        onScroll={(evento) => { const el = evento.currentTarget; seguir.current = el.scrollHeight - el.scrollTop - el.clientHeight < 64; }}>
        {(compacto ? texto.split(/\r?\n/).slice(-8).join("\n") : texto) || "Aguardando saída da tarefa…"}
      </pre>
    </div>}
  </div>;
}
