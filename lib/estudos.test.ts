// npm test — vault temporário com os dois checklists.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const root = mkdtempSync(path.join(tmpdir(), "vault-"));
process.env.JARVIS_VAULT = root;
mkdirSync(path.join(root, "carreira"));
writeFileSync(path.join(root, "carreira/SQL.md"), "---\ntipo: referencia\n---\n# SQL\n\nTexto.\n\n- [x] SELECT\n- [ ] JOINs\n- [ ] CTEs\n");
writeFileSync(path.join(root, "carreira/Certificações e cursos.md"), "# Cursos\n\n## Cloud\n- [ ] AZ-900\n- [ ] ~~AZ-800~~ (nunca)\n- [x] AWS AI Practitioner\n\n## Dados\n- [ ] IBM DE\n");

const { topics, progress, nextSql, parseTopics } = await import("./estudos.ts");
const { toggleCheck } = await import("./vault.ts");

test("checklist sem seção usa o título; riscado fica fora; progresso conta feitos", () => {
  const g = topics();
  assert.deepEqual(g.map((x) => [x.source, x.section, x.items.length]), [["SQL", "SQL", 3], ["Cursos e certificações", "Cloud", 2], ["Cursos e certificações", "Dados", 1]]);
  assert.deepEqual(progress(g[1].items), { done: 1, total: 2 });
  assert.equal(nextSql()?.text, "JOINs");
});

test("marcar grava na nota e o próximo tópico avança", () => {
  const j = nextSql()!;
  toggleCheck(j.file, j.line, j.text);
  assert.equal(nextSql()?.text, "CTEs");
  assert.match(readFileSync(path.join(root, "carreira/SQL.md"), "utf8"), /- \[x\] JOINs/);
  assert.deepEqual(parseTopics("x", "T", ""), []);
});

test("sessões: grava no mês, soma a semana (seg–dom), meta troca no estágio e sequência", async () => {
  const { addSession, studyWeek, goalHours, sessionsBetween } = await import("./estudos.ts");
  addSession("2026-10-12", 90, "SQL · JOINs"); // segunda
  addSession("2026-10-13", 60, "AZ-900");
  addSession("2026-10-18", 30, "Livro"); // domingo da mesma semana
  addSession("2026-10-19", 45, "outra semana");
  assert.throws(() => addSession("2026-10-13", 2, "curto"));
  assert.match(readFileSync(path.join(root, "estudos/2026-10.md"), "utf8"), /- 2026-10-12 · 90 min · SQL - JOINs/);
  const w = studyWeek("2026-10-14");
  assert.deepEqual([w.monday, w.minutes, w.days, w.streak], ["2026-10-12", 180, 3, 2]);
  assert.equal(w.goal, 15 * 60);
  assert.equal(goalHours("2026-10-26"), 7);
  assert.equal(sessionsBetween("2026-10-12", "2026-10-13").length, 2);
});

test("livros: mover entre seções e atualizar página conferindo o texto", async () => {
  const { books, moveBook, setBookPage } = await import("./estudos.ts");
  mkdirSync(path.join(root, "estudos"), { recursive: true });
  writeFileSync(path.join(root, "estudos/Livros.md"), "# Livros\n\n## Lendo\n\n## Próxima leitura\n- Hábitos Atômicos\n- 1984\n\n## Quero ler\n- SICP\n\n## Li\n");
  let b = books();
  moveBook(b["Próxima leitura"][1].line, "1984", "Lendo");
  b = books();
  assert.deepEqual(b["Lendo"].map((x) => x.title), ["1984"]);
  assert.deepEqual(b["Próxima leitura"].map((x) => x.title), ["Hábitos Atômicos"]);
  setBookPage(b["Lendo"][0].line, "1984", 120);
  setBookPage(books()["Lendo"][0].line, "1984 (pág. 120)", 150);
  assert.deepEqual([books()["Lendo"][0].title, books()["Lendo"][0].page], ["1984", 150]);
  assert.throws(() => moveBook(0, "não existe", "Li"), /a nota mudou/);
});

test("livros: pra frente da fila e total de páginas vindo da nota do livro", async () => {
  const { books, moveBook, setBookPage } = await import("./estudos.ts");
  writeFileSync(path.join(root, "estudos/Livros.md"), "# Livros\n\n## Lendo\n\n## Próxima leitura\n- A\n- B\n- C\n\n## Li\n");
  const c = books()["Próxima leitura"][2];
  moveBook(c.line, c.text, "Próxima leitura", true);
  assert.deepEqual(books()["Próxima leitura"].map((b) => b.title), ["C", "A", "B"]);
  const a = books()["Próxima leitura"][1];
  moveBook(a.line, a.text, "Lendo");
  const l = books()["Lendo"][0];
  setBookPage(l.line, l.text, 40, 300);
  assert.deepEqual([books()["Lendo"][0].page, books()["Lendo"][0].total], [40, 300]);
  const l2 = books()["Lendo"][0];
  setBookPage(l2.line, l2.text, 50, 999); // já tem total: não troca
  assert.equal(books()["Lendo"][0].total, 300);
});

test("notas por assunto: nome seguro, anotar só nas seções certas, busca sem acento", async () => {
  const { addNote, appendNote, studyNotes, noteFile, NOTAS } = await import("./estudos.ts");
  assert.equal(noteFile(NOTAS, "  ../SQL: JOINs? "), "estudos/notas/SQL JOINs.md");
  assert.throws(() => noteFile(NOTAS, " /:? "));
  const f = addNote("Cibersegurança");
  addNote("Cibersegurança"); // não sobrescreve
  appendNote(f, "Notas", "Zero trust\nnunca confiar");
  assert.match(readFileSync(path.join(root, f), "utf8"), /## Notas\n- Zero trust nunca confiar\n$/);
  assert.throws(() => appendNote("carreira/SQL.md", "Notas", "x"));
  assert.throws(() => appendNote(f, "Outra", "x"));
  assert.throws(() => appendNote("estudos/notas/nada.md", "Notas", "x"));
  assert.deepEqual(studyNotes("ZERO").map((n) => n.name), ["Cibersegurança"]);
  assert.deepEqual(studyNotes("ciberseguranca").map((n) => n.preview), ["Zero trust nunca confiar"]);
  assert.deepEqual(studyNotes("xyz"), []);
});

test("dados do livro: nota própria, capa só da Open Library, achado da busca", async () => {
  const { saveBookInfo, bookInfo, bookInfos, parseOpenLibrary, appendNote } = await import("./estudos.ts");
  assert.equal(bookInfo("Maestria"), null);
  const f = saveBookInfo("Maestria", { autor: "Robert Greene", paginas: 320, capa: "https://covers.openlibrary.org/b/id/1-M.jpg" });
  assert.deepEqual(bookInfo("Maestria"), { autor: "Robert Greene", paginas: 320, capa: "https://covers.openlibrary.org/b/id/1-M.jpg" });
  saveBookInfo("Maestria", { capa: "https://evil.example/x.jpg" }); // capa de fora é descartada
  assert.equal(bookInfo("Maestria")?.capa, "");
  assert.throws(() => saveBookInfo("Maestria", { paginas: 0 }));
  appendNote(f, "Citações", "Aprendizado vem da prática");
  assert.match(readFileSync(path.join(root, f), "utf8"), /## Citações\n- Aprendizado vem da prática\n/);
  assert.equal(bookInfos().get("Maestria")?.paginas, null); // última gravação sem páginas apagou
  const docs = [{ title: "La maestría del amor", author_name: ["Outro"] }, { title: "Maestría" }, { title: "MAESTRIA", author_name: ["A", "B"], number_of_pages_median: 200, cover_i: 7 }];
  assert.deepEqual(parseOpenLibrary({ docs }, "Maestria"), { autor: "A", paginas: 200, capa: "https://covers.openlibrary.org/b/id/7-M.jpg" });
  assert.equal(parseOpenLibrary({ docs: docs.slice(0, 2) }, "Maestria"), null); // parecido ou sem dado: não vale
  assert.equal(parseOpenLibrary(null, "x"), null);
});

test("desfazer sessão: tira só a linha certa e devolve o hábito se o dia ficou sem 20 min", async () => {
  const { addSession, removeSession, sessionsBetween } = await import("./estudos.ts");
  mkdirSync(path.join(root, "saude"), { recursive: true });
  writeFileSync(path.join(root, "saude/2026-11-03.md"), "---\ntipo: saude\ndata: 2026-11-03\nestudos: true\n---\n# 2026-11-03\n");
  addSession("2026-11-03", 45, "SQL");
  addSession("2026-11-03", 30, "Redes");
  addSession("2026-11-04", 45, "SQL");
  removeSession("2026-11-03", 45, "SQL");
  assert.deepEqual(sessionsBetween("2026-11-03", "2026-11-04").map((x) => `${x.date} ${x.min} ${x.topic}`).sort(), ["2026-11-03 30 Redes", "2026-11-04 45 SQL"]);
  assert.match(readFileSync(path.join(root, "saude/2026-11-03.md"), "utf8"), /estudos: true/); // ainda tem 30 min
  removeSession("2026-11-03", 30, "Redes");
  assert.match(readFileSync(path.join(root, "saude/2026-11-03.md"), "utf8"), /estudos: false/);
  assert.equal(sessionsBetween("2026-11-04", "2026-11-04").length, 1);
  assert.throws(() => removeSession("2026-11-03", 30, "Redes")); // já saiu: a nota mudou
});
