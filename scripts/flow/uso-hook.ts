// Hook SessionStart: mostra o uso do plano (Claude e Codex) no começo da sessão. Só números locais, sem rede, sem LLM.
// Os números vêm do statusline (~/.cache/jarvis-flow/claude-limites.json) e dos transcripts do Codex; o /usage oficial é a conferência.
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { limiteCodex, linhaUso } from "../../lib/ia.ts";
import { atualizar, idadeMin, lerCache } from "../../lib/ia-gemini.ts";

try {
  let claude = null;
  try { claude = JSON.parse(readFileSync(join(homedir(), ".cache/jarvis-flow/claude-limites.json"), "utf8")); } catch { /* sem leitura */ }
  let codex = null;
  try { codex = limiteCodex(); } catch { /* sem Codex */ }
  let gemini = lerCache();
  if (!gemini || idadeMin(gemini) > 10) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([atualizar(undefined, undefined, 15_000), new Promise<boolean>((resolve) => { timer = setTimeout(() => resolve(false), 15_000); })]);
    if (timer) clearTimeout(timer);
    gemini = lerCache();
  }
  const { linha, alto } = linhaUso(claude, codex, Date.now(), gemini);
  console.log(`Uso do plano: ${linha}.\nMostre esta linha no início da primeira resposta (o /usage oficial é a conferência).${alto ? " Está alto: avise o Usuário e proponha só trabalho leve ou mandar a tarefa para o flow no fornecedor com folga." : ""}`);
} catch { /* hook nunca derruba a sessão */ }
