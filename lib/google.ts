import { chmodSync, existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { create, notes, setField, type Note } from "./vault.ts";
import { localDay } from "./format.ts";

// Google em duas vias: tarefas com prazo viram Google Tasks (lista "Jarvis", aparecem com check na Agenda),
// concluir de um lado conclui do outro; os eventos da Agenda descem só pra leitura no calendário do Jarvis.
// Chave OAuth (tipo "App para computador") em .env.local; tokens em data/google.json (0600).
const FILE = path.join(process.cwd(), "data", "google.json");
// calendar.readonly lista as agendas; calendar.events cria/edita/apaga eventos (pedido depois: quem conectou antes reconecta).
// gmail.modify (ler + rótulos/lixeira: lida, arquivar, estrela) + gmail.send: tela de Email (quem conectou antes reconecta).
const SCOPES = ["https://www.googleapis.com/auth/tasks", "https://www.googleapis.com/auth/calendar.readonly", "https://www.googleapis.com/auth/calendar.events",
  "https://www.googleapis.com/auth/gmail.modify", "https://www.googleapis.com/auth/gmail.send"];
const WRITE = "https://www.googleapis.com/auth/calendar.events";
const MAIL = ["https://www.googleapis.com/auth/gmail.modify", "https://www.googleapis.com/auth/gmail.send"];
const TZ = "America/Sao_Paulo";

type Snap = { done: boolean; due: string | null; title: string };
// cal/eid: agenda e id no Google (pra editar). Dia inteiro guarda o período real (from/to, "to" exclusivo como no Google).
export type GEvent = { id: string; title: string; day: string; start: string | null; end: string | null; cal?: string; eid?: string; from?: string; to?: string; description?: string };
// Não lidas da caixa de entrada (só remetente, assunto e trecho), pra o chat saber sem ir ao Gmail a cada pergunta.
export type MailLine = { id: string; from: string; subject: string; snippet: string };
type State = {
  mail?: MailLine[];
  refresh?: string; access?: string; expires?: number; list?: string; scope?: string;
  last?: Record<string, Snap>; events?: GEvent[]; okAt?: string; error?: string; at?: string;
};

export const googleState = (): State => (existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : {});
function save(s: State) {
  mkdirSync(path.dirname(FILE), { recursive: true });
  writeFileSync(FILE, JSON.stringify(s), { mode: 0o600 });
  chmodSync(FILE, 0o600); // o mode só vale na criação
}
export const googleReady = () => !!(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET);
export const googleConnected = () => !!googleState().refresh;
export const googleCanWrite = () => !!googleState().scope?.split(" ").includes(WRITE);
export const googleCanMail = () => { const sc = googleState().scope?.split(" ") ?? []; return MAIL.every((m) => sc.includes(m)); };
export function setMail(mail: MailLine[]) { save({ ...googleState(), mail }); }

export const redirectUri = (port: string) => `http://127.0.0.1:${port || 80}/api/google/callback`;

export const authUrl = (redirect: string, state: string) =>
  `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID!, redirect_uri: redirect, response_type: "code",
    scope: SCOPES.join(" "), access_type: "offline", prompt: "consent", state,
  })}`;

async function token(params: Record<string, string>) {
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    body: new URLSearchParams({ client_id: process.env.GOOGLE_CLIENT_ID!, client_secret: process.env.GOOGLE_CLIENT_SECRET!, ...params }),
  }).then((r) => r.json());
  if (!r.access_token) throw new Error(r.error === "invalid_grant" ? "acesso ao Google expirou, conecte de novo" : r.error_description ?? r.error ?? "Google recusou");
  return r as { access_token: string; expires_in: number; refresh_token?: string; scope?: string };
}

export async function connectGoogle(code: string, redirect: string) {
  const t = await token({ code, redirect_uri: redirect, grant_type: "authorization_code" });
  if (!t.refresh_token) throw new Error("o Google não devolveu o refresh token; tente conectar de novo");
  save({ ...googleState(), refresh: t.refresh_token, access: t.access_token, expires: Date.now() + t.expires_in * 1000, scope: t.scope, error: undefined });
}

async function access(s: State) {
  if (!s.refresh) throw new Error("Google não conectado");
  if (s.access && (s.expires ?? 0) > Date.now() + 60_000) return s.access;
  const t = await token({ refresh_token: s.refresh, grant_type: "refresh_token" });
  Object.assign(s, { access: t.access_token, expires: Date.now() + t.expires_in * 1000 });
  return t.access_token;
}

async function api<T>(s: State, url: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const r = await fetch(url, {
    method: init.method ?? "GET",
    headers: { Authorization: `Bearer ${await access(s)}`, ...(init.body ? { "Content-Type": "application/json" } : {}) },
    body: init.body ? JSON.stringify(init.body) : undefined,
  });
  if (r.status === 204) return undefined as T;
  const j = await r.json();
  if (r.status === 403 && /quota/i.test(j.error?.message ?? "")) throw new Error("o Google limitou as consultas por minuto; espere um minuto e atualize");
  if (!r.ok) throw new Error(`Google ${r.status}: ${j.error?.message ?? "erro"}`);
  return j as T;
}

// Chamada autenticada pra outros módulos (Gmail): carrega o estado e grava de volta, pois o access token pode ter sido renovado.
export async function gapi<T>(url: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const s = googleState();
  try { return await api<T>(s, url, init); } finally { save({ ...googleState(), access: s.access, expires: s.expires }); }
}

// ---- Conciliação (pura, testada em google.test.ts) ----

export type GTask = { id: string; title: string; status: "needsAction" | "completed"; due?: string; notes?: string };
export type Op =
  | { kind: "pull"; file: string; key: "status" | "prazo"; value: string }
  | { kind: "push"; id: string; patch: Partial<GTask> }
  | { kind: "insert"; file: string; task: Omit<GTask, "id"> }
  | { kind: "note"; task: GTask }
  | { kind: "remove"; id: string }
  | { kind: "unlink"; file: string };

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const fromNote = (n: Note): Snap => ({ done: n.data.status === "feita", due: DAY.test(n.data.prazo ?? "") ? n.data.prazo : null, title: n.name });
const fromG = (g: GTask): Snap => ({ done: g.status === "completed", due: g.due?.slice(0, 10) ?? null, title: g.title });
const gPatch = (s: Snap): Partial<GTask> => ({ title: s.title, status: s.done ? "completed" : "needsAction", due: s.due ? `${s.due}T00:00:00.000Z` : undefined });

// Cada lado comparado com o último estado sincronizado: quem mudou ganha; se os dois mudaram, o Jarvis ganha.
// Título só desce do Jarvis (renomear a nota é coisa do Obsidian).
export function reconcile(ns: Note[], gs: GTask[], last: Record<string, Snap>) {
  const ops: Op[] = [];
  const next: Record<string, Snap> = {};
  const byId = new Map(gs.map((g) => [g.id, g]));
  const linked = new Set<string>();
  for (const n of ns) {
    const id = n.data.google_id;
    const J = fromNote(n);
    if (!id) {
      // Só sobe tarefa aberta com prazo (sem prazo não aparece na Agenda; feita antiga é só barulho).
      if (J.due && !J.done) ops.push({ kind: "insert", file: n.file, task: { ...gPatch(J), notes: n.data.materia ? n.data.materia.replace(/[[\]"]/g, "") : undefined } as GTask });
      continue;
    }
    if (id === "removida") continue;
    linked.add(id);
    const g = byId.get(id);
    if (!g) { ops.push({ kind: "unlink", file: n.file }); continue; } // apagada no Google: a nota fica, não sobe de novo
    const G = fromG(g), L = last[id] ?? J;
    const m: Snap = { ...J };
    for (const k of ["done", "due"] as const) if (G[k] !== L[k] && J[k] === L[k]) (m as Record<string, unknown>)[k] = G[k];
    if (m.done !== J.done) ops.push({ kind: "pull", file: n.file, key: "status", value: m.done ? "feita" : "aberta" });
    if (m.due !== J.due) ops.push({ kind: "pull", file: n.file, key: "prazo", value: m.due ?? "" });
    if (m.done !== G.done || m.due !== G.due || m.title !== G.title) ops.push({ kind: "push", id, patch: gPatch(m) });
    next[id] = m;
  }
  for (const g of gs) {
    if (linked.has(g.id)) continue;
    if (last[g.id]) ops.push({ kind: "remove", id: g.id }); // a nota foi apagada no Obsidian
    else if (g.status !== "completed") { ops.push({ kind: "note", task: g }); next[g.id] = fromG(g); } // criada no Google
  }
  return { ops, next };
}

// ---- Lembretes: tarefa aberta com prazo + hora vira evento curto com alarme (popup na hora) no Google Agenda ----
// O alarme fica no celular, então toca com o PC desligado. `evento_google` guarda o id; `evento_em` a assinatura
// "data hora título" já enviada (muda → atualiza; some a hora ou conclui → apaga).

const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
export type RemOp = { kind: "create" | "update" | "delete"; file: string; eid?: string; ev?: EventInput; sig?: string };

export function reminderOps(ns: Note[]): RemOp[] {
  const ops: RemOp[] = [];
  for (const n of ns) {
    const { prazo, hora, status, evento_google: eid } = n.data;
    const want = status !== "feita" && DAY.test(prazo ?? "") && HORA.test(hora ?? "") && hora! < "23:59";
    if (!want) { if (eid) ops.push({ kind: "delete", file: n.file, eid }); continue; }
    const sig = `${prazo} ${hora} ${n.name}`;
    if (eid && n.data.evento_em === sig) continue;
    const min = Number(hora!.slice(0, 2)) * 60 + Number(hora!.slice(3)) + 15;
    const end = min >= 1440 ? "23:59" : `${String(Math.floor(min / 60)).padStart(2, "0")}:${String(min % 60).padStart(2, "0")}`;
    ops.push({ kind: eid ? "update" : "create", file: n.file, eid, sig, ev: { title: n.name, date: prazo!, start: hora, end, allDay: false } });
  }
  return ops;
}

const alarm = { reminders: { useDefault: false, overrides: [{ method: "popup", minutes: 0 }] } };

async function syncReminders(s: State) {
  for (const op of reminderOps(notes("tarefas").filter((n) => n.data.tipo === "tarefa" || !n.data.tipo))) {
    try {
      if (op.kind === "delete") {
        try { await api(s, `${CAL}/calendars/primary/events/${op.eid}`, { method: "DELETE" }); }
        catch (e) { if (!/Google (404|410)/.test(String(e))) throw e; } // já apagado no Google
        setField(op.file, "evento_google", ""); setField(op.file, "evento_em", "");
        continue;
      }
      const body = { ...eventBody(op.ev!), ...alarm };
      const r = op.eid
        ? await api<{ id: string }>(s, `${CAL}/calendars/primary/events/${op.eid}`, { method: "PATCH", body })
        : await api<{ id: string }>(s, `${CAL}/calendars/primary/events`, { method: "POST", body });
      setField(op.file, "evento_google", r.id); setField(op.file, "evento_em", `"${op.sig}"`);
    } catch (e) { console.error("[lembrete] falhou:", op.file, (e as Error).message); }
  }
}

// ---- Sync ----

const TASKS = "https://tasks.googleapis.com/tasks/v1";
const CAL = "https://www.googleapis.com/calendar/v3";

async function listId(s: State) {
  if (s.list) return s.list;
  const ls = await api<{ items?: { id: string; title: string }[] }>(s, `${TASKS}/users/@me/lists`);
  s.list = ls.items?.find((l) => l.title === "Jarvis")?.id
    ?? (await api<{ id: string }>(s, `${TASKS}/users/@me/lists`, { method: "POST", body: { title: "Jarvis" } })).id;
  return s.list;
}

async function allTasks(s: State, list: string) {
  const out: GTask[] = [];
  let page: string | undefined;
  do {
    const r = await api<{ items?: GTask[]; nextPageToken?: string }>(s,
      `${TASKS}/lists/${list}/tasks?${new URLSearchParams({ showCompleted: "true", showHidden: "true", maxResults: "100", ...(page ? { pageToken: page } : {}) })}`);
    out.push(...(r.items ?? []));
    page = r.nextPageToken;
  } while (page);
  return out.filter((g) => g.title?.trim());
}

const local = (iso: string) => ({
  day: localDay(iso),
  hm: new Date(iso).toLocaleTimeString("pt-BR", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }),
});

// Eventos das agendas marcadas no Google, de 5 semanas atrás a 4 meses à frente. Evento de vários dias aparece em cada dia.
async function events(s: State): Promise<GEvent[]> {
  const cals = await api<{ items: { id: string; selected?: boolean }[] }>(s, `${CAL}/users/me/calendarList`);
  const timeMin = new Date(Date.now() - 35 * 864e5).toISOString(), timeMax = new Date(Date.now() + 120 * 864e5).toISOString();
  const out: GEvent[] = [];
  for (const c of cals.items.filter((c) => c.selected)) {
    type E = { id: string; summary?: string; description?: string; status?: string; start: { date?: string; dateTime?: string }; end: { date?: string; dateTime?: string } };
    const items: E[] = [];
    let page: string | undefined;
    do {
      const r = await api<{ items: E[]; nextPageToken?: string }>(s, `${CAL}/calendars/${encodeURIComponent(c.id)}/events?${new URLSearchParams({
        timeMin, timeMax, singleEvents: "true", orderBy: "startTime", maxResults: "500", ...(page ? { pageToken: page } : {}) })}`);
      items.push(...r.items);
      page = r.nextPageToken;
    } while (page);
    for (const e of items) {
      if (e.status === "cancelled") continue;
      const title = e.summary ?? "(sem título)";
      const description = e.description ? { description: e.description } : {};
      if (e.start.date) {
        for (let d = e.start.date; d < e.end.date!; d = new Date(Date.parse(`${d}T12:00:00Z`) + 864e5).toISOString().slice(0, 10))
          out.push({ id: `${e.id}:${d}`, title, day: d, start: null, end: null, cal: c.id, eid: e.id, from: e.start.date, to: e.end.date, ...description });
      } else {
        const a = local(e.start.dateTime!), b = local(e.end.dateTime!);
        out.push({ id: e.id, title, day: a.day, start: a.hm, end: b.day === a.day ? b.hm : "24:00", cal: c.id, eid: e.id, ...description });
      }
    }
  }
  return out;
}

// Um sync por vez no processo inteiro (clique na tela + intervalo do instrumentation, que vêm de bundles diferentes),
// senão duas rodadas veem a mesma tarefa sem google_id e criam duas no Google.
const g = globalThis as { __googleSync?: Promise<unknown> };
export function syncGoogle(): Promise<{ ops: number; events: number }> {
  const run = (g.__googleSync ?? Promise.resolve()).catch(() => {}).then(syncOnce);
  g.__googleSync = run;
  return run;
}

// Erro no Google: o vault fica como está e o status guarda o erro e a hora do último sucesso.
async function syncOnce() {
  const s = googleState();
  const at = new Date().toISOString();
  try {
    const list = await listId(s);
    const ns = notes("tarefas").filter((n) => n.data.tipo === "tarefa" || !n.data.tipo);
    const { ops, next } = reconcile(ns, await allTasks(s, list), s.last ?? {});
    const url = (id: string) => `${TASKS}/lists/${list}/tasks/${id}`;
    for (const op of ops) {
      if (op.kind === "pull") setField(op.file, op.key, op.value);
      else if (op.kind === "push") await api(s, url(op.id), { method: "PATCH", body: op.patch.status === "needsAction" ? { ...op.patch, completed: null } : op.patch });
      else if (op.kind === "remove") await api(s, url(op.id), { method: "DELETE" });
      else if (op.kind === "unlink") setField(op.file, "google_id", "removida");
      else if (op.kind === "insert") {
        const g = await api<GTask>(s, `${TASKS}/lists/${list}/tasks`, { method: "POST", body: op.task });
        setField(op.file, "google_id", g.id);
        next[g.id] = fromG(g);
      } else {
        const taken = new Set(ns.map((n) => n.name));
        const title = taken.has(op.task.title) ? `${op.task.title} (Google)` : op.task.title;
        create("tarefas", title, "modelos/Tarefa.md", { google_id: op.task.id, prazo: op.task.due?.slice(0, 10) ?? "", status: "aberta" });
      }
    }
    s.last = next;
    if (googleCanWrite()) await syncReminders(s);
    s.events = await events(s);
    Object.assign(s, { okAt: at, at, error: undefined });
    return { ops: ops.length, events: s.events.length };
  } catch (e) {
    Object.assign(s, { error: e instanceof Error ? e.message : String(e), at });
    throw e;
  } finally {
    save(s);
  }
}

// ---- Criar, editar e apagar eventos ----

export type EventInput = { title: string; date: string; start?: string; end?: string; allDay: boolean; description?: string };
const nextDay = (d: string) => new Date(Date.parse(`${d}T12:00:00Z`) + 864e5).toISOString().slice(0, 10);

// Corpo do evento no formato do Google (puro, testado). Edição manda só o que mudou: renomear um evento de vários
// dias não pode encurtar o período; mexer em data/hora reescreve início e fim.
export function eventBody(i: EventInput, before?: EventInput) {
  const body: Record<string, unknown> = {};
  if (!before || i.title !== before.title) body.summary = i.title;
  if (i.description !== undefined && i.description !== (before?.description ?? "")) body.description = i.description;
  const when = (x: EventInput) => (x.allDay ? `${x.date}` : `${x.date} ${x.start}-${x.end}`);
  if (!before || when(i) !== when(before)) {
    if (i.allDay) Object.assign(body, { start: { date: i.date }, end: { date: nextDay(i.date) } });
    else {
      if (!i.start || !i.end || i.end <= i.start) throw new Error("o fim tem que ser depois do começo");
      const at = (hm: string) => ({ dateTime: `${i.date}T${hm}:00`, timeZone: TZ });
      Object.assign(body, { start: at(i.start), end: at(i.end) });
    }
  }
  return body;
}

// Grava no Google e atualiza a cache de eventos na hora (a tela já mostra o evento novo).
export async function saveEvent(i: EventInput, edit?: { cal: string; eid: string; before: EventInput }) {
  const s = googleState();
  if (!googleCanWrite()) throw new Error("reconecte o Google para editar a agenda");
  if (!i.title.trim()) throw new Error("dê um título ao evento");
  const body = eventBody(i, edit?.before);
  if (edit) { if (Object.keys(body).length) await api(s, `${CAL}/calendars/${encodeURIComponent(edit.cal)}/events/${edit.eid}`, { method: "PATCH", body }); }
  else await api(s, `${CAL}/calendars/primary/events`, { method: "POST", body });
  s.events = await events(s);
  save(s);
}

export async function deleteEvent(cal: string, eid: string) {
  const s = googleState();
  if (!googleCanWrite()) throw new Error("reconecte o Google para editar a agenda");
  await api(s, `${CAL}/calendars/${encodeURIComponent(cal)}/events/${eid}`, { method: "DELETE" });
  s.events = await events(s);
  save(s);
}
