import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parse, read, setFields, setSection } from "./vault.ts";
import { localDay } from "./format.ts";

export { localDay };

// Relógio (Galaxy Fit 3 → Samsung Health → Health Connect → app HC Webhook → POST /api/saude/health).
// Formato: github.com/mcnaveen/health-connect-webhook, docs/webhook.md. Os envios são incrementais (janela de 48 h,
// um registro pode vir de novo), então os brutos ficam em data/health.json, sem repetição, e cada dia afetado
// é recalculado inteiro e gravado no frontmatter de saude/AAAA-MM-DD.md (o histórico de longo prazo mora no vault).

const TZ = "America/Sao_Paulo";
export const localHM = (iso: string) => new Date(iso).toLocaleTimeString("pt-BR", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

// Tipo → campo que identifica o registro. Séries (FC, HRV, SpO2) guardam 14 dias; o resto, 60.
const KEYS = {
  steps: "start_time", distance: "start_time", active_calories: "start_time", total_calories: "start_time", hydration: "start_time",
  exercise: "start_time", sleep: "session_end_time",
  heart_rate: "time", heart_rate_variability: "time", oxygen_saturation: "time", resting_heart_rate: "time",
  weight: "time", body_fat: "time", lean_body_mass: "time",
} as const;
type Kind = keyof typeof KEYS;
const SERIES: Kind[] = ["heart_rate", "heart_rate_variability", "oxygen_saturation"];
type Rec = Record<string, unknown>;
export type Raw = Partial<Record<Kind, Record<string, Rec>>>;

const num = (r: Rec, k: string) => (typeof r[k] === "number" && Number.isFinite(r[k]) ? (r[k] as number) : undefined);
// Instante com fuso explícito (Z ou ±HH:MM): sem isso o Date.parse adivinharia o fuso.
const iso = (v: unknown) => typeof v === "string" && /T.*(Z|[+-]\d{2}:?\d{2})$/.test(v) && !Number.isNaN(Date.parse(v));
// Mesmo instante vindo de apps diferentes (relógio e celular) não se sobrescreve: a fonte entra na chave.
const origin = (r: Rec) => String((r.metadata as Rec | undefined)?.data_origin ?? "");
const at = (k: string) => Date.parse(k.split("|")[0]);

// Limites do que é plausível (o resto é descartado): números finitos, ≥ 0 e até o teto.
const MAX: Record<string, number> = {
  count: 200_000, meters: 300_000, calories: 20_000, liters: 20, bpm: 260, rmssd_millis: 500, percentage: 100,
  avg: 500, min: 500, max: 500, kilograms: 400, duration_seconds: 2 * 86400,
};
const valid = (r: Rec, key: string) => {
  if (!r || typeof r !== "object" || Array.isArray(r) || !iso(r[key])) return false;
  for (const [f, top] of Object.entries(MAX)) if (f in r && !(typeof r[f] === "number" && Number.isFinite(r[f]) && r[f] >= 0 && r[f] <= top)) return false;
  if ("end_time" in r && !(iso(r.end_time) && Date.parse(r.end_time as string) >= Date.parse((r.start_time ?? r[key]) as string))) return false;
  return true;
};

// Junta um envio aos brutos (só grava se o envio inteiro tiver formato de lista). Registro implausível é ignorado
// (contado em `skipped`), pra o app não ficar reenviando o mesmo lote pra sempre. Devolve os dias (de Brasília) a recalcular.
export function merge(raw: Raw, payload: unknown, now = Date.now()) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new Error("JSON inválido");
  const next: Raw = structuredClone(raw);
  const days = new Set<string>();
  let skipped = 0;
  for (const [kind, key] of Object.entries(KEYS) as [Kind, string][]) {
    const list = (payload as Rec)[kind];
    if (list === undefined) continue;
    if (!Array.isArray(list) || list.length > 50_000) throw new Error(`${kind}: lista inválida`);
    const bucket = (next[kind] ??= {});
    for (const r of list as Rec[]) {
      if (!valid(r, key)) { skipped++; continue; }
      bucket[`${r[key]}|${origin(r)}`] = r;
      days.add(localDay(r[key] as string));
      if (iso(r.end_time)) days.add(localDay(r.end_time as string));
    }
  }
  // Limpa o que já passou da validade.
  for (const kind of Object.keys(next) as Kind[]) {
    const keep = (SERIES.includes(kind) ? 14 : 60) * 864e5;
    for (const k of Object.keys(next[kind]!)) if (!(now - at(k) <= keep)) delete next[kind]![k];
  }
  for (const k of Object.keys(raw)) delete raw[k as Kind];
  Object.assign(raw, next);
  return { days: [...days].sort(), skipped };
}

// Fases do sono (androidx SleepSessionRecord: o app manda o número da fase como texto).
const STAGE: Record<string, "acordado" | "leve" | "profundo" | "rem" | "dormindo"> = {
  "1": "acordado", "3": "acordado", "7": "acordado", "2": "dormindo", "4": "leve", "5": "profundo", "6": "rem",
};
const stageOf = (s: unknown) => {
  const v = String(s ?? "").toUpperCase();
  return STAGE[v] ?? (/AWAKE|OUT_OF_BED/.test(v) ? "acordado" : /DEEP/.test(v) ? "profundo" : /REM/.test(v) ? "rem" : /LIGHT/.test(v) ? "leve" : /SLEEP/.test(v) ? "dormindo" : undefined);
};

// Tipos de exercício do Health Connect (ExerciseSessionRecord) → nome em português.
const EXERCISE: Record<string, string> = {
  "0": "Exercício", "8": "Bicicleta", "9": "Bicicleta ergométrica", "10": "Bootcamp", "11": "Boxe", "13": "Calistenia",
  "16": "Dança", "25": "Elíptico", "26": "Aula", "36": "HIIT", "37": "Trilha", "44": "Artes marciais", "48": "Pilates",
  "53": "Remo", "54": "Remo ergômetro", "56": "Corrida", "57": "Esteira", "64": "Futebol", "68": "Escada",
  "70": "Musculação", "71": "Alongamento", "73": "Natação", "74": "Natação", "79": "Caminhada", "81": "Musculação", "83": "Yoga",
};
const WALK = new Set(["79", "33"]); // caminhada e respiração guiada não contam como treino
const STRETCH = new Set(["71", "83"]);

// Título vindo do celular vira uma linha só, sem marcação de Markdown no começo.
const clean = (t: unknown) => (typeof t === "string" ? t.replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/^[\s#>*\-[\]]+/, "").trim().slice(0, 60) : "");

export type Exercise = { hm: string; name: string; min: number; kcal?: number; km?: number; type: string };
export type Day = {
  sono_min?: number; sono_profundo_min?: number; sono_rem_min?: number; sono_leve_min?: number; sono_acordado_min?: number;
  deitou?: string; acordou?: string; hrv?: number; spo2?: number; spo2_min?: number;
  fc_repouso?: number; fc_media?: number; fc_max?: number;
  passos?: number; distancia_km?: number; cal_ativas?: number; cal_total?: number; agua_ml?: number;
  peso?: number; gordura_pct?: number; massa_magra_kg?: number;
  treino_min?: number; alongamento_min?: number; exercises: Exercise[];
};

const round = (n: number, d = 0) => Math.round(n * 10 ** d) / 10 ** d;
const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : undefined);

// Recalcula um dia inteiro a partir dos brutos (puro).
export function summarize(raw: Raw, day: string): Day {
  const recs = (k: Kind) => Object.values(raw[k] ?? {});
  // Duas fontes (relógio e celular) medindo a mesma coisa: fica a que mais registrou no dia, nunca a soma das duas.
  const best = (xs: Rec[], weight: (r: Rec) => number) => {
    const by = new Map<string, Rec[]>();
    for (const r of xs) by.set(origin(r), [...(by.get(origin(r)) ?? []), r]);
    const total = (g: Rec[]) => g.reduce((a, r) => a + weight(r), 0);
    return [...by.values()].sort((a, b) => total(b) - total(a))[0] ?? [];
  };
  const onDay = (k: Kind, field: string) => recs(k).filter((r) => localDay(r[field] as string) === day);
  const sum = (k: Kind, f: string) => { const xs = best(onDay(k, "start_time"), (r) => num(r, f) ?? 0); return xs.length ? xs.reduce((a, r) => a + (num(r, f) ?? 0), 0) : undefined; };
  const secs = (r: Rec) => num(r, "duration_seconds") ?? (iso(r.start_time) && iso(r.end_time) ? (Date.parse(r.end_time as string) - Date.parse(r.start_time as string)) / 1000 : 0);
  // Série: amostra (bpm/rmssd_millis/percentage) ou balde de N min (avg/min/max).
  const series = (k: Kind, f: string, from?: number, to?: number) => recs(k)
    .filter((r) => { const t = Date.parse(r.time as string); return from != null ? t >= from && t < to! : localDay(r.time as string) === day; })
    .map((r) => ({ v: num(r, "avg") ?? num(r, f), lo: num(r, "min") ?? num(r, f), hi: num(r, "max") ?? num(r, f) }))
    .filter((x): x is { v: number; lo: number; hi: number } => x.v != null && x.lo != null && x.hi != null);
  const last = (k: Kind, f: string) => onDay(k, "time").sort((a, b) => String(a.time).localeCompare(String(b.time))).map((r) => num(r, f)).filter((x) => x != null).at(-1);
  const d: Day = { exercises: [] };

  // Sono: a noite conta pro dia em que acorda. Dormido = sessão menos as fases acordado.
  const sessions = best(onDay("sleep", "session_end_time"), secs);
  if (sessions.length) {
    const st = { acordado: 0, leve: 0, profundo: 0, rem: 0, dormindo: 0 };
    let asleep = 0;
    for (const s of sessions) {
      const stages = Array.isArray(s.stages) ? (s.stages as Rec[]) : [];
      let awake = 0;
      for (const g of stages) { const k = stageOf(g.stage); const sec = secs(g); if (k) st[k] += sec; if (k === "acordado") awake += sec; }
      asleep += Math.max(0, secs(s) - awake);
    }
    const main = sessions.reduce((a, b) => (secs(b) > secs(a) ? b : a));
    const end = Date.parse(main.session_end_time as string), start = end - secs(main) * 1000;
    Object.assign(d, {
      sono_min: round(asleep / 60), deitou: localHM(new Date(start).toISOString()), acordou: localHM(main.session_end_time as string),
      ...(st.profundo || st.rem || st.leve ? { sono_profundo_min: round(st.profundo / 60), sono_rem_min: round(st.rem / 60), sono_leve_min: round((st.leve + st.dormindo) / 60) } : {}),
      ...(st.acordado ? { sono_acordado_min: round(st.acordado / 60) } : {}),
    });
    // HRV e SpO2 da noite: só o que caiu dentro da sessão principal.
    const hrv = series("heart_rate_variability", "rmssd_millis", start, end);
    if (hrv.length) d.hrv = round(avg(hrv.map((x) => x.v))!);
    const o2 = series("oxygen_saturation", "percentage", start, end);
    if (o2.length) { d.spo2 = round(avg(o2.map((x) => x.v))!, 1); d.spo2_min = round(Math.min(...o2.map((x) => x.lo)), 1); }
  }

  const hr = series("heart_rate", "bpm");
  if (hr.length) { d.fc_media = round(avg(hr.map((x) => x.v))!); d.fc_max = Math.max(...hr.map((x) => x.hi)); }
  const rest = onDay("resting_heart_rate", "time").map((r) => num(r, "bpm")).filter((x) => x != null) as number[];
  if (rest.length) d.fc_repouso = Math.min(...rest);

  const steps = sum("steps", "count"); if (steps != null) d.passos = steps;
  const m = sum("distance", "meters"); if (m != null) d.distancia_km = round(m / 1000, 1);
  const act = sum("active_calories", "calories"); if (act != null) d.cal_ativas = round(act);
  const tot = sum("total_calories", "calories"); if (tot != null) d.cal_total = round(tot);
  const l = sum("hydration", "liters"); if (l != null) d.agua_ml = round(l * 1000);

  const kg = last("weight", "kilograms"); if (kg != null) d.peso = round(kg, 1);
  const bf = last("body_fat", "percentage"); if (bf != null) d.gordura_pct = round(bf, 1);
  const lean = last("lean_body_mass", "kilograms"); if (lean != null) d.massa_magra_kg = round(lean, 1);

  // Treinos: kcal = calorias ativas dentro da sessão.
  for (const e of best(onDay("exercise", "start_time"), secs).sort((a, b) => String(a.start_time).localeCompare(String(b.start_time)))) {
    const type = String(e.type ?? "0");
    const s = Date.parse(e.start_time as string), t = Date.parse(e.end_time as string);
    const kcal = best(recs("active_calories"), (r) => num(r, "calories") ?? 0).filter((r) => { const x = Date.parse(r.start_time as string); return x >= s && x < t; }).reduce((a, r) => a + (num(r, "calories") ?? 0), 0);
    const meters = num(e, "distance_meters");
    d.exercises.push({
      hm: localHM(e.start_time as string), type, min: round(secs(e) / 60),
      name: clean(e.title) || EXERCISE[type] || "Exercício",
      ...(kcal ? { kcal: round(kcal) } : {}), ...(meters ? { km: round(meters / 1000, 1) } : {}),
    });
  }
  const mins = (f: (x: Exercise) => boolean) => d.exercises.filter(f).reduce((a, x) => a + x.min, 0);
  const treino = mins((x) => !WALK.has(x.type) && !STRETCH.has(x.type) && x.min >= 20), along = mins((x) => STRETCH.has(x.type));
  if (treino) d.treino_min = treino;
  if (along) d.alongamento_min = along;
  return d;
}

export const exerciseLine = (x: Exercise) => [x.name, `${x.min} min`, x.km && `${String(x.km).replace(".", ",")} km`, x.kcal && `${x.kcal} kcal`].filter(Boolean).join(", ");

// ---- Gravação ----

const FILE = () => path.join(process.cwd(), "data", "health.json");
export const loadRaw = (): Raw => (existsSync(FILE()) ? JSON.parse(readFileSync(FILE(), "utf8")) : {});
const saveRaw = (raw: Raw) => {
  mkdirSync(path.dirname(FILE()), { recursive: true, mode: 0o700 });
  writeFileSync(FILE(), JSON.stringify(raw), { mode: 0o600 });
};

// Campos do frontmatter que são do relógio: o dia recalculado substitui todos (o que sumiu é apagado).
const OWNED = ["sono_min", "sono_profundo_min", "sono_rem_min", "sono_leve_min", "sono_acordado_min", "deitou", "acordou",
  "hrv", "spo2", "spo2_min", "fc_repouso", "fc_media", "fc_max", "passos", "distancia_km", "cal_ativas", "cal_total", "agua_ml",
  "gordura_pct", "massa_magra_kg", "treino_min", "alongamento_min"] as const;

// Grava o resumo do dia na nota (frontmatter numa gravação, seção "## Relógio" inteira na outra).
// Peso digitado à mão nunca é sobrescrito.
export function writeDay(file: string, d: Day) {
  const data = parse(read(file) ?? "").data;
  const fields: Record<string, string | null> = {};
  for (const k of OWNED) { const v = d[k]; fields[k] = v != null && (typeof v === "string" || Number.isFinite(v)) ? String(v) : null; }
  if (d.peso != null && (!data.peso || data.peso_fonte === "relogio")) Object.assign(fields, { peso: String(d.peso), peso_fonte: "relogio" });
  setFields(file, fields);
  setSection(file, "Relógio", d.exercises.map((x) => `- ${x.hm}: ${exerciseLine(x)}`));
}

// Um envio do app: junta, salva os brutos e regrava os dias afetados.
export function ingest(payload: unknown, ensureDay: (date: string) => string) {
  const raw = loadRaw();
  const { days, skipped } = merge(raw, payload);
  saveRaw(raw);
  for (const day of days) {
    const d = summarize(raw, day);
    if (Object.keys(d).length > 1 || d.exercises.length) writeDay(ensureDay(day), d);
  }
  return { days, skipped };
}
