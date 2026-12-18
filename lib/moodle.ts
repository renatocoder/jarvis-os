import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { localDay } from "./format.ts";

// Moodle da instituição pela API do app oficial (mobile). Só leitura. A senha vira token uma vez e nunca é gravada.
// São dois sites (Sala Online e Campus Online); o mesmo login é tentado nos dois e fica o que aceitar.
const SITES = (process.env.JARVIS_MOODLE_URLS ?? "https://moodle.universidade.edu.br").split(",");
const FILE = path.join(process.cwd(), "data", "moodle.json");
type Auth = { site: string; token: string; userid: number };

export const moodleAuth = (): Auth[] | null => {
  if (!existsSync(FILE)) return null;
  const a = JSON.parse(readFileSync(FILE, "utf8")) as { sites?: Auth[] };
  return a.sites?.length ? a.sites : null;
};

export async function connectMoodle(username: string, password: string) {
  const ok: Auth[] = [], errors: string[] = [];
  for (const site of SITES) {
    const r = await fetch(`${site}/login/token.php`, {
      method: "POST",
      body: new URLSearchParams({ username, password, service: "moodle_mobile_app" }),
    }).then((r) => r.json()).catch(() => ({ error: "site fora do ar" }));
    if (!r.token) { errors.push(r.error ?? "login recusado"); continue; }
    const info = await callSite<{ userid: number }>(site, r.token, "core_webservice_get_site_info");
    ok.push({ site, token: r.token, userid: info.userid });
  }
  if (!ok.length) throw new Error(errors[0] ?? "login recusado pelo Moodle");
  mkdirSync(path.dirname(FILE), { recursive: true });
  writeFileSync(FILE, JSON.stringify({ sites: ok }), { mode: 0o600 });
  return ok.map((a) => new URL(a.site).hostname);
}

// Parâmetros no formato do Moodle: courseids[0]=1, options[0][name]=x.
function form(params: Record<string, unknown>, prefix = "", out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(params)) {
    const key = prefix ? `${prefix}[${k}]` : k;
    if (v && typeof v === "object") form(v as Record<string, unknown>, key, out);
    else out.append(key, String(v));
  }
  return out;
}

async function callSite<T>(site: string, token: string, fn: string, params: Record<string, unknown> = {}): Promise<T> {
  const r = await fetch(`${site}/webservice/rest/server.php?moodlewsrestformat=json&wsfunction=${fn}`, {
    method: "POST",
    body: form({ wstoken: token, ...params }),
  }).then((r) => r.json());
  if (r?.exception) throw new Error(r.errorcode === "invalidtoken" ? "sessão do Moodle expirou, conecte de novo" : r.message);
  return r as T;
}

// Dia de Brasília de um instante em segundos (prazo 23:59 continua no mesmo dia).
const day = (s: number) => localDay(new Date(s * 1000));

// Data e hora de Brasília no formato que o Obsidian lê como data-hora ("2026-10-24T23:59").
const at = (s: number) => s ? new Date(s * 1000).toLocaleString("sv-SE", { timeZone: "America/Sao_Paulo" }).slice(0, 16).replace(" ", "T") : null;

// opens: quando libera; closes: prazo; cutoff: até quando ainda aceita atrasada (só tarefa, se for depois do prazo).
export type MoodleItem = { id: string; course: string; name: string; due: string; done: boolean; grade: string | null; opens?: string | null; closes?: string | null; cutoff?: string | null };

// Atividades com prazo (tarefas e questionários) de todas as matérias dos sites conectados, com entrega e nota.
export async function fetchMoodle(auths = moodleAuth()): Promise<MoodleItem[]> {
  if (!auths) throw new Error("Moodle não conectado");
  return (await Promise.all(auths.map(fetchSite))).flat();
}

async function fetchSite({ site, token, userid }: Auth): Promise<MoodleItem[]> {
  const call = <T,>(fn: string, params: Record<string, unknown> = {}) => callSite<T>(site, token, fn, params);
  // O id leva o site: o mesmo número de atividade existe nos dois Moodles.
  const host = new URL(site).hostname.split(".")[0];
  // Só o semestre atual: o Moodle devolve as matérias de todos os semestres.
  const courses = (await call<{ id: number; fullname: string; enddate?: number }[]>("core_enrol_get_users_courses", { userid }))
    .filter((c) => !c.enddate || c.enddate * 1000 > Date.now() - 30 * 864e5);
  const name = new Map(courses.map((c) => [c.id, c.fullname]));
  const courseids = courses.map((c) => c.id);

  const grades = new Map<string, string>();
  for (const courseid of courseids) {
    const g = await call<{ usergrades: { gradeitems: { itemmodule: string | null; iteminstance: number; graderaw: number | null; gradeformatted: string }[] }[] }>("gradereport_user_get_grade_items", { courseid, userid }).catch(() => null);
    for (const i of g?.usergrades[0]?.gradeitems ?? [])
      if (i.itemmodule && i.graderaw != null) grades.set(`${host}:${i.itemmodule}:${i.iteminstance}`, i.gradeformatted);
  }

  const items: MoodleItem[] = [];
  const a = await call<{ courses: { id: number; assignments: { id: number; name: string; duedate: number; allowsubmissionsfromdate: number; cutoffdate: number }[] }[] }>("mod_assign_get_assignments", { courseids });
  for (const c of a.courses) for (const x of c.assignments) {
    if (!x.duedate) continue;
    const s = await call<{ lastattempt?: { submission?: { status: string } } }>("mod_assign_get_submission_status", { assignid: x.id }).catch(() => null);
    const id = `${host}:assign:${x.id}`;
    items.push({ id, course: name.get(c.id)!, name: x.name, due: day(x.duedate), done: s?.lastattempt?.submission?.status === "submitted", grade: grades.get(id) ?? null,
      opens: at(x.allowsubmissionsfromdate), closes: at(x.duedate), cutoff: x.cutoffdate > x.duedate ? at(x.cutoffdate) : null });
  }
  const q = await call<{ quizzes: { id: number; course: number; name: string; timeopen: number; timeclose: number }[] }>("mod_quiz_get_quizzes_by_courses", { courseids });
  for (const x of q.quizzes) {
    if (!x.timeclose) continue;
    const t = await call<{ attempts: { state: string }[] }>("mod_quiz_get_user_attempts", { quizid: x.id, status: "finished" }).catch(() => null);
    const id = `${host}:quiz:${x.id}`;
    items.push({ id, course: name.get(x.course)!, name: x.name, due: day(x.timeclose), done: !!t?.attempts.length, grade: grades.get(id) ?? null,
      opens: at(x.timeopen), closes: at(x.timeclose) });
  }
  return items;
}
