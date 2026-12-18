import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { history, lerFinalLog, lerJsonSeguro, lerLinhasJsonl, limiteClaude, limiteCodex, linhaUso } from "./ia.ts";
import { duracao, estadoNos, etapaDe, maiorDuracao, segmentos, tipoFase } from "./ia-fases.ts";

test("lerFinalLog devolve exatamente as últimas 200 linhas, com ou sem quebra final", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "flow-final-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const id = "t1028111751-22943a30";
  const linhas = Array.from({ length: 500 }, (_, i) => `linha ${i + 1}`);
  for (const fim of ["", "\n"]) {
    writeFileSync(join(dir, `${id}.log`), linhas.join("\n") + fim);
    assert.equal(lerFinalLog(id, 200, dir), linhas.slice(300).join("\n"));
  }
  assert.equal(lerFinalLog("t1028111751-00000000", 200, dir), "");
});

test("lerFinalLog lê a cauda de arquivo de 1 MB e descarta a primeira linha cortada", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "flow-cauda-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const id = "t1028111751-22943a30";
  const ultimas = Array.from({ length: 200 }, (_, i) => `fim ${i + 1}`);
  writeFileSync(join(dir, `${id}.log`), "x".repeat(1024 * 1024) + "\n" + ultimas.join("\n") + "\n");
  assert.equal(lerFinalLog(id, 200, dir), ultimas.join("\n"));
  assert.equal(lerFinalLog(id, 10000, dir), ultimas.join("\n"));
});

test("lerFinalLog recusa ids maliciosos e links para fora da pasta", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "flow-id-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const id of ["../x", "a/b", "t1/../x", "..", "", "t1028111751-ZZZ", "x\\y", "..%2f..%2fetc", "t1028111751-22943a30\n"]) {
    assert.equal(lerFinalLog(id, 200, dir), null, id);
  }
  const logs = join(dir, "logs");
  mkdirSync(logs);
  writeFileSync(join(dir, "fora.log"), "privado");
  symlinkSync(join(dir, "fora.log"), join(logs, "t1028111751-22943a30.log"));
  assert.throws(() => lerFinalLog("t1028111751-22943a30", 200, logs));
});

test("lerJsonSeguro aceita só objetos íntegros", () => {
  for (const texto of ["", "{", "null", "[]", '"texto"', "123", "true"]) assert.equal(lerJsonSeguro(texto), null);
  assert.deepEqual(lerJsonSeguro(' {"pedido":"Teste"} '), { pedido: "Teste" });
});

test("lerLinhasJsonl preserva íntegros em CRLF e conta só registros inválidos", () => {
  const itens = [{ id: "t1", resultado: "aprovada" }, { id: "t2", resultado: "recusada" }];
  const texto = ["", "  ", JSON.stringify(itens[0]), '{"resultado":"sem id"}', "null", "[]", "42", '{"id":"sem resultado"}', '{"id":1,"resultado":"inválido"}', JSON.stringify(itens[1]), "", '{"id":"t1'].join("\r\n");
  assert.deepEqual(lerLinhasJsonl(texto), { itens, ruins: 7 });
  assert.deepEqual(lerLinhasJsonl("\n \n\r\n"), { itens: [], ruins: 0 });
});

test("history filtra antes do limite e distingue arquivo ausente de falha de leitura", (t) => {
  const root = mkdtempSync(join(tmpdir(), "ia-historico-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.deepEqual(history(2, root), { itens: [], ruins: 0 });
  const arquivo = join(root, "historico.jsonl");
  writeFileSync(arquivo, [
    JSON.stringify({ id: "t1", resultado: "aprovada" }),
    JSON.stringify({ id: "t2", resultado: "aprovada e publicada" }),
    "{", JSON.stringify({ id: "t3", resultado: "recusada" }), " ", '{"id":"t4',
  ].join("\n"));
  const historico = history(2, root);
  assert.deepEqual(historico.itens.map(({ id }) => id), ["t3", "t2"]);
  assert.equal(historico.ruins, 2);
  assert.equal(historico.itens[0].pedido, "");
  rmSync(arquivo);
  mkdirSync(arquivo);
  assert.match(history(2, root).erro ?? "", /Não foi possível ler o histórico/);
});

test("preparando tem tipo próprio e não cai em dev", () => {
  assert.equal(tipoFase("preparando"), "preparando");
  assert.equal(tipoFase("dev codex trabalhando"), "dev");
  assert.equal(etapaDe("preparando"), "pedido");
});

test("correção (qualquer sufixo) tem tipo próprio", () => {
  assert.equal(tipoFase("correção automática"), "correção");
  assert.equal(tipoFase("correção (gate)"), "correção");
  assert.equal(etapaDe("correção automática"), "dev");
  assert.equal(tipoFase("revisão (codex)"), "revisão");
});

const estados = (n: ReturnType<typeof estadoNos>) => n.map((x) => x.estado);

test("pipeline: entre fases mantém concluído até a última fase registrada", () => {
  const fases = [
    { fase: "preparando", fornecedor: "local", inicio: 0, fim: 100 },
    { fase: "especificação", fornecedor: "claude", inicio: 100, fim: 300 },
    { fase: "dev claude trabalhando", fornecedor: "codex", inicio: 300, fim: 900 },
  ];
  const n = estadoNos(fases, "rodando", 1000);
  assert.deepEqual(estados(n), ["feito", "feito", "feito", "futuro", "futuro", "futuro"]);
  assert.equal(n[2].fornecedor, "codex");
  assert.equal(n[2].dur, 600);
  assert.equal(n[3].fornecedor, null);
  const aberta = estadoNos([...fases.slice(0, 2), { fase: "dev", fornecedor: "claude", inicio: 300, fim: null }], "rodando", 500);
  assert.deepEqual(estados(aberta), ["feito", "feito", "ativo", "futuro", "futuro", "futuro"]);
});

test("pipeline: aguardando aprovação ativa o último nó e conclui os anteriores", () => {
  const fases = [{ fase: "gate", fornecedor: "local", inicio: 0, fim: 10 }];
  assert.deepEqual(estados(estadoNos(fases, "aprovacao", 20)), ["feito", "feito", "feito", "feito", "feito", "ativo"]);
});

test("pipeline: falha deixa os nós seguintes futuros", () => {
  const fases = [
    { fase: "preparando", fornecedor: "local", inicio: 0, fim: 10 },
    { fase: "dev", fornecedor: "claude", inicio: 10, fim: 50 },
    { fase: "gate", fornecedor: "local", inicio: 50, fim: 60 },
  ];
  assert.deepEqual(estados(estadoNos(fases, "falha", 100)), ["feito", "feito", "feito", "falha", "futuro", "futuro"]);
});

test("fase em andamento (fim: null) cresce até agora e usa escala comum", () => {
  const rodando = [{ fase: "dev claude trabalhando", fornecedor: "claude", inicio: 1000, fim: null }];
  const pronta = [
    { fase: "preparando", fornecedor: "local", inicio: 0, fim: 100 },
    { fase: "gate", fornecedor: "local", inicio: 100, fim: 400 },
  ];
  assert.equal(segmentos(rodando, 1500)[0].dur, 500);
  assert.equal(duracao(rodando, 3000), 2000);
  assert.equal(duracao(pronta, 3000), 400);
  assert.equal(maiorDuracao([rodando, pronta], 3000), 2000);
  assert.equal(maiorDuracao([rodando, pronta], 1200), 400);
});

test("limiteCodex lê o último rate_limits do transcript mais recente", () => {
  const dir = mkdtempSync(join(tmpdir(), "codex-"));
  assert.equal(limiteCodex(dir), null);
  mkdirSync(join(dir, "2026/10/15"), { recursive: true });
  const ev = (rl: unknown) => JSON.stringify({ type: "event_msg", payload: { type: "token_count", rate_limits: rl } });
  writeFileSync(join(dir, "2026/10/15/a.jsonl"), [
    ev({ primary: { used_percent: 10, window_minutes: 300, resets_at: 1000 }, secondary: null, plan_type: "plus" }),
    "linha parcial {",
    ev({ primary: { used_percent: 42.5, window_minutes: 300, resets_at: 2000 }, secondary: { used_percent: 7, window_minutes: 10080, resets_at: 9000 }, plan_type: "plus" }),
  ].join("\n"));
  const r = limiteCodex(dir);
  assert.equal(r?.plano, "plus");
  assert.deepEqual(r?.janelas, [
    { usado: 42.5, minutos: 300, renovaEm: 2000000 },
    { usado: 7, minutos: 10080, renovaEm: 9000000 },
  ]);
});

test("limiteCodex lê o rate_limits do transcript mais recente", () => {
  const dir = mkdtempSync(join(tmpdir(), "codex-recente-"));
  mkdirSync(join(dir, "2026/10/18"), { recursive: true });
  writeFileSync(join(dir, "2026/10/18/session.jsonl"), JSON.stringify({
    type: "event_msg", timestamp: new Date(2_000_000_000_000).toISOString(), payload: {
      type: "token_count", rate_limits: {
        primary: { used_percent: 84, window_minutes: 300, resets_at: 2_000_000_200 }, plan_type: "plus",
      },
    },
  }));

  assert.equal(limiteCodex(dir)?.janelas[0].usado, 84);
  assert.equal(limiteCodex(dir)?.em, 2_000_000_000_000);
});

test("limiteClaude lê janelas oficiais e sinaliza arquivo ausente, velho ou sem rate_limits", () => {
  const dir = mkdtempSync(join(tmpdir(), "claude-limites-"));
  const arquivo = join(dir, "limites.json");
  const agora = 2_000_000_000_000;
  assert.equal(limiteClaude(arquivo, agora).estado, "ausente");
  writeFileSync(arquivo, JSON.stringify({ em: agora / 1000, rate_limits: {
    five_hour: { used_percentage: 31.5, resets_at: agora / 1000 + 600 },
    seven_day: { used_percentage: 72, resets_at: agora / 1000 + 3600 },
  } }));
  assert.deepEqual(limiteClaude(arquivo, agora), { estado: "ok", idadeMs: 0, janelas: [
    { chave: "five_hour", usado: 31.5, renovaEm: agora + 600_000 },
    { chave: "seven_day", usado: 72, renovaEm: agora + 3_600_000 },
  ] });
  writeFileSync(arquivo, JSON.stringify({ em: agora / 1000 - 3601, rate_limits: null }));
  assert.deepEqual(limiteClaude(arquivo, agora), { estado: "sem-leitura", idadeMs: 3_601_000, janelas: [] });
  writeFileSync(arquivo, JSON.stringify({ em: agora / 1000 }));
  assert.deepEqual(limiteClaude(arquivo, agora), { estado: "sem-leitura", idadeMs: 0, janelas: [] });
});

test("limiteClaude ignora janelas já renovadas", () => {
  const dir = mkdtempSync(join(tmpdir(), "claude-renovado-"));
  const arquivo = join(dir, "limites.json");
  const agora = 2_000_000_000_000;
  writeFileSync(arquivo, JSON.stringify({ em: agora / 1000, rate_limits: {
    five_hour: { used_percentage: 95, resets_at: agora / 1000 - 1 },
    seven_day: { used_percentage: 70, resets_at: agora / 1000 + 60 },
  } }));
  assert.deepEqual(limiteClaude(arquivo, agora), { estado: "ok", idadeMs: 0, janelas: [
    { chave: "seven_day", usado: 70, renovaEm: agora + 60_000 },
  ] });
});

test("linhaUso inclui Gemini, marca cache velho e mantém estado ausente", () => {
  const agora = Date.parse("2026-10-20T12:00:00Z"), renovaEm = Date.parse("2026-10-25T22:30:04Z");
  const novo = linhaUso(null, null, agora, { em: agora, grupos: [{ nome: "Gemini", restantePct: 87, renovaEm }] });
  assert.match(novo.linha, /Gemini 7d 13% \(renova 25\/10, 19:30\)/);
  assert.equal(novo.alto, false);
  const velho = linhaUso(null, null, agora, { em: agora - 25 * 60_000, grupos: [{ nome: "Gemini", restantePct: 12, renovaEm }] });
  assert.match(velho.linha, /Gemini 7d 88% .*\[leitura de há 25 min\]/);
  assert.equal(velho.alto, false);
  assert.match(linhaUso(null, null, agora).linha, /Gemini sem leitura/);
});

test("linhaUso mostra uso, leitura velha, janela renovada e alerta", () => {
  const agora = Date.parse("2026-10-16T12:00:00Z");
  const em = agora / 1000 - 3 * 3600;
  const r = linhaUso({ em, rate_limits: { five_hour: { used_percentage: 1, resets_at: agora / 1000 + 3600 }, seven_day: { used_percentage: 96, resets_at: agora / 1000 + 86400 } } }, null, agora);
  assert.equal(r.alto, true);
  assert.match(r.linha, /5h 1%.*7d 96%.*leitura de há 3 h/);
  const v = linhaUso({ em, rate_limits: { five_hour: { used_percentage: 90, resets_at: agora / 1000 - 5 }, seven_day: { used_percentage: 10, resets_at: agora / 1000 + 86400 } } }, { plano: "plus", janelas: [{ usado: 5, minutos: 300, renovaEm: agora + 1000 }] }, agora);
  assert.equal(v.alto, false);
  assert.match(v.linha, /5h renovou \(antes 90%\)/);
  assert.match(v.linha, /Codex 5h 5%/);
  assert.match(linhaUso(null, null, agora).linha, /Claude sem leitura/);
});
