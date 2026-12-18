"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";

// Faixa rolável (meses, faturas) que já abre mostrando o item selecionado.
export function ScrollRow({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector("[aria-current=page]")?.scrollIntoView({ inline: "center", block: "nearest" });
  }, [children]);
  return <div ref={ref} className={`flex min-w-0 max-w-full gap-1 overflow-x-auto overscroll-x-contain snap-x px-1 scroll-px-1 [scrollbar-width:none] [&>*]:shrink-0 [&>*]:snap-start ${className}`}>{children}</div>;
}

// Grade de horas que já abre rolada até a linha de "agora" (ou no começo, se hoje não está na tela).
export function ScrollToNow({ children, className }: { children: React.ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = ref.current, now = box?.querySelector<HTMLElement>("[data-now]");
    if (box && now) box.scrollTop = now.offsetTop - box.clientHeight / 3;
  }, []);
  return <div ref={ref} className={className}>{children}</div>;
}

// Copia um texto (código de barras do boleto) e confirma no próprio botão.
export function CopyButton({ text, children }: { text: string; children: React.ReactNode }) {
  const [ok, setOk] = useState(false);
  return (
    <button type="button" className="text-sm text-muted underline-offset-4 hover:text-fg hover:underline"
      onClick={() => navigator.clipboard.writeText(text).then(() => { setOk(true); setTimeout(() => setOk(false), 2000); })}>
      {ok ? "Copiado" : children}
    </button>
  );
}

// Filtro que aplica ao trocar a opção (sem botão "Filtrar").
export function AutoForm({ children, className }: { children: React.ReactNode; className?: string }) {
  return <form className={className} onChange={(e) => e.currentTarget.requestSubmit()}>{children}</form>;
}

const FINANCE_TABS = [
  ["/financeiro", "Visão geral"],
  ["/financeiro/extrato", "Extrato"],
  ["/financeiro/cartoes", "Cartões"],
  ["/financeiro/investimentos", "Investimentos"],
] as const;

export function FinanceTabs() {
  const path = usePathname();
  return (
    <ScrollRow className="mb-6 md:hidden">
      {FINANCE_TABS.map(([h, l]) => (
        <Link key={h} href={h} aria-current={path === h ? "page" : undefined} className="flex min-h-[var(--hit)] items-center px-3 text-sm text-muted aria-[current=page]:text-fg aria-[current=page]:border-b aria-[current=page]:border-fg">{l}</Link>
      ))}
    </ScrollRow>
  );
}
