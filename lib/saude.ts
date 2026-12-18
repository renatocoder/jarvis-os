import { create, notes, read, type Note } from "./vault.ts";
import { addDays, isDate, routine, today } from "./life.ts";

// Saúde e treino. Plano = o Manual do vault (vida/Treino, dieta e rotina.md), lido pelas tabelas.
// Registro = uma nota por dia em saude/AAAA-MM-DD.md: hábitos manuais e peso no frontmatter, séries no corpo
// ("## Treino — Limbs A" + "- Agachamento: 100x6, 90x8"). Hábitos automáticos vêm da rotina do dia, calculados na hora.
export const MANUAL = "vida/Treino, dieta e rotina.md";
const SAUDE = "vida/Saúde.md";
export const GOAL_KG = 90;
const DAYS = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const clean = (s: string) => s.replace(/\*\*/g, "").trim();
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const norm = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();

// ---- Plano (Manual) ----

// Linhas de uma tabela markdown cujo cabeçalho começa com estas colunas (sem a linha de separação).
export function table(md: string, header: string[]) {
  const lines = md.split("\n");
  const i = lines.findIndex((l) => {
    const cells = l.split("|").slice(1, -1).map(clean);
    return l.trim().startsWith("|") && header.every((h, k) => norm(cells[k] ?? "") === norm(h));
  });
  if (i < 0) return [];
  const rows: string[][] = [];
  for (const l of lines.slice(i + 2)) {
    if (!l.trim().startsWith("|")) break;
    rows.push(l.split("|").slice(1, -1).map(clean));
  }
  return rows;
}

// sets: séries de trabalho prescritas, "(2)" no Manual (TBJP: compostos 2 = top set + back-off, isoladores 1).
export type Exercise = { name: string; sets: number | null };
export type Workout = { name: string; exercises: Exercise[] };
export type Plan = {
  week: Record<string, string>; workouts: Workout[]; recovery: Record<string, string>;
  carbs: Record<string, number>; supplements: { when: string; items: string }[];
};

export function parsePlan(md: string): Plan {
  const week = Object.fromEntries(table(md, ["Dia", "O quê"]).map(([d, w]) => [norm(d).slice(0, 3), w]));
  const workouts = table(md, ["Treino", "Exercícios"]).map(([n, ex]) => ({
    name: n.replace(/\s*\(.*\)\s*$/, ""),
    exercises: ex.split(/,\s*/).map((e) => ({ name: cap(e.replace(/\s*\(.*?\)\s*/g, " ").trim()), sets: Number(/\((\d+)\)/.exec(e)?.[1]) || null })).filter((e) => e.name),
  }));
  const recovery = Object.fromEntries(table(md, ["Dia", "Protocolo"]).map(([d, p]) => [norm(d).slice(0, 3), p]));
  // "seg/qui/dom ~90 g · ter/sáb ~210 g · qua/sex ~340 g"
  const carbs: Record<string, number> = {};
  // Só o item em negrito da lista ("**Carbo por dia:**"), não uma menção ao nome em outro lugar da nota.
  const c = /\*\*Carbo por dia:\*\*\s*(.+)/i.exec(md)?.[1] ?? "";
  for (const m of c.matchAll(/([a-zà-ú/]+)\s*~?(\d+)\s*g/gi)) for (const d of m[1].split("/")) carbs[norm(d).slice(0, 3)] = Number(m[2]);
  // "**Pilha atual (12/10):** manhã creatina, ... · pré-treino sal, ... · noite magnésio, ..." (ou o antigo "**Manual (mar):**")
  const s = /\*\*(?:Pilha atual[^*:]*|Manual \(mar\)):\*\*\s*([^\n]+(?:\n {2,}[^\n]+)*)/.exec(md)?.[1].replace(/\s+/g, " ") ?? "";
  const supplements = s.split(/\s+·\s+/).filter(Boolean).map((p) => {
    const [when, ...rest] = p.trim().split(" ");
    return { when: cap(when), items: rest.join(" ") };
  });
  return { week, workouts, recovery, carbs, supplements };
}

export const plan = () => parsePlan(read(MANUAL) ?? "");
const dow = (date: string) => norm(DAYS[new Date(`${date}T12:00:00`).getDay()]);

// O que o dia tem pela tabela da Semana: treino de musculação (se houver), Jiu, descanso.
export function dayPlan(date = today(), p = plan()) {
  const text = p.week[dow(date)] ?? "";
  const lifts = p.workouts.find((w) => norm(text).includes(norm(w.name))) ?? null;
  return { text, lifts, jiu: /jiu/i.test(text), rest: /descanso/i.test(text), carbs: p.carbs[dow(date)] ?? null, recovery: p.recovery[dow(date)] ?? null };
}

// ---- Nota do dia ----

export const dayFile = (date: string) => `saude/${date}.md`;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
export function ensureDay(date: string) {
  if (!isDate(date)) throw new Error("data inválida");
  if (read(dayFile(date)) == null) create("saude", date, "modelos/Saúde.md", { data: date });
  return dayFile(date);
}
// As notas de saúde lidas uma vez por tela (a sequência olha até um ano pra trás).
export type Store = Map<string, Note>;
export const load = (): Store => new Map(notes("saude").filter((n) => DATE.test(n.name)).map((n) => [n.name, n]));

// ---- Hábitos ----

// re: bloco da rotina feito que conta pro hábito (refeições ficam de fora: "Lanche pré-Jiu" não é treino).
export const HABITS = [
  { key: "sono", label: "Sono 8h", re: null },
  { key: "agua", label: "4 L de água", re: null },
  { key: "treino", label: "Treino", re: /limbs|torso|jiu|muscula/i },
  { key: "dieta", label: "Dieta", re: null },
  { key: "leitura", label: "Leitura", re: /leitura/i },
  { key: "estudos", label: "Estudos", re: /estudo|certifica/i },
  { key: "meditar", label: "Meditação", re: /medita/i },
  { key: "frio", label: "Frio / sauna", re: /recovery|sauna|gelo/i },
  { key: "sol", label: "Sol", re: /\bsol\b|grounding/i },
  { key: "alongamento", label: "Alongamento", re: /alongamento/i },
] as const;
export type HabitKey = (typeof HABITS)[number]["key"];
export const isHabit = (k: string): k is HabitKey => HABITS.some((h) => h.key === k);

export type HabitState = { key: HabitKey; label: string; done: boolean; manual: boolean; auto: boolean; by?: "rotina" | "relógio" };

// Relógio (lib/health.ts grava no frontmatter do dia): o que marca hábito sozinho.
// SONO_MIN é o ajuste fino: o relógio já desconta os acordares, então "8h" na cama costuma dar ~7h45 dormido.
export const SONO_MIN = 465;
const watch = (key: HabitKey, data: Record<string, string>) => {
  const n = (k: string) => Number(data[k] ?? 0);
  return key === "sono" ? n("sono_min") >= SONO_MIN : key === "agua" ? n("agua_ml") >= 4000
    : key === "treino" ? n("treino_min") > 0 : key === "alongamento" ? n("alongamento_min") > 0 : false;
};

export function habits(date = today(), store = load()): HabitState[] {
  const data = store.get(date)?.data ?? {};
  const blocks = routine(date) ?? [];
  const meals = blocks.filter((b) => b.tag === "refeicao");
  const logged = Object.keys(dayLog(date, store).entries).length > 0;
  return HABITS.map((h) => {
    const manual = data[h.key] === "true";
    const byRoutine = h.key === "dieta" ? meals.length > 0 && meals.every((b) => b.done)
      : (!!h.re && blocks.some((b) => b.done && b.tag !== "refeicao" && h.re!.test(b.text))) || (h.key === "treino" && logged);
    const byWatch = !byRoutine && watch(h.key, data);
    const auto = byRoutine || byWatch;
    return { key: h.key, label: h.label, done: manual || auto, manual, auto, by: byRoutine ? "rotina" : byWatch ? "relógio" : undefined };
  });
}

// Dias seguidos feitos, contando de hoje (ou de ontem, se hoje ainda não foi).
export function streak(key: HabitKey, until = today(), store = load()) {
  const done = (d: string) => habits(d, store).find((h) => h.key === key)!.done;
  let d = done(until) ? until : addDays(until, -1), n = 0;
  while (n < 366 && done(d)) { n++; d = addDays(d, -1); }
  return n;
}

export const week = (until = today(), store = load()) =>
  Array.from({ length: 7 }, (_, i) => addDays(until, i - 6)).map((date) => ({ date, habits: habits(date, store) }));

// ---- Logbook ----

export type Set = { kg: number; reps: number };
// "102,5x6, 90x8" ↔ [{102.5, 6}, {90, 8}]. Vírgula decimal (sem espaço) ou ponto; séries separadas por ", ".
export const parseSets = (s: string): Set[] =>
  s.split(/\s*[;]\s*|,\s+/).map((x) => /^(\d+(?:[.,]\d+)?)\s*x\s*(\d+)$/i.exec(x.trim())).filter((m) => !!m)
    .map((m) => ({ kg: Number(m![1].replace(",", ".")), reps: Number(m![2]) }));
export const formatSets = (sets: Set[]) => sets.map((x) => `${String(x.kg).replace(".", ",")}x${x.reps}`).join(", ");

export function parseLog(body: string) {
  const lines = body.split("\n");
  const i = lines.findIndex((l) => l.startsWith("## Treino"));
  const entries: Record<string, Set[]> = {};
  if (i < 0) return { workout: null as string | null, entries };
  for (const l of lines.slice(i + 1)) {
    if (/^#{1,2} /.test(l)) break;
    const m = /^- (.+?):\s*(.+)$/.exec(l);
    if (m) { const sets = parseSets(m[2]); if (sets.length) entries[m[1].trim()] = sets; }
  }
  return { workout: lines[i].replace(/^## Treino\s*—?\s*/, "") || null, entries };
}
export const dayLog = (date: string, store = load()) => parseLog(store.get(date)?.body ?? "");

// A última sessão com esse exercício antes de `before` (pra mostrar e já preencher).
export function lastSets(exercise: string, before = today(), store = load()) {
  const key = norm(exercise);
  const past = [...store.values()].filter((n) => n.name < before).sort((a, b) => b.name.localeCompare(a.name));
  for (const n of past) {
    const e = Object.entries(parseLog(n.body).entries).find(([k]) => norm(k) === key);
    if (e) return { date: n.name, sets: e[1] };
  }
  return null;
}

// ---- Peso ----

// Notas do dia (peso: 80.4) + a tabela "Medidas" de vida/Saúde.md (histórico de antes do Jarvis).
export function weights(store = load()) {
  const out = new Map<string, number>();
  for (const [d, p] of table(read(SAUDE) ?? "", ["Data", "Peso"])) {
    const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(d), kg = /(\d+(?:[.,]\d+)?)\s*kg/.exec(p);
    if (m && kg) out.set(`${m[3]}-${m[2]}-${m[1]}`, Number(kg[1].replace(",", ".")));
  }
  for (const n of store.values()) if (n.data.peso) out.set(n.name, Number(n.data.peso.replace(",", ".")));
  return [...out].map(([date, kg]) => ({ date, kg })).filter((x) => x.kg > 0).sort((a, b) => a.date.localeCompare(b.date));
}

// ---- Relógio (gravado por lib/health.ts no frontmatter do dia) ----

const NUMS = ["sono_min", "sono_profundo_min", "sono_rem_min", "sono_leve_min", "sono_acordado_min", "hrv", "spo2", "spo2_min",
  "fc_repouso", "fc_media", "fc_max", "passos", "distancia_km", "cal_ativas", "cal_total", "agua_ml", "gordura_pct", "massa_magra_kg"] as const;
export type WatchDay = { date: string; treinos: string[]; deitou?: string; acordou?: string } & Partial<Record<(typeof NUMS)[number], number>>;

export function watchDay(date: string, store = load()): WatchDay | null {
  const n = store.get(date);
  if (!n) return null;
  const w: WatchDay = { date, treinos: [] };
  for (const k of NUMS) if (n.data[k] && Number.isFinite(Number(n.data[k]))) w[k] = Number(n.data[k]);
  if (n.data.deitou) w.deitou = n.data.deitou;
  if (n.data.acordou) w.acordou = n.data.acordou;
  const lines = n.body.split("\n"), i = lines.findIndex((l) => l.startsWith("## Relógio"));
  if (i >= 0) for (const l of lines.slice(i + 1)) { if (/^#{1,2} /.test(l)) break; const m = /^- (\d{2}:\d{2}): (.+)$/.exec(l); if (m) w.treinos.push(`${m[1]} ${m[2]}`); }
  return Object.keys(w).length > 2 || w.treinos.length ? w : null;
}

export const watchWeek = (until = today(), store = load()) =>
  Array.from({ length: 7 }, (_, i) => addDays(until, i - 6)).map((d) => watchDay(d, store) ?? { date: d, treinos: [] } as WatchDay);

// Recuperação: HRV e FC de repouso de hoje contra a média dos 7 dias anteriores (só informa).
export function recovery(date = today(), store = load()) {
  const prev = Array.from({ length: 7 }, (_, i) => watchDay(addDays(date, -1 - i), store)).filter((x) => !!x) as WatchDay[];
  const cur = watchDay(date, store);
  const cmp = (k: "hrv" | "fc_repouso") => {
    const xs = prev.map((x) => x[k]).filter((x) => x != null) as number[];
    if (cur?.[k] == null || xs.length < 3) return null;
    const base = xs.reduce((a, b) => a + b, 0) / xs.length;
    return { now: cur[k]!, base: Math.round(base), pct: Math.round(((cur[k]! - base) / base) * 100) };
  };
  return { hrv: cmp("hrv"), fc: cmp("fc_repouso") };
}

export const hm = (min: number) => `${Math.floor(min / 60)}h${String(Math.round(min % 60)).padStart(2, "0")}`;
