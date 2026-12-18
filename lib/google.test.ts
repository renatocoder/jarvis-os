// npm test — só a conciliação (pura), sem rede nem vault.
import { test } from "node:test";
import assert from "node:assert/strict";
import { eventBody, reconcile, reminderOps, type GTask } from "./google.ts";

const note = (name: string, data: Record<string, string>) => ({ file: `tarefas/${name}.md`, name, data, body: "" });
const g = (id: string, title: string, done: boolean, due?: string): GTask =>
  ({ id, title, status: done ? "completed" : "needsAction", due: due && `${due}T00:00:00.000Z` });
const snap = (title: string, done: boolean, due: string | null) => ({ title, done, due });

test("sobe só tarefa aberta com prazo", () => {
  const { ops } = reconcile([
    note("Com prazo", { status: "aberta", prazo: "2026-10-10" }),
    note("Sem prazo", { status: "aberta", prazo: "" }),
    note("Feita", { status: "feita", prazo: "2026-10-01" }),
  ], [], {});
  assert.deepEqual(ops.map((o) => o.kind), ["insert"]);
});

test("concluir no Google conclui no Jarvis; concluir no Jarvis conclui no Google", () => {
  const last = { a: snap("A", false, "2026-10-10"), b: snap("B", false, "2026-10-10") };
  const { ops, next } = reconcile(
    [note("A", { status: "aberta", prazo: "2026-10-10", google_id: "a" }), note("B", { status: "feita", prazo: "2026-10-10", google_id: "b" })],
    [g("a", "A", true, "2026-10-10"), g("b", "B", false, "2026-10-10")], last);
  assert.deepEqual(ops.find((o) => o.kind === "pull"), { kind: "pull", file: "tarefas/A.md", key: "status", value: "feita" });
  assert.deepEqual(ops.find((o) => o.kind === "push"), { kind: "push", id: "b", patch: { title: "B", status: "completed", due: "2026-10-10T00:00:00.000Z" } });
  assert.equal(next.a.done, true);
  assert.equal(next.b.done, true);
});

test("prazo mudado no Google desce; os dois mudaram, o Jarvis ganha", () => {
  const last = { a: snap("A", false, "2026-10-10"), b: snap("B", false, "2026-10-10") };
  const { ops } = reconcile(
    [note("A", { status: "aberta", prazo: "2026-10-10", google_id: "a" }), note("B", { status: "aberta", prazo: "2026-10-12", google_id: "b" })],
    [g("a", "A", false, "2026-10-15"), g("b", "B", false, "2026-10-20")], last);
  assert.deepEqual(ops.filter((o) => o.kind === "pull"), [{ kind: "pull", file: "tarefas/A.md", key: "prazo", value: "2026-10-15" }]);
  assert.equal(ops.find((o) => o.kind === "push" && o.id === "b")?.kind, "push");
});

test("sem mudança, nada a fazer", () => {
  const { ops } = reconcile([note("A", { status: "aberta", prazo: "2026-10-10", google_id: "a" })], [g("a", "A", false, "2026-10-10")],
    { a: snap("A", false, "2026-10-10") });
  assert.deepEqual(ops, []);
});

test("criada no Google vira nota; apagada de um lado some do outro", () => {
  const { ops } = reconcile(
    [note("Apagada no Google", { status: "aberta", prazo: "2026-10-10", google_id: "x" })],
    [g("novo", "Ligar pro banco", false, "2026-10-11"), g("orfa", "Nota apagada", false, "2026-10-11")],
    { x: snap("Apagada no Google", false, "2026-10-10"), orfa: snap("Nota apagada", false, "2026-10-11") });
  assert.deepEqual(ops.map((o) => o.kind).sort(), ["note", "remove", "unlink"]);
});

test("evento: com hora vai no fuso de Brasília; dia inteiro termina no dia seguinte (fim exclusivo do Google)", () => {
  assert.deepEqual(eventBody({ title: "Dentista", date: "2026-10-09", start: "10:30", end: "11:15", allDay: false }), {
    summary: "Dentista",
    start: { dateTime: "2026-10-09T10:30:00", timeZone: "America/Sao_Paulo" },
    end: { dateTime: "2026-10-09T11:15:00", timeZone: "America/Sao_Paulo" },
  });
  assert.deepEqual(eventBody({ title: "Feriado", date: "2026-10-31", allDay: true }), { summary: "Feriado", start: { date: "2026-10-31" }, end: { date: "2026-11-01" } });
  assert.throws(() => eventBody({ title: "x", date: "2026-10-09", start: "11:00", end: "10:00", allDay: false }));
});

test("editar só o título não mexe no período (evento de vários dias continua inteiro)", () => {
  const before = { title: "Viagem", date: "2026-10-10", allDay: true };
  assert.deepEqual(eventBody({ ...before, title: "Viagem pra SP" }, before), { summary: "Viagem pra SP" });
  assert.deepEqual(eventBody(before, before), {});
});

test("lembrete: aberta com prazo e hora cria evento de 15 min; igual não repete; mudou atualiza; feita ou sem hora apaga", () => {
  const n = (data: Record<string, string>) => note("Ligar pro banco", { status: "aberta", prazo: "2026-10-14", hora: "15:00", ...data });
  const [c] = reminderOps([n({})]);
  assert.equal(c.kind, "create");
  assert.deepEqual(c.ev, { title: "Ligar pro banco", date: "2026-10-14", start: "15:00", end: "15:15", allDay: false });
  const sync = { evento_google: "e1", evento_em: c.sig! };
  assert.deepEqual(reminderOps([n(sync)]), []);
  assert.equal(reminderOps([n({ ...sync, hora: "16:00" })])[0].kind, "update");
  assert.equal(reminderOps([n({ ...sync, status: "feita" })])[0].kind, "delete");
  assert.equal(reminderOps([n({ ...sync, hora: "" })])[0].kind, "delete");
  assert.deepEqual(reminderOps([n({ hora: "" }), n({ status: "feita" })]), []);
  assert.equal(reminderOps([n({ hora: "23:50" })])[0].ev!.end, "23:59");
});
