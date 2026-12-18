import { create, notes, parse, read } from "./vault.ts";
import { isDate } from "./life.ts";

// Trabalho: escala do estágio (frontmatter de uma nota em carreira/), diário em trabalho/<dia>.md e checklist de SQL.
export const JOB = "carreira/Trabalho.md";
export const SQL = "carreira/SQL.md";
export const SECTIONS = { fiz: "Fiz", aprendi: "Aprendi", duvida: "Dúvidas" } as const;
const DAYS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function job() {
  const d = parse(read(JOB) ?? "").data;
  const [start = "", end = ""] = (d.horario ?? "").split(/\s*[–-]\s*/);
  return {
    start: isDate(d.inicio ?? "") ? d.inicio : null, end: isDate(d.fim ?? "") ? d.fim : null,
    from: start, to: end, local: d.local ?? "", boss: d.gestor ?? "",
    presencial: (d.presencial ?? "").split(/,\s*/).map((x) => DAYS.indexOf(x.trim())).filter((x) => x >= 0),
  };
}

// Dia de estágio (seg a sex, dentro do contrato) → horário e se é presencial; senão null.
export function workOn(date: string, j = job()) {
  if (!j.start || date < j.start || (j.end && date > j.end)) return null;
  const dow = new Date(`${date}T12:00:00`).getDay();
  if (dow === 0 || dow === 6) return null;
  return { from: j.from, to: j.to, presencial: j.presencial.includes(dow), local: j.local };
}

export const dayFile = (date: string) => `trabalho/${date}.md`;
export function ensureDay(date: string) {
  if (!isDate(date)) throw new Error("data inválida");
  if (read(dayFile(date)) == null) create("trabalho", date, "modelos/Trabalho.md", { data: date });
  return dayFile(date);
}

// Linhas "- texto" / "- [ ] texto" de cada seção, com o número da linha no arquivo (para marcar as dúvidas).
export type Item = { file: string; line: number; text: string; done: boolean | null };
export function items(file: string, text: string) {
  const out: Record<string, Item[]> = {};
  let sec = "";
  text.split("\n").forEach((l, line) => {
    const h = /^## (.+)$/.exec(l);
    if (h) return void (sec = h[1].trim());
    const m = /^\s*- (?:\[([ xX])\] )?(.*\S.*)$/.exec(l);
    if (sec && m) (out[sec] ??= []).push({ file, line, text: m[2].trim(), done: m[1] == null ? null : m[1] !== " " });
  });
  return out;
}

// Últimos dias com nota, do mais novo pro mais velho.
export const journal = (limit = 7) =>
  notes("trabalho").filter((n) => DATE.test(n.name)).sort((a, b) => b.name.localeCompare(a.name)).slice(0, limit)
    .map((n) => ({ date: n.name, sections: items(n.file, read(n.file) ?? "") }));

export const openQuestions = () =>
  notes("trabalho").filter((n) => DATE.test(n.name)).sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((n) => (items(n.file, read(n.file) ?? "")[SECTIONS.duvida] ?? []).filter((q) => q.done === false).map((q) => ({ ...q, date: n.name })));

export const sqlTopics = (): Item[] =>
  (read(SQL) ?? "").split("\n").flatMap((l, line) => {
    const m = /^\s*- \[([ xX])\] (.+)$/.exec(l);
    return m ? [{ file: SQL, line, text: m[2].trim(), done: m[1] !== " " }] : [];
  });

// ---- Semana, status e resumo ----

const DOW = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
const short = (d: string) => `${DOW[new Date(`${d}T12:00:00`).getDay()].slice(0, 3)} ${d.slice(8, 10)}/${d.slice(5, 7)}`;
const plus = (d: string, n: number) => { const x = new Date(`${d}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const mondayOf = (d: string) => plus(d, -((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7));

// Seg a sex da semana de hoje; no fim de semana, a próxima; antes do início, a primeira semana com estágio.
const weekend = (d: string) => [0, 6].includes(new Date(`${d}T12:00:00Z`).getUTCDay());
export function workWeek(now: string, j = job()) {
  const at = j.start && now < j.start ? j.start : now;
  const from = plus(mondayOf(at), weekend(at) ? 7 : 0);
  return [0, 1, 2, 3, 4].map((i) => { const date = plus(from, i); return { date, w: workOn(date, j) }; });
}

// Próximo dia presencial a partir de hoje (hoje conta se o expediente ainda não acabou).
export function nextPresencial(now: string, hm: string, j = job()) {
  for (let i = 0; i < 21; i++) {
    const d = plus(now, i), w = workOn(d, j);
    if (w?.presencial && (i > 0 || hm < w.to)) return d;
  }
  return null;
}

// Uma frase do momento: começa em X, no estágio até, folga e amanhã...
export function status(now: string, hm: string, j = job()) {
  if (!j.start) return "Sem estágio cadastrado";
  if (now < j.start) {
    const n = Math.round((Date.parse(`${j.start}T12:00:00Z`) - Date.parse(`${now}T12:00:00Z`)) / 86_400_000);
    return `Começa ${n === 1 ? "amanhã" : `em ${n} dias`}, ${short(j.start)}`;
  }
  const w = workOn(now, j);
  const where = (x: NonNullable<typeof w>) => (x.presencial ? `presencial${x.local ? ` no ${x.local}` : ""}` : "remoto");
  if (w && hm < w.from) return `Hoje ${where(w)}, começa às ${w.from}`;
  if (w && hm < w.to) return `No estágio até ${w.to} · ${where(w)}`;
  for (let i = 1; i < 8; i++) {
    const d = plus(now, i), x = workOn(d, j);
    if (x) return `${w ? "Expediente encerrado" : "Folga"} · ${i === 1 ? "amanhã" : short(d)} ${where(x)}, ${x.from}`;
  }
  return "Sem expediente nos próximos dias";
}

// Texto pronto pra colar (WhatsApp/Teams): Fiz, Aprendi e dúvidas em aberto da semana.
export function weekSummary(now: string) {
  const from = mondayOf(now), to = plus(from, 6);
  const days = journal(60).filter((d) => d.date >= from && d.date <= to).reverse();
  const pick = (s: string) => days.flatMap((d) => (d.sections[s] ?? []).map((x) => `- ${x.text}`));
  const fiz = pick(SECTIONS.fiz), aprendi = pick(SECTIONS.aprendi);
  const qs = openQuestions().map((q) => `- ${q.text}`);
  if (!fiz.length && !aprendi.length && !qs.length) return "";
  return [`Resumo da semana (${short(from)} a ${short(plus(from, 4))})`,
    ...(fiz.length ? ["", "Fiz:", ...fiz] : []), ...(aprendi.length ? ["", "Aprendi:", ...aprendi] : []),
    ...(qs.length ? ["", "Dúvidas:", ...qs] : [])].join("\n");
}

// ---- Referência: consultas salvas e glossário ----

export const QUERIES = "trabalho/Consultas.md";
export const GLOSSARY = "trabalho/Glossário.md";
export type Query = { title: string; note: string; sql: string };

// "## Título", uma nota opcional e o bloco ```sql. "## " dentro do bloco é SQL, não título.
export function queries(): Query[] {
  const out: { title: string; body: string[] }[] = [];
  let fence = false;
  for (const l of (read(QUERIES) ?? "").split("\n")) {
    if (!fence && l.startsWith("## ")) { out.push({ title: l.slice(3).trim(), body: [] }); continue; }
    if (l.trimStart().startsWith("```")) fence = !fence;
    out.at(-1)?.body.push(l);
  }
  return out.filter((q) => q.title).map(({ title, body }) => {
    const text = body.join("\n");
    const sql = /```(?:sql)?\n([\s\S]*?)```/.exec(text)?.[1].trim() ?? "";
    return { title, note: text.replace(/```[\s\S]*?```/g, "").trim(), sql };
  });
}

// "- **Termo**: significado"
export const terms = () =>
  (read(GLOSSARY) ?? "").split("\n").flatMap((l) => {
    const m = /^\s*- \*\*(.+?)\*\*:?\s*(.*)$/.exec(l);
    return m ? [{ term: m[1].trim(), meaning: m[2].trim() }] : [];
  }).sort((a, b) => a.term.localeCompare(b.term, "pt-BR"));
