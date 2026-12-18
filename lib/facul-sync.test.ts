// npm test — vault temporário, nunca o real. Itens no formato que fetchMoodle devolve.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const root = mkdtempSync(path.join(tmpdir(), "vault-"));
process.env.JARVIS_DB = ":memory:";
process.env.JARVIS_VAULT = root;
for (const d of ["tarefas", "modelos", "facul/materias"]) mkdirSync(path.join(root, d), { recursive: true });
writeFileSync(path.join(root, "modelos", "Tarefa.md"), "---\ntipo: tarefa\nstatus: aberta\nprazo:\nmateria:\n---\n# {{title}}\n\n- \n");
for (const m of ["Álgebra Linear", "Algoritmos e Estrutura de Dados", "Redes de Computadores"])
  writeFileSync(path.join(root, "facul/materias", `${m}.md`), "---\ntipo: materia\n---\n");
const manual = "---\ntipo: tarefa\nstatus: aberta\nprazo: 2026-10-05\nmateria: \"[[Algoritmos e Estrutura de Dados]]\"\n---\n# AED — MP1\n\n- minhas anotações\n";
writeFileSync(path.join(root, "tarefas", "AED — MP1.md"), manual);
const { applyMoodle, matchCourse } = await import("./facul-sync.ts");
const { notes } = await import("./vault.ts");
const vaultCourses = ["Álgebra Linear", "Algoritmos e Estrutura de Dados", "Redes de Computadores"];

test("casa o nome do Moodle com a matéria do vault", () => {
  assert.equal(matchCourse("ÁLGEBRA LINEAR E GEOMETRIA ANALÍTICA - 2026/2", vaultCourses), "Álgebra Linear");
  assert.equal(matchCourse("ALGORITMOS E ESTRUTURAS DE DADOS - TURMA A", vaultCourses), "Algoritmos e Estrutura de Dados");
  assert.equal(matchCourse("Ambientação EAD", vaultCourses), null);
});

const items = [
  { id: "assign:1", course: "ALGORITMOS E ESTRUTURAS DE DADOS", name: "MP1", due: "2026-10-05", done: true, grade: "8,50" },
  { id: "quiz:2", course: "REDES DE COMPUTADORES", name: "Quiz 1", due: "2026-10-20", done: false, grade: null },
];

test("adota a tarefa manual de mesmo prazo, marca feita e não toca no corpo", () => {
  const r = applyMoodle(items);
  assert.deepEqual(r, { created: 1, updated: 1 });
  const aed = readFileSync(path.join(root, "tarefas", "AED — MP1.md"), "utf8");
  assert.match(aed, /status: feita/);
  assert.match(aed, /moodle_id: assign:1/);
  assert.match(aed, /nota: "8,50"/);
  assert.ok(aed.endsWith("# AED — MP1\n\n- minhas anotações\n"));
  const quiz = notes("tarefas").find((n) => n.name === "Quiz 1")!;
  assert.equal(quiz.data.materia, "[[Redes de Computadores]]");
  assert.equal(quiz.data.status, "aberta");
});

test("rodar de novo não duplica nem reabre tarefa feita", () => {
  writeFileSync(path.join(root, "tarefas", "Quiz 1.md"), readFileSync(path.join(root, "tarefas", "Quiz 1.md"), "utf8").replace("status: aberta", "status: feita"));
  assert.deepEqual(applyMoodle(items), { created: 0, updated: 2 });
  assert.equal(notes("tarefas").length, 2);
  assert.equal(notes("tarefas").find((n) => n.name === "Quiz 1")!.data.status, "feita");
});

test("mantém prazo ajustado manualmente quando sincroniza do Moodle", async () => {
  const quiz = notes("tarefas").find((n) => n.name === "Quiz 1")!;
  const { setField } = await import("./vault.ts");
  setField(quiz.file, "prazo", "2026-10-22");
  setField(quiz.file, "prazo_manual", "true");
  applyMoodle([{ ...items[1], due: "2026-10-20" }]);
  const updated = notes("tarefas").find((n) => n.name === "Quiz 1")!;
  assert.equal(updated.data.prazo, "2026-10-22");
});

test("aviso de mudança do Moodle: só com prazo_moodle prévio diferente, e persiste", async () => {
  const { setField } = await import("./vault.ts");
  const get = () => notes("tarefas").find((n) => n.name === "Quiz 1")!;
  // Primeiro sync com prazo manual e sem prazo_moodle prévio: grava, não avisa.
  setField(get().file, "prazo_moodle", "");
  applyMoodle([{ ...items[1], due: "2026-10-20" }]);
  assert.equal(get().data.prazo_moodle, "2026-10-20");
  assert.notEqual(get().data.moodle_mudou, "true");
  // Repetido igual: continua sem aviso.
  applyMoodle([{ ...items[1], due: "2026-10-20" }]);
  assert.notEqual(get().data.moodle_mudou, "true");
  // Moodle muda: liga o aviso, mantém o prazo manual.
  applyMoodle([{ ...items[1], due: "2026-10-25" }]);
  assert.equal(get().data.moodle_mudou, "true");
  assert.equal(get().data.prazo, "2026-10-22");
  assert.equal(get().data.prazo_moodle, "2026-10-25");
  // Sync repetido igual mantém a flag.
  applyMoodle([{ ...items[1], due: "2026-10-25" }]);
  assert.equal(get().data.moodle_mudou, "true");
});

test("tidyTasks separa as tarefas em pastas e notes() continua achando todas", async () => {
  const { tidyTasks } = await import("./vault.ts");
  const w = (n: string, fm: string) => writeFileSync(path.join(root, "tarefas", `${n}.md`), `---\ntipo: tarefa\n${fm}\n---\n# ${n}\n`);
  w("Pessoal X", "status: aberta");
  w("Trabalho X", "status: aberta\narea: trabalho");
  w("Feita X", "status: feita\narea: trabalho");
  w("Facul X", "status: aberta\nmateria: \"[[Álgebra Linear]]\"");
  const before = notes("tarefas").length;
  tidyTasks();
  const where = (n: string) => notes("tarefas").find((t) => t.name === n)?.file;
  assert.equal(where("Pessoal X"), path.join("tarefas", "pessoal", "Pessoal X.md"));
  assert.equal(where("Trabalho X"), path.join("tarefas", "trabalho", "Trabalho X.md"));
  assert.equal(where("Feita X"), path.join("tarefas", "feitas", "Feita X.md"));
  assert.equal(where("Facul X"), path.join("tarefas", "facul", "Facul X.md"));
  assert.equal(notes("tarefas").length, before);
  assert.equal(tidyTasks(), 0);
});
