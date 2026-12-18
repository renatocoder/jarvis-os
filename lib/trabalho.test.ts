// npm test — vault temporário com a nota do estágio, o checklist de SQL e o modelo do diário.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const root = mkdtempSync(path.join(tmpdir(), "vault-"));
process.env.JARVIS_VAULT = root;
for (const d of ["carreira", "modelos", "trabalho"]) mkdirSync(path.join(root, d));
writeFileSync(path.join(root, "carreira/Trabalho.md"), "---\ninicio: 2026-10-26\nfim:\nhorario: 12:00–18:00\npresencial: Seg, Sex\nlocal: Escritório\n---\n# Estágio\n");
writeFileSync(path.join(root, "carreira/SQL.md"), "# SQL\n\n- [x] SELECT\n- [ ] CTEs\n- [ ] Window functions\n");
writeFileSync(path.join(root, "modelos/Trabalho.md"), "---\ntipo: trabalho\ndata:\n---\n# {{title}}\n\n## Fiz\n\n## Aprendi\n\n## Dúvidas\n");

const { workOn, ensureDay, journal, openQuestions, sqlTopics, SECTIONS } = await import("./trabalho.ts");
const { appendToSection, toggleCheck } = await import("./vault.ts");

test("escala: antes do início, presencial, remoto e fim de semana", () => {
  assert.equal(workOn("2026-10-23"), null);
  assert.deepEqual(workOn("2026-10-26"), { from: "12:00", to: "18:00", presencial: true, local: "Escritório" }); // segunda
  assert.equal(workOn("2026-10-28")?.presencial, false); // quarta
  assert.equal(workOn("2026-10-31"), null); // sábado
});

test("diário: acrescenta no fim da seção certa e dúvidas abertas ignoram as resolvidas", () => {
  const f = ensureDay("2026-10-26");
  appendToSection(f, SECTIONS.fiz, "- Query de vendas");
  appendToSection(f, SECTIONS.fiz, "- Revisei o ETL");
  appendToSection(f, SECTIONS.duvida, "- [ ] Onde fica o dicionário de dados?");
  appendToSection(f, SECTIONS.duvida, "- [ ] Quem aprova deploy?");
  appendToSection(f, "Extra", "- seção nova");
  const text = readFileSync(path.join(root, f), "utf8");
  assert.match(text, /## Fiz\n- Query de vendas\n- Revisei o ETL\n\n## Aprendi/);
  assert.match(text, /\n## Extra\n- seção nova\n$/);
  const qs = openQuestions();
  assert.equal(qs.length, 2);
  toggleCheck(f, qs[0].line);
  assert.deepEqual(openQuestions().map((q) => q.text), ["Quem aprova deploy?"]);
  assert.deepEqual(journal()[0].sections[SECTIONS.fiz].map((i) => i.text), ["Query de vendas", "Revisei o ETL"]);
});

test("SQL: conta feitos e abertos", () => {
  const t = sqlTopics();
  assert.equal(t.length, 3);
  assert.equal(t.filter((x) => x.done).length, 1);
});

test("semana, status e próxima presencial", async () => {
  const { workWeek, status, nextPresencial } = await import("./trabalho.ts");
  assert.deepEqual(workWeek("2026-10-12").map((d) => d.date), ["2026-10-26", "2026-10-27", "2026-10-28", "2026-10-29", "2026-10-30"]);
  assert.equal(workWeek("2026-10-31")[0].date, "2026-11-02"); // sábado → próxima semana
  assert.match(status("2026-10-25", "10:00"), /^Começa amanhã/);
  assert.equal(status("2026-10-26", "13:00"), "No estágio até 18:00 · presencial no Escritório");
  assert.match(status("2026-10-26", "19:00"), /amanhã remoto/);
  assert.equal(nextPresencial("2026-10-26", "19:00"), "2026-10-30");
});

test("resumo da semana, consultas e glossário", async () => {
  const { weekSummary, queries, terms } = await import("./trabalho.ts");
  const s = weekSummary("2026-10-28");
  assert.match(s, /Fiz:\n- Query de vendas\n- Revisei o ETL/);
  assert.match(s, /Dúvidas:\n- Quem aprova deploy\?/);
  writeFileSync(path.join(root, "trabalho/Consultas.md"), "# Consultas\n\n## Vendas\nPor mês\n```sql\nSELECT 1\n```\n\n## Clientes\n```sql\nSELECT 2\n```\n");
  assert.deepEqual(queries(), [{ title: "Vendas", note: "Por mês", sql: "SELECT 1" }, { title: "Clientes", note: "", sql: "SELECT 2" }]);
  writeFileSync(path.join(root, "trabalho/Glossário.md"), "## Termos\n- ** HML**: homologação\n- **ETL**: carga\n");
  assert.deepEqual(terms().map((t) => t.term), ["ETL", "HML"]);
});

test("rodada 2: linha obsoleta, ## no SQL, data inválida e início no fim de semana", async () => {
  const { job, workWeek, queries } = await import("./trabalho.ts");
  // A nota ganhou uma linha em cima: o número velho aponta pro item errado, o texto acha o certo.
  const f = ensureDay("2026-11-03");
  appendToSection(f, SECTIONS.duvida, "- [ ] A");
  appendToSection(f, SECTIONS.duvida, "- [ ] B");
  const [, b] = openQuestions().filter((q) => q.date === "2026-11-03");
  const p = path.join(root, f);
  writeFileSync(p, readFileSync(p, "utf8").replace("- [ ] A", "- [ ] Nova\n- [ ] A"));
  toggleCheck(f, b.line, b.text);
  assert.deepEqual(openQuestions().filter((q) => q.date === "2026-11-03").map((q) => q.text), ["Nova", "A"]);
  assert.throws(() => toggleCheck(f, b.line, "sumiu"), /a nota mudou/);

  writeFileSync(path.join(root, "trabalho/Consultas.md"), "## Uma\n```sql\nSELECT 1\n## não é título\n```\n\n## Duas\n```sql\nSELECT 2\n```\n");
  assert.deepEqual(queries().map((q) => [q.title, q.sql]), [["Uma", "SELECT 1\n## não é título"], ["Duas", "SELECT 2"]]);

  const jf = path.join(root, "carreira/Trabalho.md"), orig = readFileSync(jf, "utf8");
  writeFileSync(jf, orig.replace("2026-10-26", "2026-02-31"));
  assert.equal(job().start, null);
  writeFileSync(jf, orig);

  const sat = { ...job(), start: "2026-10-24" };
  assert.equal(workWeek("2026-10-12", sat)[0].date, "2026-10-26");
});
