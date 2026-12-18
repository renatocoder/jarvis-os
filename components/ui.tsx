import Link from "next/link";
import { brl } from "@/lib/format";
import { CountUp } from "./CountUp";

// Valor como no app do banco: saída em tinta neutra, entrada em verde com "+". Vermelho fica para atraso.
export function Money({ v, signed = true, className = "" }: { v: number; signed?: boolean; className?: string }) {
  const up = signed && v > 0;
  return <span className={`valor ${up ? "text-up" : ""} ${className}`}>{up ? "+" : ""}{brl(signed ? v : Math.abs(v))}</span>;
}

// Número secundário: rótulo, valor e uma linha de contexto. Sem caixa, só tipografia.
export function Figure({ label, value, sub, alert }: { label: string; value: number; sub?: string; alert?: boolean }) {
  return (
    <div className="min-w-0">
      <div className="text-sm text-muted">{label}</div>
      <div className={`mt-1 text-2xl font-semibold tracking-[-0.02em] ${alert ? "text-down" : "text-ink"}`}><CountUp value={value} /></div>
      {sub && <div className={`mt-0.5 text-xs ${alert ? "text-down" : "text-muted"}`}>{sub}</div>}
    </div>
  );
}

export function Title({ children, sub, aside, actions, className = "" }: { children: React.ReactNode; sub?: React.ReactNode; aside?: React.ReactNode; actions?: React.ReactNode; className?: string }) {
  return (
    <header className={`mb-8 flex flex-wrap items-center justify-between gap-4 ${className}`}>
      <div className="min-w-0 break-words">
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h1 className="font-sans text-[2.125rem] leading-tight font-semibold tracking-[-0.02em] text-ink md:text-[2.75rem]">{children}</h1>
          {aside}
        </div>
      {sub && <p className="mt-2 text-base leading-relaxed text-muted">{sub}</p>}
      </div>
      {actions}
    </header>
  );
}

export function Hero({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <p className={`font-sans font-semibold leading-tight tracking-[-0.02em] text-ink tabular-nums ${className}`}>{children}</p>;
}

export function Card({ children, className = "" }: { children: React.ReactNode; className?: string }) {
  return <div className={`card ${className}`}>{children}</div>;
}

// Lista agrupada, separador recuado, 48 px no mínimo. `as` deixa usar <li> dentro de <ul>.
export function Linha({ as: Tag = "div", children, className = "" }: { as?: "div" | "li"; children: React.ReactNode; className?: string }) {
  return <Tag className={`linha ${className}`}>{children}</Tag>;
}

// Marcador de 44 px com o círculo de 24 px por dentro. aria-label é obrigatório: o botão não tem texto.
export function Marcador({ done = false, className = "", children, ...rest }: Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "aria-label"> & { "aria-label": string; done?: boolean }) {
  return (
    <button type="button" aria-pressed={done} {...rest} className={`linha-marcador ${className}`}>
      <span className={`grid size-6 place-items-center rounded-full border transition-colors ${done ? "border-ink bg-ink text-bg" : "border-muted"}`}>
        {done && (children ?? <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth={3} aria-hidden><path d="M5 12l5 5L20 7" /></svg>)}
      </span>
    </button>
  );
}

export function Empty() {
  return (
    <Card className="max-w-xl space-y-3 text-base leading-relaxed text-fg">
      <p className="font-semibold">Ainda não há dados.</p>
      <p className="text-muted">
        Preencha o <code>.env.local</code> com as credenciais da Pluggy e clique em <b>Sincronizar bancos</b>.
        Para só ver como fica, rode <code>npm run demo</code> e recarregue.
      </p>
      <Link href="https://meu.pluggy.ai/api-guide" className="btn-ghost underline underline-offset-4">Guia do Meu Pluggy</Link>
    </Card>
  );
}
