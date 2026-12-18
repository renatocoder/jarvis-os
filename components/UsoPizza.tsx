"use client";
import { Cell, Pie, PieChart } from "recharts";
import { fatiasUso } from "@/lib/uso-pizza";

export function UsoPizza({ rotulo, usadoPct, renovaTexto }: { rotulo: string; usadoPct: number; renovaTexto: string }) {
  const uso = fatiasUso({ rotulo, usadoPct, renovaTexto });
  return <div className="flex items-center gap-3">
    <div role="img" aria-label={uso.ariaLabel} className="size-14 shrink-0">
      <PieChart width={56} height={56}>
        <Pie data={uso.fatias} dataKey="valor" nameKey="nome" innerRadius="70%" outerRadius="96%" stroke="var(--c-bg)" strokeWidth={1}>
          {uso.fatias.map((f) => <Cell key={f.nome} fill={f.cor} />)}
        </Pie>
      </PieChart>
    </div>
    <p className="text-sm text-muted"><span className="text-ink">{uso.pct}% usado</span> · {rotulo}<br />renova {renovaTexto}</p>
  </div>;
}
