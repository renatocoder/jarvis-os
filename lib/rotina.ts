import { ensureNote, read } from "./vault.ts";
import { abertas, addDays, classesOn, courses, ehProva, nowHM, routineFile, tasks, today, when, type Task } from "./life.ts";
import { dayPlan, MANUAL, parsePlan } from "./saude.ts";
import { workOn } from "./trabalho.ts";

// Rotina do dia gerada pelo próprio Jarvis, sem IA (substitui a tarefa agendada do Claude, que só rodava com o app aberto).
// Regras do Manual (vida/Treino, dieta e rotina.md): âncoras fixas (acordar, refeições, aula, estágio, Jiu, noite)
// e depois os blocos flexíveis (treino, tarefas, estudo, sol) nos buracos, sem sobreposição.

const min = (hm: string) => { const [h, m] = hm.split(":").map(Number); return h * 60 + m; };
const hm = (n: number) => `${String(Math.floor(n / 60)).padStart(2, "0")}:${String(n % 60).padStart(2, "0")}`;
const br = (d: string) => `${d.slice(8)}/${d.slice(5, 7)}`;
// "D3 4.000 UI + K2 200 mcg (MK-7)" → "D3 + K2": o bloco mostra o que tomar, a dose fica no Manual.
const names = (items: string) => items.split(/,\s*/).map((x) => x.replace(/\s*\(.*?\)/g, "").replace(/\s+[~\d][\d.,–-]*\s*(g|mg|mcg|UI|FU)\b/g, "").trim()).filter(Boolean).join(", ");
const WAKE_DURATION = 30;
const LIFTS_DURATION = 60;
const BREAKFAST_DURATION = 30;
const LUNCH_DURATION = 30;
const COMMUTE_DURATION = 45;

type Tag = "urgente" | "prioridade" | "importante" | "se-possivel" | "refeicao" | null;
type Slot = { s: number; e: number; text: string; tag: Tag };
type Flex = { text: string; tag: Tag; dur: number; from: number; to: number; short?: number };

export type DayInput = {
  date: string;
  plan: ReturnType<typeof dayPlan>;
  meals: { cafe: string; almoco: string; lanche: string; jantar: string };
  supplements: { manha: string; pre: string; noite: string };
  classes: { name: string; time: string; room: string }[];
  work: ReturnType<typeof workOn>;
  tasks: Task[]; // abertas
  mds: string | null; // matéria da quarta à noite (bate com o Jiu)
};

// Refeições-âncora do Manual: "- Café da manhã / pós-academia: 6 ovos + ..." (lanche "igual ao café da manhã").
export function meals(md: string) {
  const get = (k: string, fallback: string) => new RegExp(`^- ${k}[^:\\n]*:\\s*(.+?)\\.?$`, "m").exec(md)?.[1] ?? fallback;
  const cafe = get("Café da manhã", "café da manhã");
  const lanche = get("Lanche", cafe);
  return { cafe, almoco: get("Almoço", "almoço"), lanche: /^igual/i.test(lanche) ? cafe : lanche, jantar: get("Jantar", "jantar") };
}

export function buildRoutine(d: DayInput): string {
  const dow = new Date(`${d.date}T12:00:00`).getDay();
  const weekday = dow > 0 && dow < 6;
  const fixed: Slot[] = [];
  const put = (s: number, e: number, text: string, tag: Tag) => fixed.push({ s, e, text, tag });

  // Quarta: MDS (19h10) bate com o Jiu. Prova/entrega de MDS hoje ou amanhã → aula; senão Jiu (Manual, 28/09).
  const mdsClass = d.classes.find((c) => c.name === d.mds);
  const mdsDue = !!d.mds && d.tasks.some((t) => t.course === d.mds && t.due && t.due >= d.date && t.due <= addDays(d.date, 1));
  const classes = d.classes.filter((c) => c !== mdsClass || mdsDue);
  const jiu = d.plan.jiu && !(mdsClass && mdsDue);
  const nightStart = mdsClass && mdsDue ? min(mdsClass.time.split(/\s*[–-]\s*/)[1])
    : jiu ? min("20:40") : min(dow === 2 ? "19:00" : "19:30");

  for (const c of classes) {
    const [a, b] = c.time.split(/\s*[–-]\s*/);
    if (/^\d{1,2}:\d{2}$/.test(a) && /^\d{1,2}:\d{2}$/.test(b ?? "")) put(min(a), min(b), `${c.name}${c.room ? ` · ${c.room}` : ""}`, "importante");
  }
  const wakeStart = min("06:30"), wakeEnd = wakeStart + WAKE_DURATION;
  const morningEnd = wakeEnd + LIFTS_DURATION;
  const classMorningEnd = Math.max(0, ...fixed.filter((x) => x.s < min("12:00")).map((x) => x.e));
  const lunchEnd = d.work ? min(d.work.from) - (d.work.presencial ? COMMUTE_DURATION : 0) : min("12:00");
  // O café pós-academia também precisa caber antes da aula, do almoço e da ida ao estágio.
  const firstAnchor = Math.min(nightStart, ...fixed.map((x) => x.s), ...(d.work
    ? [lunchEnd, Math.max(wakeEnd + BREAKFAST_DURATION, classMorningEnd, lunchEnd - LUNCH_DURATION)] : []));
  const lifts = d.plan.lifts ? `${d.plan.lifts.name}: ${d.plan.lifts.exercises.map((e) => e.name.toLowerCase()).join(", ")}` : null;
  const groupMorning = !!lifts && !jiu && morningEnd + BREAKFAST_DURATION <= firstAnchor;
  const breakfastStart = groupMorning ? morningEnd : wakeEnd;
  const wake = d.supplements.manha || "água e sol";
  put(wakeStart, breakfastStart, groupMorning ? `Rotina Física Manhã: acordar (${wake}), ${lifts}` : `Acordar: ${wake}`, groupMorning ? "prioridade" : "importante");
  put(breakfastStart, breakfastStart + BREAKFAST_DURATION, `Café da manhã: ${d.meals.cafe}`, "refeicao");
  const busyMorning = Math.max(breakfastStart + BREAKFAST_DURATION, classMorningEnd);

  // Almoço antes do estágio (com ida, se presencial); sem estágio, 12h.
  const carbs = d.plan.carbs ? ` (dia de ~${jiu && dow === 3 ? 340 : d.plan.carbs} g)` : "";
  if (d.work) {
    const from = min(d.work.from), to = min(d.work.to);
    put(Math.max(busyMorning, lunchEnd - LUNCH_DURATION), lunchEnd, `Almoço: ${d.meals.almoco}${carbs}`, "refeicao");
    if (d.work.presencial) put(from - COMMUTE_DURATION, from, `Ida pro ${d.work.local || "estágio"}`, null);
    put(from, to, `Estágio · ${d.work.presencial ? `presencial (${d.work.local})` : "remoto"}`, "importante");
  } else put(min("12:00"), min("12:45"), `Almoço: ${d.meals.almoco}${carbs}`, "refeicao");

  // Lanche 2–3 h antes do tatame: 17h nos dias úteis, 16h na terça e no fim de semana.
  // ponytail: dia de estágio o lanche vai pras 18h (o estágio vai até 18h); ajuste conforme rotina.
  const lanche = d.work ? min(d.work.to) : weekday && dow !== 2 ? min("17:00") : min("16:00");
  const pre = jiu && d.supplements.pre ? `; ${d.supplements.pre}` : "";
  put(lanche, lanche + 30, `${jiu ? "Lanche pré-Jiu" : "Lanche"}: ${d.meals.lanche}${pre}`, "refeicao");

  // Noite (Manual): com Jiu: recovery → refeição → alongamento → leitura → suplementos + meditação → dormir.
  // Sem Jiu: refeição → alongamento → leitura → recovery → suplementos + meditação → dormir.
  const sauna = d.plan.recovery?.split(/\s+·\s+/).find((p) => /sauna/i.test(p)) ?? null;
  const night: [string, number, Tag][] = [];
  const supl: [string, number, Tag] = [`Suplementos${d.supplements.noite ? ` (${d.supplements.noite})` : ""} + meditação`, 15, "importante"];
  // Sem Jiu o Manual agrupa: o jantar fica solto (filtro de refeições) e o resto da noite vira 1 bloco.
  const noturna = (items: [string, number, Tag][]): [string, number, Tag] =>
    [`Rotina Noturna: ${items.map(([x]) => x.charAt(0).toLowerCase() + x.slice(1)).join(", ")}`, items.reduce((n, [, d]) => n + d, 0), "importante"];
  let t = nightStart;
  if (mdsClass && mdsDue) {
    night.push([`Jantar: ${d.meals.jantar}`, 30, "refeicao"], noturna([supl, ["Dormir", 15, "importante"]]));
  } else if (jiu) {
    put(min("19:00"), min("20:30"), "Jiu-jitsu", "importante");
    if (sauna) night.push([`Recovery: ${sauna}`, 30, "se-possivel"]);
    night.push([`Jantar pós-Jiu: ${d.meals.jantar}`, 30, "refeicao"], ["Alongamento", 20, "se-possivel"], ["Leitura", 30, "se-possivel"], supl, ["Dormir", 15, "importante"]);
  } else {
    const resto: [string, number, Tag][] = [["Alongamento", 20, "se-possivel"], ["Leitura", 30, "se-possivel"]];
    if (sauna) resto.push([`Recovery: ${sauna}`, 30, "se-possivel"]);
    night.push([`Jantar: ${d.meals.jantar}`, 30, "refeicao"], noturna([...resto, supl, ["Dormir", 15, "importante"]]));
  }
  for (const [text, dur, tag] of night) { put(t, t + dur, text, tag); t += dur; }

  // Flexíveis, em ordem de prioridade: o primeiro buraco que couber dentro da janela.
  const flex: Flex[] = [];
  const day = (to = nightStart) => ({ from: min("07:30"), to });
  const open = d.tasks.filter((x) => !x.done && !ehProva(x) && x.due);
  for (const x of open.filter((x) => x.due! <= d.date).slice(0, 4))
    flex.push({ text: `${x.name} (${x.due === d.date ? "prazo hoje" : `atrasada desde ${br(x.due!)}`})`, tag: "urgente", dur: 60, short: 30, ...day() });
  for (const x of open.filter((x) => x.due === addDays(d.date, 1)))
    flex.push({ text: `${x.name} (entrega amanhã)`, tag: "prioridade", dur: 60, short: 30, ...day() });
  if (lifts && !groupMorning) flex.push({ text: lifts, tag: "prioridade", dur: LIFTS_DURATION, ...day() });
  if (/nata[çc][ãa]o/i.test(d.plan.text)) flex.push({ text: "Natação 30–45 min", tag: "prioridade", dur: 45, ...day() });
  if (/gelo de manh/i.test(d.plan.recovery ?? "")) flex.push({ text: "Gelo 2–4 min", tag: "se-possivel", dur: 15, ...day(min("12:00")) });
  const soon = open.find((x) => when(x, d.date) === "Próximos 7 dias" && x.due !== addDays(d.date, 1));
  if (soon) flex.push({ text: `${soon.name} (prazo ${br(soon.due!)})`, tag: "importante", dur: 60, ...day() });
  if (mdsClass && mdsDue) flex.push({ text: "Leitura", tag: "se-possivel", dur: 30, ...day() });
  if (/planejamento/i.test(d.plan.text)) flex.push({ text: "Planejamento da semana", tag: "importante", dur: 30, ...day() });
  flex.push({ text: "Estudo e certificações", tag: "importante", dur: 90, ...day() });
  flex.push({ text: dow === 5 ? "Sol + grounding + meditação" : "Sol + meditação", tag: "se-possivel", dur: dow === 5 ? 60 : 20, ...day(min("13:00")) });

  const all = [...fixed];
  // Primeiro buraco que caiba na janela; tarefa com prazo encolhe pra `short` antes de ficar de fora.
  const fit = (f: Flex, dur: number) => {
    for (let s = f.from; s + dur <= f.to; s += 5) {
      const e = s + dur;
      const hit = all.find((x) => s < x.e && e > x.s);
      if (!hit) { all.push({ s, e, text: f.text, tag: f.tag }); return true; }
      s = hit.e - 5; // pula pro fim do que bateu
    }
    return false;
  };
  for (const f of flex) if (!fit(f, f.dur) && f.short) fit(f, f.short);

  const title = new Date(`${d.date}T12:00:00`).toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" }).replace("-feira", "");
  const lines = all.sort((a, b) => a.s - b.s).map((x) => `- [ ] ${hm(x.s)}–${hm(x.e)} ${x.text}${x.tag ? ` #${x.tag}` : ""}`);
  return `---\ntipo: rotina\ndata: ${d.date}\nfonte: jarvis\n---\n# ${title.charAt(0).toUpperCase()}${title.slice(1)}\n${lines.join("\n")}\n`;
}

// Junta o que o vault diz sobre o dia.
export function dayInput(date: string): DayInput {
  const md = read(MANUAL) ?? "";
  const p = parsePlan(md);
  const sup = (w: string) => names(p.supplements.find((s) => s.when.toLowerCase().startsWith(w))?.items ?? "");
  return {
    date, plan: dayPlan(date, p), meals: meals(md),
    supplements: { manha: sup("manhã"), pre: sup("pré"), noite: sup("noite") },
    classes: classesOn(date).map((c) => ({ name: c.name, time: c.time, room: c.next?.room || c.rooms[0] || "" })),
    work: workOn(date), tasks: abertas(tasks()),
    mds: courses().find((c) => c.active && c.day === 3 && c.time.startsWith("19"))?.name ?? null,
  };
}

// Grava rotina/<dia>.md se ainda não existir (nunca sobrescreve). Sozinha a partir das 05:30, ou pelo botão.
export function ensureRoutine(date = today(), force = false) {
  if (read(routineFile(date)) != null) return false;
  if (!force && date === today() && nowHM() < "05:30") return false;
  ensureNote(routineFile(date), buildRoutine(dayInput(date)));
  return true;
}
