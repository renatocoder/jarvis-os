import { pathToFileURL } from "node:url";
import { limiteClaude, limiteCodex } from "../../lib/ia.ts";
import { lerCache } from "../../lib/ia-gemini.ts";
import type { Cota, Dev, Fornecedor } from "./balanceamento.ts";

const fontesPadrao = { limiteClaude, limiteCodex, lerCache };
export type JanelaCota = {
  fornecedor: Fornecedor | "Claude/GPT (agy)"; janela: "5h" | "7d";
  usado: number | null; renovaEm: number | null; lidaEm: number | null; estado: "ok" | "sem-leitura";
};

// A validade de 15 min é exclusiva do desktop; o Flow mantém as regras das fontes.
export function lerCotasDetalhe(agora = Date.now(), fontes = fontesPadrao) {
  const em: Partial<Record<Dev, number>> = {}, janelas: JanelaCota[] = [];
  const adicionar = (fornecedor: JanelaCota["fornecedor"], janela: JanelaCota["janela"], usado: number, renovaEm: number, lidaEm?: number) => {
    janelas.push({ fornecedor, janela, usado, renovaEm, lidaEm: lidaEm ?? null, estado: "ok" });
  };
  try {
    const dado = fontes.limiteClaude(undefined, agora);
    if (dado.estado === "ok") {
      for (const j of dado.janelas) adicionar("claude", j.chave === "five_hour" ? "5h" : "7d", j.usado, j.renovaEm, agora - dado.idadeMs);
      em.claude = agora - dado.idadeMs;
    }
  } catch { /* cota neutra: sem leitura */ }
  try {
    const dado = fontes.limiteCodex();
    for (const j of dado?.janelas ?? []) {
      const janela = j.minutos === 300 ? "5h" : j.minutos === 10080 ? "7d" : null;
      if (janela && j.renovaEm > agora) adicionar("codex", janela, j.usado, j.renovaEm, dado?.em);
    }
    em.codex = dado?.em;
  } catch { /* cota neutra: sem leitura */ }
  try {
    const dado = fontes.lerCache();
    for (const nome of ["Gemini", "Claude/GPT (agy)"] as const) {
      const grupo = dado?.grupos.find((g) => g?.nome === nome);
      if (grupo && grupo.renovaEm > agora && Number.isFinite(grupo.restantePct) && grupo.restantePct >= 0 && grupo.restantePct <= 100)
        adicionar(nome === "Gemini" ? "gemini" : nome, "7d", 100 - grupo.restantePct, grupo.renovaEm, dado?.em);
    }
  } catch { /* cota neutra: sem leitura */ }
  for (const fornecedor of ["claude", "codex", "gemini", "Claude/GPT (agy)"] as const) {
    for (const janela of fornecedor === "claude" || fornecedor === "codex" ? ["5h", "7d"] as const : ["7d"] as const) {
      if (!janelas.some((j) => j.fornecedor === fornecedor && j.janela === janela))
        janelas.push({ fornecedor, janela, usado: null, renovaEm: null, lidaEm: null, estado: "sem-leitura" });
    }
  }
  return { em, janelas };
}

export function lerCotas(agora = Date.now(), fontes = fontesPadrao): { cota: Record<Fornecedor, Cota>; em: Partial<Record<Dev, number>> } {
  const { em, janelas } = lerCotasDetalhe(agora, fontes);
  const cota: Record<Fornecedor, Cota> = { claude: {}, codex: {}, gemini: {} };
  for (const j of janelas) {
    if (j.fornecedor === "Claude/GPT (agy)" || j.usado === null) continue;
    cota[j.fornecedor][j.janela === "5h" ? "h5" : "d7"] = Number.isFinite(j.usado) && j.usado >= 0 && j.usado <= 100 ? j.usado : undefined;
  }
  return { cota, em };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href && process.argv.includes("--json"))
  console.log(JSON.stringify(lerCotasDetalhe()));
