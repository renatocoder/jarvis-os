"use client";
import { useFormStatus } from "react-dom";
import type { ReactNode } from "react";

const classes = { primaria: "btn-primary", secundaria: "btn-secondary" };

export function IaAcao({ children, pendente, variante = "primaria", disabled = false }: {
  children: ReactNode; pendente: string; variante?: keyof typeof classes; disabled?: boolean;
}) {
  const { pending } = useFormStatus();
  return <>
    <button type="submit" disabled={disabled || pending} aria-busy={pending}
      className={`${classes[variante]} disabled:opacity-40`}>
      {pending ? pendente : children}
    </button>
    <span role="status" aria-live="polite" aria-atomic="true" className="sr-only">{pending ? pendente : ""}</span>
  </>;
}
