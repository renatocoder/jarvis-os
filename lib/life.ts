import { link, notes, read } from "./vault.ts";
import { localDay as today } from "./format.ts";

export { today };

// Tudo no fuso de Brasília, independente do fuso da máquina.
const TZ = "America/Sao_Paulo";
export const hourNow = () => Number(new Date().toLocaleString("en-US", { timeZone: TZ, hour: "numeric", hourCycle: "h23" }));
// "AAAA-MM-DD" que existe no calendário (2026-02-31 não).
export const isDate = (d: string) => /^\d{4}-\d{2}-\d{2}$/.test(d) && new Date(`${d}T12:00:00Z`).toISOString().slice(0, 10) === d;
export const addDays = (d: string, n: number) => {
  const x = new Date(`${d}T12:00:00`);
  x.setDate(x.getDate() + n);
  return x.toLocaleDateString("sv-SE");
};

// opens/closes/cutoff: "AAAA-MM-DDTHH:MM" (vêm do Moodle; tarefa manual não tem).
export type Task = { file: string; name: string; due: string | null; done: boolean; course: string | null; area: string | null; opens: string | null; closes: string | null; cutoff: string | null; grade: string | null; time: string | null; categoria: string | null; moodleDue?: string | null };
export type When = "Atrasadas" | "Hoje" | "Próximos 7 dias" | "Mais adiante" | "Sem prazo";

export const tasks = (): Task[] =>
  notes("tarefas")
    .filter((n) => n.data.tipo === "tarefa" || !n.data.tipo)
    .map((n) => ({
      file: n.file, name: n.name, due: /^\d{4}-\d{2}-\d{2}$/.test(n.data.prazo ?? "") ? n.data.prazo : null,
      done: n.data.status === "feita", course: link(n.data.materia) || null, area: n.data.area || null,
      opens: n.data.abre || null, closes: n.data.fecha || null, cutoff: n.data.aceita_ate || null, grade: n.data.nota || null,
      moodleDue: n.data.moodle_mudou === "true" && /^\d{4}-\d{2}-\d{2}$/.test(n.data.prazo_moodle ?? "") ? n.data.prazo_moodle : null,
      time: /^\d{2}:\d{2}$/.test(n.data.hora ?? "") ? n.data.hora : null,
      categoria: n.data.categoria ?? null,
    }))
    .sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999") || a.name.localeCompare(b.name));

export function ehProva(t: Pick<Task, "name" | "categoria">): boolean {
  if (t.categoria?.toLowerCase() === "prova") return true;
  const segment = (t.name.split(" — ").at(-1) ?? t.name).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  return /^(prova|av|mp|p)\s?\d*$/.test(segment) || /^m\d+\s+—\s+prova$/.test(segment);
}
export const abertas = <T extends Pick<Task, "done" | "name" | "categoria">>(ts: T[]) => ts.filter((t) => !t.done && !ehProva(t));
export const provasAbertas = <T extends Pick<Task, "done" | "name" | "categoria" | "due">>(ts: T[], hoje = today()) => ts.filter((t) => !t.done && ehProva(t) && (!t.due || t.due >= hoje));
export const proximaProva = <T extends Pick<Task, "done" | "name" | "categoria" | "due">>(ts: T[], hoje = today()) =>
  provasAbertas(ts, hoje).filter((t) => t.due).sort((a, b) => a.due!.localeCompare(b.due!))[0] ?? null;

export function when(t: Task, now = today()): When {
  if (!t.due) return "Sem prazo";
  if (t.due < now) return "Atrasadas";
  if (t.due === now) return "Hoje";
  return t.due <= addDays(now, 7) ? "Próximos 7 dias" : "Mais adiante";
}

// "Qua 08:00–10:50" → dia da semana (0 = domingo) e horário.
const DAYS = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
// faltas/limit/mencoes/final vêm do Espaço Aluno (null enquanto não conectado).
// rooms: salas da matéria; next: a da próxima aula (bolinha do Espaço Aluno), com bloco e andar.
export type Course = { file: string; name: string; teacher: string; room: string; rooms: string[]; next: { room: string; place: string } | null;
  day: number | null; time: string; semester: string; active: boolean;
  faltas: number | null; limit: number | null; mencoes: string[]; final: string | null };

export const courses = (): Course[] =>
  notes("facul/materias").map((n) => {
    const m = /^(\p{L}{3})\s+(.+)$/u.exec(n.data.horario ?? "");
    return {
      file: n.file, name: n.name, teacher: n.data.professor ?? "", room: n.data.sala ?? "",
      rooms: (n.data.sala ?? "").split(" / ").map((x) => x.trim()).filter(Boolean),
      next: n.data.sala_proxima ? { room: n.data.sala_proxima.split(" · ")[0], place: n.data.sala_proxima.split(" · ").slice(1).join(" · ") } : null,
      day: m ? DAYS.indexOf(m[1]) : null, time: m?.[2] ?? n.data.horario ?? "",
      semester: n.data.semestre ?? "", active: (n.data.status ?? "cursando") === "cursando",
      faltas: n.data.faltas ? Number(n.data.faltas) : null, limit: n.data.limite_faltas ? Number(n.data.limite_faltas) : null,
      mencoes: (n.data.mencoes ?? "").split(/,\s*/).filter(Boolean), final: n.data.mencao_final || null,
    };
  }).sort((a, b) => (a.day ?? 9) - (b.day ?? 9) || a.time.localeCompare(b.time));

export const dayName = (d: number) => ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"][d];
export const classesOn = (date = today()) => courses().filter((c) => c.active && c.day === new Date(`${date}T12:00:00`).getDay());

// Rotina do dia: rotina/AAAA-MM-DD.md, uma linha por bloco: "- [ ] 07:00–08:00 Texto #tag" (mesmas prioridades do Notion).
export const TAGS = { urgente: "Urgente", prioridade: "Prioridade do dia", importante: "Importante", "se-possivel": "Fazer se possível", refeicao: "Refeição" } as const;
export type Block = { line: number; start: string; end: string | null; text: string; tag: keyof typeof TAGS | null; done: boolean };

export const routineFile = (date = today()) => `rotina/${date}.md`;
export function routine(date = today()): Block[] | null {
  const text = read(routineFile(date));
  if (text == null) return null;
  return text.split("\n").flatMap((l, line) => {
    const m = /^\s*- \[([ xX])\]\s+(\d{1,2}:\d{2})(?:\s*[–-]\s*(\d{1,2}:\d{2}))?\s+(.*)$/.exec(l);
    if (!m) return [];
    const tag = (/#([\w-]+)\s*$/.exec(m[4])?.[1] ?? null) as Block["tag"];
    return [{ line, start: m[2].padStart(5, "0"), end: m[3]?.padStart(5, "0") ?? null, done: m[1] !== " ",
      text: m[4].replace(/\s*#[\w-]+\s*$/, ""), tag: tag && tag in TAGS ? tag : null }];
  });
}
export const nowHM = () => new Date().toLocaleTimeString("pt-BR", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

// Itens que se sobrepõem dividem a largura, como no Notion Calendar: coluna livre mais à esquerda dentro de cada grupo.
export function lanes<T extends { s: number; e: number }>(xs: T[]) {
  const out: (T & { col: number; n: number })[] = [];
  let group: (T & { col: number; n: number })[] = [], ends: number[] = [], groupEnd = -1;
  const flush = () => { for (const x of group) x.n = ends.length; group = []; ends = []; };
  for (const x of [...xs].sort((a, b) => a.s - b.s || b.e - a.e)) {
    if (x.s >= groupEnd) flush();
    let col = ends.findIndex((end) => end <= x.s);
    if (col < 0) col = ends.push(0) - 1;
    ends[col] = x.e;
    groupEnd = Math.max(groupEnd, x.e);
    const y = { ...x, col, n: 1 };
    group.push(y); out.push(y);
  }
  flush();
  return out;
}
