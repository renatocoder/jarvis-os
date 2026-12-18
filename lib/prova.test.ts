import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const root = mkdtempSync(path.join(tmpdir(), "vault-prova-"));
process.env.JARVIS_VAULT = root;
for (const d of ["tarefas", "facul/materias", "modelos", "ia", "rotina"]) mkdirSync(path.join(root, d), { recursive: true });
const mkTask = (name: string, due = "2026-10-25", category = "") => {
  const f = `tarefas/${name}.md`;
  writeFileSync(path.join(root, f), `---\ntipo: tarefa\nstatus: aberta\n${due ? `prazo: ${due}\n` : ""}${category ? `categoria: ${category}\n` : ""}materia: Redes\narea: trabalho\n---\n# ${name}\n`);
};
for (const n of ["MDS — Prova 2", "Álgebra — Av2", "APS — M4 — prova", "Redes — MP02", "Trabalho — Prova 2", "Exercício — P1", "Atividade de recuperação da Prova 1", "Atividade avaliativa sobre Árvores"]) mkTask(n);
mkTask("Rótulo aleatório", "2026-10-24", "prova");
mkTask("Redes — Prova 1", "2026-10-21");
mkTask("Prova sem data", "", "prova");
const life = await import("./life.ts");
const { calendarTasks, chipInfo } = await import("../components/prova.ts");

test("classifica provas pelo sufixo e categoria, sem confundir atividades", () => {
  const byName = new Map(life.tasks().map((t) => [t.name, t]));
  for (const name of ["MDS — Prova 2", "Álgebra — Av2", "APS — M4 — prova", "Redes — MP02", "Trabalho — Prova 2", "Exercício — P1", "Rótulo aleatório", "Prova sem data"])
    assert.equal(life.ehProva(byName.get(name)!), true, `${name} deve ser prova`);
  // Menção no meio do nome não classifica atividade de recuperação.
  assert.equal(life.ehProva(byName.get("Atividade de recuperação da Prova 1")!), false);
  // Tema de avaliação sem sufixo padronizado não classifica a atividade.
  assert.equal(life.ehProva(byName.get("Atividade avaliativa sobre Árvores")!), false);
});

test("provas vencidas saem das abertas e provas não contam como tarefas abertas", () => {
  const ts = life.tasks();
  assert.equal(life.abertas(ts).some((t) => t.name === "MDS — Prova 2"), false);
  assert.equal(life.provasAbertas(ts, "2026-10-22").some((t) => t.name === "Redes — Prova 1"), false);
  assert.equal(life.provasAbertas(ts, "2026-10-22").some((t) => t.name === "Prova sem data"), true);
  assert.equal(life.abertas(ts).some((t) => t.name === "Atividade avaliativa sobre Árvores"), true);
  assert.equal(life.abertas(ts).length, ts.filter((t) => !t.done && !life.ehProva(t)).length);
  assert.equal(life.proximaProva(ts.filter((t) => t.name === "Prova sem data"), "2026-10-22"), null);
});

test("chipInfo decide selo, data semanal e círculo sem JSX", () => {
  const byName = new Map(life.tasks().map((t) => [t.name, t]));
  const exam = chipInfo(byName.get("MDS — Prova 2")!);
  assert.equal(exam.selo, "Prova");
  assert.match(exam.dataComDia!, /^dom, 25\/10$/);
  assert.equal(exam.mostraCirculo, false);
  assert.deepEqual(chipInfo(byName.get("Prova sem data")!), { selo: "Prova", dataComDia: null, mostraCirculo: false });
  assert.deepEqual(chipInfo(byName.get("Atividade avaliativa sobre Árvores")!), { selo: null, dataComDia: null, mostraCirculo: true });
  assert.equal(chipInfo({ ...byName.get("Atividade avaliativa sobre Árvores")!, done: true }).mostraCirculo, true);
  assert.equal(chipInfo({ ...byName.get("MDS — Prova 2")!, done: true }).mostraCirculo, false);
  assert.match(readFileSync(new URL("../components/Calendar.tsx", import.meta.url), "utf8"), /import \{ chipInfo \}.*prova/);
});

test("tarefas preserva feitas no calendário e filtra prova vencida; texto do prazo sem data segue claro", () => {
  const fixtures = life.tasks();
  const completed = { ...fixtures.find((t) => t.name === "Atividade avaliativa sobre Árvores")!, done: true, due: "2026-10-23" };
  const delivered = calendarTasks([...fixtures, completed], "2026-10-22");
  assert.ok(delivered.includes(completed), "tarefa comum feita com prazo continua no calendário");
  assert.ok(!delivered.some((t) => t.name === "Redes — Prova 1"), "prova vencida não entra no calendário");
  const source = readFileSync(new URL("../app/tarefas/page.tsx", import.meta.url), "utf8");
  assert.match(source, /tasks=\{calendarTasks\(all, today\(\)\)\}/);
  assert.match(source, /sem prazo/);
  assert.match(source, /não aparecem no calendário/);
});

test("alerta e contexto mantêm prova aberta, sem prazo não entra em Com prazo", async () => {
  const { alerts, contextForAI } = await import("./context.ts");
  assert.ok(alerts("2026-10-22").some((x) => x.includes("MDS — Prova 2") && x.includes("Vence em até 7 dias")));
  assert.ok(!alerts("2026-10-22").some((x) => x.includes("Redes — Prova 1")));
  const context = contextForAI("2026-10-22");
  assert.ok(context.includes("PROVAS ABERTAS:") && context.includes("PROVA: MDS — Prova 2"));
  const prazo = context.slice(context.indexOf("Com prazo:"), context.indexOf("PROVAS ABERTAS:"));
  assert.ok(!prazo.includes("Prova sem data"));
});

test("prova não vira bloco da rotina", async () => {
  const { buildRoutine } = await import("./rotina.ts");
  const text = buildRoutine({ date: "2026-10-22", plan: { text: "", carbs: null, recovery: null, lifts: null, jiu: false, supplements: [] } as never,
    meals: { cafe: "café", almoco: "almoço", lanche: "lanche", jantar: "jantar" }, supplements: { manha: "", pre: "", noite: "" },
    classes: [], work: null, tasks: life.provasAbertas(life.tasks(), "2026-10-22"), mds: null });
  assert.doesNotMatch(text, /MDS — Prova 2|Prova sem data/);
});

test("matéria mostra prova sem data e não a escolhe como próxima prova", () => {
  const source = readFileSync(new URL("../app/faculdade/[materia]/page.tsx", import.meta.url), "utf8");
  assert.match(source, /<h2 className="section[^"]*">Provas<\/h2>/);
  const faculdade = readFileSync(new URL("../app/faculdade/page.tsx", import.meta.url), "utf8");
  assert.match(faculdade, /const nextExam = proximaProva\(mineExams, now\)/);
});

test("painel separa Esperando e Parado sem vermelho e mantém estado de atenção", async () => {
  const { corPonto } = await import("./ia-painel.ts");
  assert.notEqual(corPonto("Esperando"), corPonto("Parado"));
  assert.doesNotMatch(corPonto("Esperando"), /down/);
  assert.equal(corPonto("Precisa de você"), "var(--c-accent)");
});

test("painel de IA lê histórico uma vez e mantém 10 linhas", () => {
  const source = readFileSync(new URL("../app/ia/page.tsx", import.meta.url), "utf8");
  assert.equal((source.match(/history\(/g) ?? []).length, 1);
  assert.doesNotMatch(source, /history\(40\)/);
  assert.match(source, /hist\.slice\(0, 10\)/);
});
