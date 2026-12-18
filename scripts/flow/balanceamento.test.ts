import { test } from "node:test";
import assert from "node:assert/strict";
import { avisoSoCodex, bloqueioRecente, devAposLimite, escolherDev, escolherLeitor, folga, revisorDe } from "./balanceamento.ts";

const base = { vivas: { claude: 0, codex: 0 }, dia: { claude: 0, codex: 0 }, emLimite: { claude: false, codex: false }, paralelo: 2, cota: { claude: {}, codex: {} } };

test("menos vivas ganha; empate resolve pelo dia; empate final é o codex", () => {
  assert.equal(escolherDev({ ...base, vivas: { claude: 0, codex: 1 } }).dev, "claude");
  assert.equal(escolherDev({ ...base, vivas: { claude: 1, codex: 1 }, dia: { claude: 2, codex: 5 } }).dev, "claude");
  assert.equal(escolherDev(base).dev, "codex");
});
test("quem está em limite ou cheio é pulado; os dois assim dão null", () => {
  assert.equal(escolherDev({ ...base, emLimite: { claude: false, codex: true } }).dev, "claude");
  assert.equal(escolherDev({ ...base, vivas: { claude: 0, codex: 2 } }).dev, "claude");
  assert.equal(escolherDev({ ...base, vivas: { claude: 2, codex: 0 }, emLimite: { claude: false, codex: true } }).dev, null);
  assert.equal(escolherDev({ ...base, emLimite: { claude: true, codex: true } }).dev, null);
});
test("o revisor é sempre o outro", () => {
  assert.equal(revisorDe("claude"), "codex");
  assert.equal(revisorDe("codex"), "claude");
});

test("Codex em limite encaminha ao Claude livre", () => {
  const estado = { emLimite: false, vivas: 0, paralelo: 2, worktreeLimpa: true };
  assert.equal(devAposLimite("codex", estado), "claude");
  assert.equal(devAposLimite("claude", estado), "codex");
  assert.equal(devAposLimite("codex", { ...estado, emLimite: true }), null);
  assert.equal(devAposLimite("codex", { ...estado, vivas: 2 }), null);
  assert.equal(devAposLimite("codex", { ...estado, worktreeLimpa: false }), null);
});

test("uma janela usada em 99% ou mais exclui o dev e explica a escolha", () => {
  const h5 = escolherDev({ ...base, cota: { claude: { h5: 99 }, codex: {} } });
  assert.equal(h5.dev, "codex");
  assert.equal(h5.razao, "codex: claude 5h 99%");
  const d7 = escolherDev({ ...base, cota: { claude: { d7: 99 }, codex: { h5: 20, d7: 30 } } });
  assert.equal(d7.dev, "codex");
  assert.match(d7.razao, /claude 7d 99%/);
  assert.equal(escolherDev({ ...base, cota: { claude: {}, codex: { h5: 99, d7: 0 } } }).dev, "claude");
  assert.deepEqual(escolherDev({ ...base, cota: { claude: { h5: 99 }, codex: { d7: 99 } } }), { dev: null, razao: "todos >=99%" });
});

test("maior folga ponderada ganha antes das contagens de tarefas", () => {
  const cota = { claude: { h5: 10, d7: 10 }, codex: { h5: 60, d7: 60 } };
  assert.equal(escolherDev({ ...base, cota }).dev, "claude");
  assert.equal(escolherDev({ ...base, cota, vivas: { claude: 1, codex: 0 }, dia: { claude: 9, codex: 0 } }).dev, "claude");
  assert.deepEqual(escolherDev({ ...base, cota: { claude: { h5: 10, d7: 40 }, codex: { h5: 60, d7: 60 } } }), { dev: "claude", razao: "claude: folga 72 vs 40" });
  assert.equal(escolherDev({ ...base, cota: { claude: { h5: 10, d7: 70 }, codex: { h5: 70, d7: 10 } } }).dev, "codex");
});

test("folgas no mesmo passo de dez preservam vivas, dia e Codex no empate", () => {
  const cota = { claude: { h5: 41 }, codex: { h5: 49 } };
  assert.equal(escolherDev({ ...base, cota, vivas: { claude: 0, codex: 1 } }).dev, "claude");
  assert.equal(escolherDev({ ...base, cota, dia: { claude: 2, codex: 5 } }).dev, "claude");
  assert.equal(escolherDev({ ...base, cota }).dev, "codex");
  assert.deepEqual(escolherDev(base), { dev: "codex", razao: "codex: empate" });
});

test("cota não libera dev cheio nem Claude excluído pelo so-codex", () => {
  const cota = { claude: { h5: 5 }, codex: { h5: 70 } };
  assert.equal(escolherDev({ ...base, cota, emLimite: { claude: true, codex: false } }).dev, "codex");
  assert.equal(escolherDev({ ...base, cota, vivas: { claude: 2, codex: 0 } }).dev, "codex");
});

test("aviso do so-codex exige as duas janelas do Claude lidas e abaixo de 50%", () => {
  assert.equal(avisoSoCodex(true, { h5: 5, d7: 20 }), "so-codex ligado e Claude com folga (5h 5%, 7d 20%)");
  assert.equal(avisoSoCodex(true, { h5: 70, d7: 20 }), null);
  assert.equal(avisoSoCodex(true, { h5: 5, d7: 50 }), null);
  assert.equal(avisoSoCodex(true, { h5: 50, d7: 5 }), null);
  assert.equal(avisoSoCodex(true, { h5: 5 }), null);
  assert.equal(avisoSoCodex(true, {}), null);
  assert.equal(avisoSoCodex(false, { h5: 5, d7: 20 }), null);
});

test("leitor prefere folga e Gemini no empate; cotas esgotadas pulam o brief", () => {
  assert.equal(escolherLeitor({ cota: { gemini: { d7: 40 }, claude: { h5: 65, d7: 65 }, codex: { h5: 70, d7: 70 } } }).quem, "gemini");
  assert.equal(escolherLeitor({ cota: { gemini: { d7: 99 }, claude: { h5: 65 }, codex: { h5: 70 } } }).quem, "claude");
  assert.equal(escolherLeitor({ cota: { gemini: { d7: 99 }, claude: { d7: 99 }, codex: { h5: 99 } } }).quem, null);
  assert.equal(escolherLeitor({ cota: { gemini: {}, claude: {}, codex: {} } }).quem, "gemini");
  assert.equal(escolherLeitor({ cota: { gemini: { d7: 40 }, claude: { h5: 0, d7: 0 }, codex: { h5: 10 } } }).quem, "claude");
});

test("leitor compara a folga exata dentro da mesma faixa e explica o resultado", () => {
  assert.deepEqual(escolherLeitor({ cota: { gemini: { d7: 99 }, claude: { h5: 65 }, codex: { h5: 70 } } }), { quem: "claude", razao: "claude: folga 35 vs 30" });
  assert.deepEqual(escolherLeitor({ cota: { gemini: { d7: 66 }, claude: { h5: 65 }, codex: { h5: 70 } } }), { quem: "claude", razao: "claude: folga 35 vs 34" });
  assert.deepEqual(escolherLeitor({ cota: { gemini: { d7: 65 }, claude: { h5: 66 }, codex: { h5: 70 } } }), { quem: "gemini", razao: "gemini: folga 35 vs 34" });
  assert.deepEqual(escolherLeitor({ cota: { gemini: { d7: 65 }, claude: { h5: 65 }, codex: { h5: 65 } } }), { quem: "gemini", razao: "gemini: empate" });
});

test("folga pondera 5h em 40% e 7d em 60%, usando só janelas lidas", () => {
  assert.equal(folga({ h5: 10, d7: 40 }), 72);
  assert.equal(folga({ d7: 40 }), 60);
  assert.equal(folga({ h5: 20 }), 80);
  assert.equal(folga({}), 50);
  assert.equal(folga({ h5: 0, d7: 0 }), 100);
  assert.equal(folga({ h5: 100, d7: 100 }), 0);
  assert.equal(folga({ h5: 0 }), 100);
  assert.equal(folga({ d7: 100 }), 0);
});

test("bloqueio de 429 só vale por cinco horas e cede a uma leitura posterior com folga", () => {
  const leitura = { agora: 20_000_000, marcadoEm: 19_000_000, cota: {} };
  assert.equal(bloqueioRecente(leitura), true);
  assert.equal(bloqueioRecente({ ...leitura, marcadoEm: 2_000_000 }), false);
  assert.equal(bloqueioRecente({ ...leitura, marcadoEm: 1_999_999 }), false);
  assert.equal(bloqueioRecente({ ...leitura, marcadoEm: undefined }), false);
  assert.equal(bloqueioRecente({ ...leitura, cota: { h5: 20 }, lidaEm: 19_500_000 }), false);
  assert.equal(bloqueioRecente({ ...leitura, cota: { d7: 20 }, lidaEm: 19_500_000 }), false);
  assert.equal(bloqueioRecente({ ...leitura, cota: { h5: 20 }, lidaEm: 18_500_000 }), true);
  assert.equal(bloqueioRecente({ ...leitura, cota: { h5: 20 }, lidaEm: 19_000_000 }), true);
  assert.equal(bloqueioRecente({ ...leitura, cota: { h5: 20 } }), true);
  assert.equal(bloqueioRecente({ ...leitura, lidaEm: 19_500_000 }), true);
  assert.equal(bloqueioRecente({ ...leitura, cota: { h5: 20, d7: 99 }, lidaEm: 19_500_000 }), true);
});

test("sem margem: até 98% ainda recebe tarefa (só o 429 real para)", () => {
  assert.equal(escolherDev({ ...base, cota: { claude: { h5: 98, d7: 98 }, codex: { h5: 98, d7: 98 } } }).dev !== null, true);
});
