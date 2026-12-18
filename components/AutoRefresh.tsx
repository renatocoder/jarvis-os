"use client";
import { useRouter } from "next/navigation";
import { useEffect } from "react";

// Atualiza a página de tempos em tempos enquanto `active` (há tarefa rodando); parado, não gasta nada.
export function AutoRefresh({ active, seconds = 5 }: { active: boolean; seconds?: number }) {
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => document.visibilityState === "visible" && router.refresh(), seconds * 1000);
    return () => clearInterval(t);
  }, [active, seconds, router]);
  return null;
}
