import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { limiteClaude, limiteCodex } from "../../lib/ia.ts";
import { lerCache } from "../../lib/ia-gemini.ts";
import { lerCotas, lerCotasDetalhe } from "./cotas.ts";
import type { Cota, Dev, Fornecedor } from "./balanceamento.ts";

type Fontes = NonNullable<Parameters<typeof lerCotas>[1]>;

// Referência congelada do agregador anterior; a leitura continua nas funções de lib/.
function antiga(agora: number, fontes: Fontes) {
  const cota: Record<Fornecedor, Cota> = { claude: {}, codex: {}, gemini: {} };
  const em: Partial<Record<Dev, number>> = {};
  const percentual = (n: number) => Number.isFinite(n) && n >= 0 && n <= 100 ? n : undefined;
  try {
    const dado = fontes.limiteClaude(undefined, agora);
    if (dado.estado === "ok") {
      for (const j of dado.janelas) cota.claude[j.chave === "five_hour" ? "h5" : "d7"] = percentual(j.usado);
      em.claude = agora - dado.idadeMs;
    }
  } catch { /* cota neutra */ }
  try {
    const dado = fontes.limiteCodex();
    for (const j of dado?.janelas ?? []) {
      const chave = j.minutos === 300 ? "h5" : j.minutos === 10080 ? "d7" : null;
      if (chave && j.renovaEm > agora) cota.codex[chave] = percentual(j.usado);
    }
    em.codex = dado?.em;
  } catch { /* cota neutra */ }
  try {
    const grupo = fontes.lerCache()?.grupos.find((g) => g?.nome === "Gemini");
    if (grupo && grupo.renovaEm > agora && percentual(grupo.restantePct) !== undefined) cota.gemini.d7 = 100 - grupo.restantePct;
  } catch { /* cota neutra */ }
  return { cota, em };
}

test("cotas: agregação derivada preserva a leitura antiga para os mesmos arquivos", () => {
  const dir = mkdtempSync(join(tmpdir(), "cotas-"));
  const agora = 2_000_000_000_000, claude = join(dir, "claude.json"), gemini = join(dir, "gemini.json"), sessoes = join(dir, "sessoes");
  const fontes: Fontes = {
    limiteClaude: (_arquivo, instante) => limiteClaude(claude, instante),
    limiteCodex: () => limiteCodex(sessoes), lerCache: () => lerCache(gemini),
  };
  try {
    assert.deepEqual(lerCotas(agora, fontes), antiga(agora, fontes));
    assert.equal(lerCotasDetalhe(agora, fontes).janelas.length, 6);
    mkdirSync(sessoes);
    for (const idade of [0, 16 * 60_000, 3_600_000, 3_601_000]) {
      for (const renovacao of [-1000, 0, 3 * 3600_000]) {
        for (const usado of [0, 50, 95, 100, 101, -1]) {
          const renovaEm = agora + renovacao, em = agora - idade;
          writeFileSync(claude, JSON.stringify({ em: em / 1000, rate_limits: {
            five_hour: { used_percentage: usado, resets_at: renovaEm / 1000 },
            seven_day: { used_percentage: 42, resets_at: (agora + 7 * 86400_000) / 1000 },
          } }));
          writeFileSync(join(sessoes, "sessao.jsonl"), JSON.stringify({ timestamp: new Date(em).toISOString(), payload: { rate_limits: {
            primary: { used_percent: usado, window_minutes: 300, resets_at: renovaEm / 1000 },
            secondary: { used_percent: 60, window_minutes: 10080, resets_at: (agora + 86400_000) / 1000 },
          } } }) + '\n{"linha":"parcial');
          writeFileSync(gemini, JSON.stringify({ em, grupos: [
            { nome: "Gemini", restantePct: usado, renovaEm },
            { nome: "Claude/GPT (agy)", restantePct: 73, renovaEm: agora + 86400_000 },
          ] }));
          assert.deepEqual(lerCotas(agora, fontes), antiga(agora, fontes), `idade=${idade}, renovacao=${renovacao}, usado=${usado}`);
          const agy = lerCotasDetalhe(agora, fontes).janelas.find((j) => j.fornecedor === "Claude/GPT (agy)");
          assert.deepEqual(agy, { fornecedor: "Claude/GPT (agy)", janela: "7d", usado: 27, renovaEm: agora + 86400_000, lidaEm: em, estado: "ok" });
        }
      }
    }
    for (const invalido of ["inválido", "{}", "null"]) {
      writeFileSync(claude, invalido);writeFileSync(gemini, invalido);writeFileSync(join(sessoes, "sessao.jsonl"), invalido);
      assert.deepEqual(lerCotas(agora, fontes), antiga(agora, fontes));
      assert.ok(lerCotasDetalhe(agora, fontes).janelas.every((j) => j.estado === "sem-leitura" && j.usado === null));
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("cotas: falha em uma fonte não derruba as outras e em mantém o comportamento anterior", () => {
  const agora = 2_000_000_000_000;
  const fontes: Fontes = {
    limiteClaude: () => { throw new Error("indisponível"); },
    limiteCodex: () => ({ plano: "", janelas: [{ minutos: 300, usado: 90, renovaEm: agora + 1000 }] }),
    lerCache: () => ({ em: agora, grupos: [{ nome: "Gemini", restantePct: 80, renovaEm: agora + 1000 }] }),
  };
  assert.deepEqual(lerCotas(agora, fontes), antiga(agora, fontes));
  assert.deepEqual(lerCotas(agora, fontes), { cota: { claude: {}, codex: { h5: 90 }, gemini: { d7: 20 } }, em: { codex: undefined } });
});
