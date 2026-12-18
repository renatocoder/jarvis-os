"use client";
import { useEffect, useRef } from "react";
import { brl } from "@/lib/format";

// Valor em reais que sobe até o número ao entrar na tela (e de um valor ao outro quando muda).
// Escreve direto no texto (sem re-render por quadro). Com "reduzir movimento", mostra o valor final.
export function CountUp({ value, className = "" }: { value: number; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const prev = useRef<number | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const from = prev.current ?? 0;
    prev.current = value;
    if (from === value || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let raf = 0;
    const run = () => {
      const t0 = performance.now();
      const tick = (t: number) => {
        const k = Math.min(1, (t - t0) / 700);
        el.textContent = brl(from + (value - from) * (1 - (1 - k) ** 4));
        if (k < 1) raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
    };
    const io = new IntersectionObserver(([e]) => { if (e.isIntersecting) { io.disconnect(); run(); } });
    io.observe(el);
    return () => { io.disconnect(); cancelAnimationFrame(raf); el.textContent = brl(value); };
  }, [value]);
  return <span ref={ref} className={`valor ${className}`}>{brl(value)}</span>;
}
