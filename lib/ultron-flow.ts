import { FLOW_ROOT } from "./ia.ts";
import { tempoDe } from "./ia-fluxo.ts";
import { lerRegistrosProjetos } from "./projetos.ts";

export type TarefaUltron = { id: string; tid?: string; projeto: string; estado: string; resumo: string; idadeMin: number | null };

// Leitura leve: não calcula diff nem consulta o Git das worktrees.
export function tarefasUltron(root = FLOW_ROOT, agora = Date.now()): TarefaUltron[] {
  const registros = lerRegistrosProjetos(root, agora);
  const vistos = new Set<string>();
  return registros.flatMap((r) => {
    if ((r.projeto !== "ultron-lp" && r.projeto !== "ultron-videos") || typeof r.id !== "string" || typeof r.pedido !== "string" || typeof r.resultado !== "string" || vistos.has(r.id)) return [];
    vistos.add(r.id);
    // Os IDs atuais têm um sufixo aleatório; tempoDe recebe a parte com a data.
    const em = tempoDe({ id: r.id.replace(/-[\da-f]+$/, ""), em: typeof r.em === "string" ? r.em : undefined }, agora);
    return [{ id: r.id, ...(typeof r.tid === "string" ? { tid: r.tid } : {}), projeto: r.projeto, estado: r.resultado, resumo: r.pedido.slice(0, 80), idadeMin: Number.isFinite(em) ? Math.max(0, Math.floor((agora - em) / 60000)) : null }];
  });
}
