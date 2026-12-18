// npm test — páginas do Espaço Aluno no formato que o site devolve (recortes reais, sem dado pessoal).
import { test } from "node:test";
import assert from "node:assert/strict";
process.env.JARVIS_DB = ":memory:";
const { horario, parseBoletos, parseDisciplina, parseFaltas, parseGrade } = await import("./espaco-aluno.ts");

const url = (me: string) => `/Academico/Disciplinas/Disciplina?me=${me}&ma=x&prd=y`;
const grade = JSON.stringify({ DiasAula: [
  { DeDia: "Qua", HorariosAula: [
    { DeHorario: "10:00 às 10:50", NmDisciplina: "Álgebra Linear e Geometria Analítica", UrlDisciplina: "/D?me=AAA&ma=x", nuLimiteFaltas: "15", EspacoFisico: [{ nmEspacoFisico: "Aca - 2332", icProxima: false }] },
    { DeHorario: "08:00 às 09:40", NmDisciplina: "Álgebra Linear e Geometria Analítica", UrlDisciplina: "/D?me=AAA&ma=x", nuLimiteFaltas: "15", EspacoFisico: [{ nmEspacoFisico: "Aca - 2332" }] },
  ] },
  { DeDia: "Sex", HorariosAula: [{ DeHorario: "08:00 às 09:40", NmDisciplina: "Redes de Computadores", UrlDisciplina: url("BBB"), nuLimiteFaltas: "15",
    EspacoFisico: [{ nmEspacoFisico: "Aca - 2305", nmBloco: "Bloco 02", nmAndar: "1º SubSolo", icProxima: true },
      { nmEspacoFisico: "Aca - 1002 - Laboratório Informática", nmBloco: "Bloco 01", nmAndar: "Térreo", icProxima: false }] }] },
] });

test("grade: blocos do mesmo dia viram um horário, salas sem repetir", () => {
  const g = parseGrade(grade);
  assert.equal(g.length, 2);
  assert.equal(horario(g[0]), "Qua 08:00–10:50");
  assert.deepEqual(g[0].rooms.map((r) => r.name), ["Aca - 2332"]);
  assert.equal(g[0].rooms.some((r) => r.next), false); // aula da semana já passou: sem bolinha
  assert.equal(g[1].me, "BBB");
  // A bolinha do Espaço Aluno: a próxima aula de Redes é na 2305, não no laboratório.
  assert.deepEqual(g[1].rooms, [
    { name: "Aca - 2305", place: "Bloco 02 · 1º SubSolo", next: true },
    { name: "Aca - 1002 - Laboratório Informática", place: "Bloco 01 · Térreo", next: false },
  ]);
});

test("faltas e menções da tabela do painel", () => {
  const html = `<tbody><tr class="js-disciplina-row" data-url-disciplina="/Academico/Disciplinas/Disciplina?me=FwZ&amp;ma=gK">
    <td><snap>Ai Es Da</snap></td><td class="text-center"><snap>6</snap></td>
    <td class="text-center">MS
      MI</td><td class="text-center">--</td></tr>
    <tr data-url-disciplina="/Academico/Disciplinas/Disciplina?me=Te3&amp;ma=gK"><td>Tem Soc</td><td>0</td><td>--</td><td>SS</td></tr></tbody>`;
  const f = parseFaltas(html);
  assert.deepEqual(f[0], { me: "FwZ", url: "/Academico/Disciplinas/Disciplina?me=FwZ&ma=gK", faltas: 6, mencoes: ["MS", "MI"], final: null });
  assert.equal(f[1].final, "SS");
});

test("página da matéria: nome, professor e limite", () => {
  const html = `<span class="glyphicon glyphicon-blackboard"></span>&nbsp;<b>Algoritmos e Estrutura de Dados</b> <br>
    <small><i class="fa fa-user"></i>&nbsp;&nbsp;Prof.&nbsp;Marshal Mori Cavalheiro</small> ... O limite de faltas é de 25%<br>(15 faltas)`;
  assert.deepEqual(parseDisciplina(html), { name: "Algoritmos e Estrutura de Dados", teacher: "Marshal Mori Cavalheiro", limit: 15 });
});

test("boleto pendente (o site repete a tabela pra celular: conta uma vez)", () => {
  const one = `<span class="badge badge-danger"> Pendente </span> <td><strong>Vencimento:</strong>&nbsp;<label class="x">07/10/2026</label>
    <strong>Mês:</strong>&nbsp;<span>Outubro</span>&nbsp;|&nbsp;<strong>Valor:</strong>&nbsp;<label class="x">R$ 924,45</label>
    <a data-clipboard-text="0339 9812"> Copiar</a>`;
  const b = parseBoletos(one + one, "RA1");
  assert.deepEqual(b, [{ id: "boleto:RA1:2026-10-07", due: "2026-10-07", month: "Outubro", value: "R$ 924,45", barcode: "0339 9812" }]);
  assert.deepEqual(parseBoletos(one.replace("Pendente", "Pago"), "RA1"), []);
});

test("só dá boleto como pago se a página do financeiro foi reconhecida", async () => {
  const { looksLikeBoletos } = await import("./espaco-aluno.ts");
  assert.equal(looksLikeBoletos(`<table class="table financeiro-grid">...</table>`), true);
  assert.equal(looksLikeBoletos(`<p>Você não possui mensalidades em aberto.</p>`), true);
  assert.equal(looksLikeBoletos(`<div class="layout-novo-2027">...</div>`), false); // HTML mudou: não concluir nada
});
