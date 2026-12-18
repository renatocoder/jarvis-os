export type FatiaUso = { nome: "usado" | "restante"; valor: number; cor: string };
export function fatiasUso({ rotulo, usadoPct, renovaTexto }: { rotulo: string; usadoPct: number; renovaTexto: string }) {
  const pct = Math.round(Math.max(0, Math.min(100, usadoPct)));
  const alerta = pct >= 80;
  return {
    fatias: [
      { nome: "usado" as const, valor: pct, cor: alerta ? "var(--c-down)" : "var(--c-accent)" },
      { nome: "restante" as const, valor: 100 - pct, cor: "var(--c-muted)" },
    ],
    pct, alerta, ariaLabel: `${rotulo}: ${pct}% usado, renova ${renovaTexto}`,
  };
}
