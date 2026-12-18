// npm test — rotina montada com regras fixas: formato que o Hoje lê, sem sobreposição, âncoras do Manual.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

process.env.JARVIS_VAULT = mkdtempSync(path.join(tmpdir(), "vault-"));
const { buildRoutine, meals } = await import("./rotina.ts");
const { parsePlan, dayPlan, HABITS } = await import("./saude.ts");
import type { DayInput } from "./rotina.ts";
import type { Task } from "./life.ts";

const MANUAL = `## Semana
| Dia | O quê |
|---|---|
| Seg | Jiu + Aula |
| Ter | Torso A + Aula |
| Qua | Limbs A + Aula manhã + MDS à noite ou Jiu |
| Qui | Natação 30–45 min + Aula |
| Sex | Torso B + Jiu + Aula |
| Sáb | Limbs B |
| Dom | Natação 30–45 min + planejamento da semana |

| Treino | Exercícios |
|---|---|
| Torso A | supino (2), remada (2) |
| Torso B | desenvolvimento (2) |
| Limbs A | agachamento (2), flexora (1) |
| Limbs B | terra (2) |

| Dia | Protocolo |
|---|---|
| Seg | Gelo de manhã · sauna 10–15 min (pós-Jiu) |
| Ter | Sauna 8–12 min (pós-academia) |
| Qua | Sauna 10–15 min, sem gelo |
| Qui | Gelo de manhã · natação |
| Sex | Sauna 8–12 min (pós-Jiu, ~20h) |
| Sáb | Sauna 10–15 min (pós-academia), sem gelo |
| Dom | Gelo de manhã · natação |

**4 refeições-âncora**
- Café da manhã / pós-academia: 6 ovos + 500 ml de leite + 2 fatias de queijo + carbo.
- Almoço: 300 g de acém + carbo.
- Lanche / pré-Jiu: igual ao café da manhã.
- Jantar / pós-Jiu: 300 g de acém + carbo.
- **Carbo por dia:** seg ~90 g · ter/qua/sáb ~210 g · qui/dom ~190 g · sex ~340 g.
`;
const plan = parsePlan(MANUAL);
const task = (name: string, due: string, course: string | null = null): Task =>
  ({ file: `tarefas/${name}.md`, name, due, done: false, course, area: null, opens: null, closes: null, cutoff: null, grade: null, time: null, categoria: null });
const input = (date: string, over: Partial<DayInput> = {}): DayInput => ({
  date, plan: dayPlan(date, plan), meals: meals(MANUAL),
  supplements: { manha: "creatina, D3 + K2", pre: "sal, taurina", noite: "magnésio, GABA" },
  classes: [], work: null, tasks: [], mds: "MDS", ...over,
});

// Mesmo parse do routine() (lib/life.ts) + checagens de formato.
function blocks(md: string) {
  const out = md.split("\n").flatMap((l) => {
    const m = /^- \[ \] (\d{2}:\d{2})–(\d{2}:\d{2}) (.*?)(?: #([\w-]+))?$/.exec(l);
    return m ? [{ s: m[1], e: m[2], text: m[3], tag: m[4] ?? null }] : [];
  });
  assert.equal(out.length, md.split("\n").filter((l) => l.startsWith("- [ ]")).length, "linha fora do formato");
  for (const [i, b] of out.entries()) {
    assert.ok(b.s < b.e, `bloco vazio: ${b.s} ${b.text}`);
    if (i) assert.ok(out[i - 1].e <= b.s, `sobrepõe: ${out[i - 1].text} × ${b.text}`);
    assert.ok(!b.tag || ["urgente", "prioridade", "importante", "se-possivel", "refeicao"].includes(b.tag));
  }
  return out;
}
const find = (bs: ReturnType<typeof blocks>, re: RegExp) => bs.find((b) => re.test(b.text));

test("segunda com aula e Jiu: noite com recovery antes do jantar", () => {
  const md = buildRoutine(input("2026-10-19", { classes: [{ name: "AED", time: "08:00–10:50", room: "Aca-5100" }] }));
  assert.match(md, /^---\ntipo: rotina\ndata: 2026-10-19\nfonte: jarvis\n---\n# Segunda, 19 de outubro\n/);
  const bs = blocks(md);
  assert.equal(find(bs, /^AED · Aca-5100$/)?.s, "08:00");
  assert.equal(find(bs, /^Jiu-jitsu$/)?.s, "19:00");
  assert.match(find(bs, /^Lanche pré-Jiu/)!.text, /6 ovos.*; sal, taurina/);
  assert.ok(find(bs, /^Recovery: sauna/)!.s < find(bs, /^Jantar pós-Jiu/)!.s);
  assert.match(find(bs, /^Almoço/)!.text, /~90 g/);
  assert.ok(find(bs, /^Gelo/)!.e <= "12:00");
  assert.equal(bs.at(-1)!.text, "Dormir");
});

test("terça: treino depois da aula, lanche 16h, jantar 19h", () => {
  const bs = blocks(buildRoutine(input("2026-10-20", { classes: [{ name: "Redes", time: "08:00–10:50", room: "" }] })));
  assert.equal(find(bs, /^Rotina Física Manhã:/), undefined);
  assert.equal(find(bs, /^Acordar:/)?.s, "06:30");
  assert.deepEqual([find(bs, /^Café da manhã:/)?.s, find(bs, /^Café da manhã:/)?.e], ["07:00", "07:30"]);
  assert.equal(find(bs, /^Torso A: supino, remada$/)?.s, "10:50");
  assert.equal(find(bs, /^Lanche:/)?.s, "16:00");
  assert.equal(find(bs, /^Jantar:/)?.s, "19:00");
  assert.equal(find(bs, /Jiu/), undefined);
});

test("sábado: agrupa acordar e musculação antes do café pós-treino", () => {
  const bs = blocks(buildRoutine(input("2026-10-24")));
  const manha = find(bs, /^Rotina Física Manhã:/)!;
  assert.ok(manha);
  assert.deepEqual([manha.s, manha.e, manha.tag], ["06:30", "08:00", "prioridade"]);
  assert.match(manha.text, /acordar.*creatina.*Limbs B: terra/i);
  assert.match(manha.text, HABITS.find((h) => h.key === "treino")!.re!);
  assert.doesNotMatch(manha.text, /Lanche|Jantar/i);
  assert.deepEqual([find(bs, /^Café da manhã:/)?.s, find(bs, /^Café da manhã:/)?.e], ["08:00", "08:30"]);
  assert.equal(find(bs, /^(Acordar|Limbs B)/), undefined);
});

test("terça com aula às 08:30: café cabe no limite exato", () => {
  const bs = blocks(buildRoutine(input("2026-10-20", { classes: [{ name: "Redes", time: "08:30–10:50", room: "" }] })));
  const manha = find(bs, /^Rotina Física Manhã:.*Torso A:/)!;
  assert.ok(manha);
  assert.deepEqual([manha.s, manha.e], ["06:30", "08:00"]);
  assert.deepEqual([find(bs, /^Café da manhã:/)?.s, find(bs, /^Café da manhã:/)?.e], ["08:00", "08:30"]);
  assert.equal(find(bs, /^(Acordar|Torso A)/), undefined);
});

test("terça com aula às 08:25: cinco minutos a menos impedem o agrupamento", () => {
  const bs = blocks(buildRoutine(input("2026-10-20", { classes: [{ name: "Redes", time: "08:25–10:50", room: "" }] })));
  assert.equal(find(bs, /^Rotina Física Manhã:/), undefined);
  assert.deepEqual([find(bs, /^Acordar:/)?.s, find(bs, /^Acordar:/)?.e], ["06:30", "07:00"]);
  assert.deepEqual([find(bs, /^Café da manhã:/)?.s, find(bs, /^Café da manhã:/)?.e], ["07:00", "07:30"]);
  assert.equal(find(bs, /^Torso A:/)?.s, "10:50");
});

test("a primeira aula limita a manhã mesmo com classes fora de ordem", () => {
  const bs = blocks(buildRoutine(input("2026-10-20", { classes: [
    { name: "Redes", time: "08:30–10:50", room: "" },
    { name: "Outra aula", time: "07:30–08:25", room: "" },
  ] })));
  assert.equal(find(bs, /^Rotina Física Manhã:/), undefined);
  assert.equal(find(bs, /^Acordar:/)?.s, "06:30");
});

for (const [presencial, from, agrupa, almoco] of [
  [true, "09:00", false, "07:45"],
  [false, "12:00", true, "11:30"],
  [false, "08:45", false, "08:15"],
  [false, "09:00", true, "08:30"],
  [true, "09:10", false, "07:55"],
  [true, "09:45", true, "08:30"],
] as const) test(`estágio ${presencial ? "presencial" : "remoto"} às ${from}: ${agrupa ? "agrupa" : "separa"} respeitando almoço e ida`, () => {
  const bs = blocks(buildRoutine(input("2026-10-20", { work: { from, to: "18:00", presencial, local: "Escritório" } })));
  assert.equal(!!find(bs, /^Rotina Física Manhã:/), agrupa);
  assert.equal(!!find(bs, /^Acordar:/), !agrupa);
  assert.deepEqual([find(bs, /^Café da manhã:/)?.s, find(bs, /^Café da manhã:/)?.e], agrupa ? ["08:00", "08:30"] : ["07:00", "07:30"]);
  assert.equal(find(bs, /^Almoço:/)?.s, almoco);
});

test("sexta com Torso B e Jiu mantém acordar e musculação separados", () => {
  const bs = blocks(buildRoutine(input("2026-10-23")));
  assert.equal(find(bs, /^Rotina Física Manhã:/), undefined);
  assert.equal(find(bs, /^Acordar:/)?.s, "06:30");
  assert.equal(find(bs, /^Torso B:/)?.s, "07:30");
  assert.ok(find(bs, /^Jiu-jitsu$/));
});

test("manhã sem suplementos mantém água e sol no bloco e no hábito", () => {
  const bs = blocks(buildRoutine(input("2026-10-24", { supplements: { manha: "", pre: "", noite: "" } })));
  const manha = find(bs, /^Rotina Física Manhã:/)!;
  assert.ok(manha);
  assert.match(manha.text, /acordar \(água e sol\)/i);
  assert.match(manha.text, HABITS.find((h) => h.key === "sol")!.re!);
});

test("quarta: MDS só vence o Jiu com entrega hoje ou amanhã", () => {
  const classes = [{ name: "MDS", time: "19:10–22:00", room: "Aca-1" }];
  const jiu = blocks(buildRoutine(input("2026-10-21", { classes, tasks: [task("MDS — A2", "2026-10-30", "MDS")] })));
  assert.ok(find(jiu, /^Jiu-jitsu$/));
  assert.equal(find(jiu, /^MDS/), undefined);
  assert.match(find(jiu, /^Almoço/)!.text, /~340 g/);
  const aula = blocks(buildRoutine(input("2026-10-21", { classes, tasks: [task("MDS — A2", "2026-10-22", "MDS")] })));
  assert.equal(find(aula, /^MDS · Aca-1$/)?.s, "19:10");
  assert.equal(find(aula, /Jiu/), undefined);
  assert.equal(find(aula, /^Jantar:/)?.s, "22:00");
  assert.equal(find(aula, /MDS — A2/)?.tag, "prioridade");
});

test("dia de estágio presencial: almoço e ida antes, nada flexível entre 12h e 18h", () => {
  const work = { from: "12:00", to: "18:00", presencial: true, local: "Escritório" };
  const bs = blocks(buildRoutine(input("2026-10-26", { work, classes: [{ name: "AED", time: "08:00–10:50", room: "" }],
    tasks: [task("Atrasada", "2026-10-20"), task("Hoje", "2026-10-26")] })));
  assert.deepEqual([find(bs, /^Almoço/)?.s, find(bs, /^Ida pro Escritório$/)?.s, find(bs, /^Estágio · presencial \(Escritório\)$/)?.s], ["10:50", "11:15", "12:00"]);
  assert.equal(find(bs, /^Lanche pré-Jiu/)?.s, "18:00");
  for (const b of bs) if (b.s >= "12:00" && b.s < "18:00") assert.match(b.text, /^Estágio/);
  assert.equal(find(bs, /Atrasada \(atrasada desde 20\/10\)/)?.tag, "urgente");
  assert.equal(find(bs, /Hoje \(prazo hoje\)/)?.tag, "urgente");
});

test("sábado e domingo: treino, planejamento, sem aula nem Jiu", () => {
  const sab = blocks(buildRoutine(input("2026-10-24")));
  assert.equal(find(sab, /^Rotina Física Manhã:.*Limbs B/)?.s, "06:30");
  assert.ok(find(sab, /^Rotina Noturna:.*recovery: sauna/i));
  const dom = blocks(buildRoutine(input("2026-10-25")));
  assert.equal(find(dom, /^Rotina Física Manhã:/), undefined);
  assert.deepEqual([find(dom, /^Natação/)?.s, find(dom, /^Natação/)?.e], ["07:30", "08:15"]);
  assert.ok(find(dom, /^Planejamento da semana$/));
  assert.equal(find(dom, /^Recovery/), undefined);
});

test("sem Jiu: jantar fica solto e o resto da noite vira uma Rotina Noturna só", () => {
  const bs = blocks(buildRoutine(input("2026-10-20", { classes: [{ name: "Redes", time: "08:00–10:50", room: "" }] })));
  const noite = find(bs, /^Rotina Noturna:/)!;
  assert.ok(noite && bs.indexOf(noite) === bs.length - 1, "a Rotina Noturna é o último bloco");
  assert.match(noite.text, /alongamento.*leitura.*suplementos.*medita.*dormir/i);
  assert.equal(noite.s, find(bs, /^Jantar:/)!.e);
  assert.equal(find(bs, /^(Alongamento|Leitura|Dormir|Suplementos)/), undefined);
});

test("dia de Jiu mantém os blocos da noite separados", () => {
  const bs = blocks(buildRoutine(input("2026-10-19", { classes: [{ name: "AED", time: "08:00–10:50", room: "" }] })));
  assert.equal(find(bs, /^Rotina Noturna/), undefined);
  assert.ok(find(bs, /^Alongamento$/) && find(bs, /^Leitura$/) && find(bs, /^Dormir$/));
});
