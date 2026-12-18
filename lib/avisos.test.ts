import { test } from "node:test";
import assert from "node:assert/strict";

process.env.JARVIS_DB = ":memory:";
const { db } = await import("./db.ts");
const { avisar, listar, naoLidos, marcarLido, marcarTodos } = await import("./avisos.ts");
const { avisosLimite, avisoPrazoMoodle, JANELA_PRAZO_MOODLE_H } = await import("./avisos-gatilhos.ts");
const { readFileSync } = await import("node:fs");

const base = new Date("2026-01-10T12:00:00Z");
const hora = (h: number) => new Date(base.getTime() + h * 3600_000);
const sem = { notificar: false };
const total = () => (db.prepare("SELECT COUNT(*) AS n FROM avisos").get() as { n: number }).n;

test("insere sem chave, não lido e no topo", () => {
  db.exec("DELETE FROM avisos");
  assert.equal(avisar({ tipo: "geral", titulo: "Oi" }, { agora: base, ...sem }), true);
  const [a] = listar();
  assert.equal(a.lido, 0);
  assert.equal(a.enviado, 0);
  assert.ok(!Number.isNaN(Date.parse(a.em)));
  assert.equal(a.titulo, "Oi");
});

test("dedupe por chave dentro e fora da janela", () => {
  db.exec("DELETE FROM avisos");
  const a = { tipo: "t", titulo: "X", chave: "k" };
  assert.equal(avisar(a, { agora: base, ...sem }), true);
  assert.equal(avisar(a, { agora: hora(1), ...sem }), false);
  assert.equal(total(), 1);
  assert.equal(avisar(a, { agora: hora(7), ...sem }), true);
  assert.equal(total(), 2);
  db.exec("DELETE FROM avisos");
  avisar(a, { agora: base, ...sem });
  assert.equal(avisar(a, { agora: hora(7), janelaH: 12, ...sem }), false);
});

test("chaves diferentes ou ausentes sempre inserem", () => {
  db.exec("DELETE FROM avisos");
  assert.equal(avisar({ tipo: "t", titulo: "A", chave: "a" }, { agora: base, ...sem }), true);
  assert.equal(avisar({ tipo: "t", titulo: "B", chave: "b" }, { agora: base, ...sem }), true);
  assert.equal(avisar({ tipo: "t", titulo: "C" }, { agora: base, ...sem }), true);
  assert.equal(avisar({ tipo: "t", titulo: "C" }, { agora: base, ...sem }), true);
  assert.equal(total(), 4);
});

test("naoLidos e marcarLido", () => {
  db.exec("DELETE FROM avisos");
  avisar({ tipo: "t", titulo: "A" }, { agora: base, ...sem });
  avisar({ tipo: "t", titulo: "B" }, { agora: hora(1), ...sem });
  assert.equal(naoLidos(), 2);
  assert.equal(marcarLido(listar()[0].id), 1);
  assert.equal(naoLidos(), 1);
  assert.equal(marcarLido(99999), 0);
});

test("marcarTodos", () => {
  db.exec("DELETE FROM avisos");
  avisar({ tipo: "t", titulo: "A" }, { agora: base, ...sem });
  avisar({ tipo: "t", titulo: "B" }, { agora: hora(1), ...sem });
  assert.equal(marcarTodos(), 2);
  assert.equal(naoLidos(), 0);
  assert.equal(marcarTodos(), 0);
});

test("listar respeita limite e ordem", () => {
  db.exec("DELETE FROM avisos");
  for (const [i, t] of ["A", "B", "C"].entries()) avisar({ tipo: "t", titulo: t }, { agora: hora(i), ...sem });
  assert.deepEqual(listar(2).map((a) => a.titulo), ["C", "B"]);
});

test("limites sem leitura ou sem janelas não geram aviso", () => {
  assert.deepEqual(avisosLimite(null, null, base.getTime()), []);
  assert.deepEqual(avisosLimite([], [], base.getTime()), []);
  assert.deepEqual(avisosLimite([{ usado: 99, renovaEm: base.getTime() - 1 }], [], base.getTime()), []);
});

const quiz = { id: "q1", course: "Cálculo", name: "Quiz 3", due: "2026-10-24", done: false, closes: "2026-10-24T08:00" };
const P = Date.parse("2026-10-24T08:00:00-03:00");
const H = 3600_000;

test("prazo do Moodle usa o horário real de closes", () => {
  const a = avisoPrazoMoodle(quiz, P - 2 * H);
  assert.ok(a);
  assert.match(a.texto, /08:00/);
  assert.doesNotMatch(a.texto, /23:59/);
});

test("prazo do Moodle não avisa depois de fechar, no fechamento, nem com mais de 24 h", () => {
  assert.equal(avisoPrazoMoodle(quiz, P + H), null);
  assert.equal(avisoPrazoMoodle(quiz, P), null);
  assert.equal(avisoPrazoMoodle(quiz, P - 25 * H), null);
  assert.equal(avisoPrazoMoodle({ ...quiz, done: true }, P - 2 * H), null);
});

test("prazo do Moodle usa cutoff sem closes e cai no fim do dia sem os dois", () => {
  const { closes: _c, ...semCloses } = quiz;
  void _c;
  assert.match(avisoPrazoMoodle({ ...semCloses, cutoff: "2026-10-24T10:00" }, P)!.texto, /10:00/);
  const fim = avisoPrazoMoodle(semCloses, Date.parse("2026-10-24T20:00:00-03:00"));
  assert.match(fim!.texto, /23:59/);
});

test("prazo do Moodle: um sync de hora em hora gera uma só notificação", () => {
  db.exec("DELETE FROM avisos");
  const a = avisoPrazoMoodle(quiz, P - 2 * H)!;
  const resultados = [23, 16, 9, 1].map((h) => avisar(a, { janelaH: JANELA_PRAZO_MOODLE_H, agora: new Date(P - h * H), ...sem }));
  assert.deepEqual(resultados, [true, false, false, false]);
  assert.equal(total(), 1);
});

test("syncMoodle passa a janela de dedupe do prazo", () => {
  const src = readFileSync(new URL("./facul-sync.ts", import.meta.url), "utf8");
  assert.ok(src.includes("avisar(aviso, { janelaH: JANELA_PRAZO_MOODLE_H })"));
});

test("limite deduplica por IA por seis horas e informa renovação", () => {
  db.exec("DELETE FROM avisos");
  const j = [{ usado: 85, renovaEm: Date.parse("2026-01-10T15:30:00Z") }];
  const inserir = (claude: typeof j | null, codex: typeof j | null, agora: Date) => {
    for (const a of avisosLimite(claude, codex, agora.getTime())) avisar(a, { agora, ...sem });
  };
  inserir(j, null, base);
  inserir(j, null, hora(1));
  inserir(null, j, hora(1));
  assert.equal(total(), 2);
  assert.match(listar().find((a) => a.chave === "limite-ia:claude")!.texto!, /renova às 10\/01.*12:30/);
});
