"use client";
import { usePathname } from "next/navigation";

// Rotas largas (lista branca exata): calendário, gráficos do Dinheiro, grafo e ia.
// Todas as outras (texto e lista) usam .container-leitura a partir de lg.
const LARGAS = new Set(["/financeiro", "/financeiro/investimentos", "/tarefas", "/ultron"]);
const LARGAS_PREFIXO = ["/grafo", "/ia"];

function larga(path: string) {
  return LARGAS.has(path) || LARGAS_PREFIXO.some((p) => path === p || path.startsWith(`${p}/`));
}

export function Main({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  return (
    <main id="conteudo" tabIndex={-1} className={`mx-auto w-full min-w-0 max-w-6xl flex-1 scroll-mt-4 px-4 pt-4 pb-28 md:px-10 md:py-12 ${larga(path) ? "" : "container-leitura"}`}>
      {children}
    </main>
  );
}
