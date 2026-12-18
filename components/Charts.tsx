"use client";
import { useEffect, useState } from "react";
import { Bar, BarChart, Cell, Line, LineChart, Pie, PieChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { brl, monthLabel } from "@/lib/format";

// Desenha uma vez, ao montar. Os dados chegam de novo a cada minuto (router.refresh) e não devem reanimar.
function useFirst() {
  const [first, setFirst] = useState(true);
  useEffect(() => { const t = setTimeout(() => setFirst(false), 1000); return () => clearTimeout(t); }, []);
  return first && !(typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches);
}

const tip = {
  contentStyle: { background: "var(--c-panel)", border: "1px solid var(--c-line)", borderRadius: 10, fontSize: 13 },
  itemStyle: { color: "var(--c-fg)" },
  labelStyle: { color: "var(--c-muted)" },
  formatter: (v: unknown) => <span className="valor">{brl(Number(v))}</span>,
};

export function MonthlyBars({ data }: { data: { m: string; income: number; spent: number }[] }) {
  const anim = useFirst();
  return (
    <div className="valor">
      <div className="mb-3 flex gap-4 text-xs text-muted">
        <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-up" />Entradas</span>
        <span className="flex items-center gap-1.5"><span className="size-2 rounded-full bg-fg opacity-[0.48]" />Saídas</span>
      </div>
      <ResponsiveContainer width="100%" height={240}>
        <BarChart data={data} barGap={3}>
          <XAxis dataKey="m" tickFormatter={monthLabel} stroke="var(--c-muted)" fontSize={12} tickLine={false} axisLine={false} />
          <YAxis stroke="var(--c-muted)" fontSize={12} tickLine={false} axisLine={false} width={44}
            tickFormatter={(v) => (v >= 1000 ? `${Math.round(v / 1000)}k` : String(v))} />
          <Tooltip {...tip} labelFormatter={(l) => monthLabel(String(l))} cursor={{ fill: "var(--c-raised)" }} />
          <Bar isAnimationActive={anim} animationDuration={700} dataKey="income" name="Entradas" fill="var(--c-up)" radius={[3, 3, 0, 0]} maxBarSize={18} />
          <Bar isAnimationActive={anim} animationDuration={700} dataKey="spent" name="Saídas" fill="var(--c-ink)" fillOpacity={0.48} radius={[3, 3, 0, 0]} maxBarSize={18} />
        </BarChart>
      </ResponsiveContainer>
    </div>
  );
}

const FATIAS = ["var(--c-g1)", "var(--c-g2)", "var(--c-g3)", "var(--c-g4)", "var(--c-g5)", "var(--c-g6)", "var(--c-g7)", "var(--c-g8)"];

export function Donut({ data }: { data: { name: string; value: number }[] }) {
  const anim = useFirst();
  return (
    <ResponsiveContainer width="100%" height={220}>
      <PieChart>
        <Pie isAnimationActive={anim} animationDuration={800} data={data} dataKey="value" nameKey="name" innerRadius="70%" outerRadius="96%" stroke="var(--c-bg)" strokeWidth={2}>
          {data.map((_, i) => <Cell key={i} fill={FATIAS[i % FATIAS.length]} fillOpacity={i < FATIAS.length ? 1 : 0.65} />)}
        </Pie>
        <Tooltip {...tip} />
      </PieChart>
    </ResponsiveContainer>
  );
}

// Peso ao longo do tempo, com a meta tracejada (tinta neutra; nada de verde/vermelho, não é dinheiro nem atraso).
export function WeightChart({ data, goal }: { data: { date: string; kg: number }[]; goal: number }) {
  const anim = useFirst();
  const label = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
  const kgs = data.map((x) => x.kg);
  return (
    <ResponsiveContainer width="100%" height={180}>
      <LineChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <XAxis dataKey="date" tickFormatter={label} stroke="var(--c-muted)" fontSize={12} tickLine={false} axisLine={false} minTickGap={24} />
        <YAxis stroke="var(--c-muted)" fontSize={12} tickLine={false} axisLine={false} width={32}
          domain={[Math.floor(Math.min(...kgs, goal) - 2), Math.ceil(Math.max(...kgs, goal) + 1)]} />
        <Tooltip contentStyle={tip.contentStyle} itemStyle={tip.itemStyle} labelStyle={tip.labelStyle}
          labelFormatter={(l) => label(String(l))} formatter={(v) => [`${String(v).replace(".", ",")} kg`, "Peso"]} />
        <ReferenceLine y={goal} stroke="var(--c-muted)" strokeDasharray="4 4" label={{ value: `meta ${goal} kg`, fill: "var(--c-muted)", fontSize: 11, position: "insideTopRight" }} />
        <Line isAnimationActive={anim} animationDuration={900} type="monotone" dataKey="kg" stroke="var(--c-ink)" strokeWidth={2} dot={{ r: 3, fill: "var(--c-ink)", strokeWidth: 0 }} />
      </LineChart>
    </ResponsiveContainer>
  );
}
