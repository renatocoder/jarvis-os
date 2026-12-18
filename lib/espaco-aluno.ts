import { existsSync, readdirSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { create, notes, setField } from "./vault.ts";
import { faculStatus, matchCourse, saveStatus } from "./facul-sync.ts";

// Portal do Aluno (portal.universidade.edu.br): o login tem reCAPTCHA, então quem entra é o Usuário numa janela do Chromium.
// O Jarvis guarda só o cookie da sessão (data/ea.json, 0600) e lê as mesmas chamadas que o site faz. Só leitura.
const SITE = process.env.JARVIS_PORTAL_ALUNO_URL ?? "https://portal.universidade.edu.br";
const FILE = path.join(process.cwd(), "data", "ea.json");
const UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36";

export type Boleto = { id: string; due: string; month: string; value: string; barcode: string };
type State = { cookie?: string; boletos?: Boleto[] };
export const eaState = (): State => (existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : {});
function save(s: State) {
  mkdirSync(path.dirname(FILE), { recursive: true });
  writeFileSync(FILE, JSON.stringify(s), { mode: 0o600 });
}
export const eaConnected = () => !!eaState().cookie;

// Chromium que o Playwright já baixou (o mais novo), ou EA_CHROME no .env.local.
function chrome() {
  if (process.env.EA_CHROME) return process.env.EA_CHROME;
  const base = path.join(homedir(), ".cache", "ms-playwright");
  const dir = existsSync(base) ? readdirSync(base).filter((d) => /^chromium-\d+$/.test(d)).sort((a, b) => Number(b.slice(9)) - Number(a.slice(9)))[0] : null;
  if (!dir) throw new Error("Chromium não encontrado (defina EA_CHROME)");
  return path.join(base, dir, "chrome-linux64", "chrome");
}

// Abre a janela de login no PC e espera ele entrar (até 5 min). A senha fica só na janela.
export async function connectEA() {
  const { chromium } = await import("playwright-core");
  const browser = await chromium.launch({ headless: false, executablePath: chrome() });
  try {
    const ctx = await browser.newContext({ userAgent: UA });
    const page = await ctx.newPage();
    await page.goto(SITE);
    await page.waitForURL(/\/Painel/i, { timeout: 5 * 60_000 });
    const cookie = (await ctx.cookies(SITE)).map((c) => `${c.name}=${c.value}`).join("; ");
    save({ ...eaState(), cookie });
  } finally {
    await browser.close();
  }
}

async function get(p: string, cookie: string) {
  const r = await fetch(SITE + p, { headers: { Cookie: cookie, "User-Agent": UA, "X-Requested-With": "XMLHttpRequest" }, redirect: "manual" });
  // Sessão vencida: o site redireciona pro login.
  if (r.status >= 300 && r.status < 400) throw new Error("sessão do Espaço Aluno expirou, conecte de novo");
  if (!r.ok) throw new Error(`Espaço Aluno ${r.status} em ${p}`);
  return r.text();
}

// ---- Leitura das páginas (puro, testado em espaco-aluno.test.ts) ----

const ENT: Record<string, string> = { amp: "&", nbsp: " ", quot: '"', lt: "<", gt: ">" };
const decode = (s: string) => s.replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n))).replace(/&(\w+);/g, (m, n) => ENT[n] ?? m);
const strip = (s: string) => decode(s.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
// O "me" da URL da disciplina identifica a matéria nas três páginas.
const meOf = (url: string) => /[?&]me=([^&"]+)/.exec(decode(url))?.[1] ?? "";

// Sala: next = a bolinha do Espaço Aluno (icProxima), a sala da próxima aula; sem marcação quando a da semana já passou.
export type Room = { name: string; place: string; next: boolean };
export type Grade = { me: string; name: string; slots: { day: string; from: string; to: string }[]; rooms: Room[]; limit: number };
export function parseGrade(json: string): Grade[] {
  const by = new Map<string, Grade>();
  for (const d of JSON.parse(json).DiasAula ?? []) for (const h of d.HorariosAula ?? []) {
    if (h.IcHorarioLivre || !h.NmDisciplina) continue;
    const me = meOf(h.UrlDisciplina ?? "") || h.NmDisciplina;
    const g: Grade = by.get(me) ?? { me, name: h.NmDisciplina.trim(), slots: [], rooms: [], limit: Number(h.nuLimiteFaltas) || 0 };
    const [from, to] = String(h.DeHorario).split(/\s*às\s*/);
    g.slots.push({ day: d.DeDia, from, to });
    for (const e of h.EspacoFisico ?? []) {
      const name = e.nmEspacoFisico.trim();
      const r = g.rooms.find((x) => x.name === name)
        ?? g.rooms[g.rooms.push({ name, place: [e.nmBloco, e.nmAndar].filter(Boolean).map((x: string) => x.trim()).join(" · "), next: false }) - 1];
      r.next ||= !!e.icProxima;
    }
    by.set(me, g);
  }
  return [...by.values()];
}

// "Qua 08:00–10:50" (blocos seguidos do mesmo dia viram um); vários dias separados por ", ".
export const horario = (g: Grade) =>
  [...new Set(g.slots.map((s) => s.day))].map((day) => {
    const ss = g.slots.filter((s) => s.day === day);
    return `${day} ${ss.map((s) => s.from).sort()[0]}–${ss.map((s) => s.to).sort().at(-1)}`;
  }).join(", ");

export type Faltas = { me: string; url: string; faltas: number; mencoes: string[]; final: string | null };
export function parseFaltas(html: string): Faltas[] {
  return [...html.matchAll(/data-url-disciplina="([^"]+)"([\s\S]*?)<\/tr>/g)].map(([, url, row]) => {
    const td = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => strip(m[1]));
    const menc = (td[2] ?? "").split(" ").filter((x) => /^[A-Z]{2}$/.test(x));
    return { me: meOf(url), url: decode(url), faltas: Number(td[1]) || 0, mencoes: menc, final: /^[A-Z]{2}$/.test(td[3] ?? "") ? td[3] : null };
  });
}

export function parseDisciplina(html: string) {
  return {
    name: strip(/glyphicon-blackboard[^>]*><\/span>[\s\S]*?<b>([\s\S]*?)<\/b>/.exec(html)?.[1] ?? ""),
    teacher: strip(/Prof\.(?:&nbsp;|\s)*([^<]+)</.exec(html)?.[1] ?? ""),
    limit: Number(/\((\d+) faltas\)/.exec(html)?.[1]) || 0,
  };
}

// A resposta parece mesmo a lista de mensalidades (com boleto ou dizendo que não há)? Se o portal mudar o HTML,
// a lista vem vazia e o Jarvis não pode concluir que tudo foi pago.
export const looksLikeBoletos = (html: string) => /financeiro-grid|Vencimento:/.test(html) || /nenhum|não (há|possui)|sem (faturas|mensalidades|débitos)/i.test(html);

export function parseBoletos(html: string, ra: string): Boleto[] {
  const out = new Map<string, Boleto>();
  const re = /badge[^>]*>\s*Pendente\s*<\/span>[\s\S]*?Vencimento:<\/strong>(?:&nbsp;|\s)*<label[^>]*>(\d\d)\/(\d\d)\/(\d{4})<\/label>[\s\S]*?Mês:<\/strong>(?:&nbsp;|\s)*<span>([^<]+)<\/span>[\s\S]*?Valor:<\/strong>(?:&nbsp;|\s)*<label[^>]*>([^<]+)<\/label>[\s\S]*?data-clipboard-text="([^"]*)"/g;
  for (const m of html.matchAll(re)) {
    const due = `${m[3]}-${m[2]}-${m[1]}`;
    out.set(due, { id: `boleto:${ra}:${due}`, due, month: decode(m[4]).trim(), value: decode(m[5]).trim(), barcode: m[6] });
  }
  return [...out.values()];
}

// ---- Sync ----

export async function fetchEA(cookie = eaState().cookie) {
  if (!cookie) throw new Error("Espaço Aluno não conectado");
  const grade = parseGrade(await get("/GradeHoraria/GetGradeHoraria", cookie));
  const faltas = parseFaltas(await get("/Painel/FaltasMencoes/Get", cookie));
  // A página da matéria dá nome, professor e limite (a EAD não está na grade).
  const subjects = [];
  for (const f of faltas) subjects.push({ ...f, ...parseDisciplina(await get(f.url, cookie)), grade: grade.find((g) => g.me === f.me) ?? null });
  const painel = await get("/Financeiro/Faturas/Painel", cookie);
  const ras = [...new Set([...painel.matchAll(/Painel\?p=([\w-]+)/g), ...painel.matchAll(/eaFinanceiroContextoRa\s*=\s*'([\w-]+)'/g)].map((m) => m[1]))];
  // Sem RA não dá pra saber os boletos; seguir daria "nenhum pendente" e marcaria os abertos como pagos.
  if (!ras.length) throw new Error("não achei o RA financeiro na página do Espaço Aluno");
  const boletos: Boleto[] = [];
  let sure = true;
  for (const ra of ras) {
    // O site só responde os boletos do RA "selecionado" (senão dá 409): abrir a aba dele antes, como o clique faz.
    await get(`/Financeiro/Faturas/Painel?p=${ra}`, cookie);
    const html = await get(`/Faturas/ObterMensalidadeEmAberto?cf=${ra}`, cookie);
    sure &&= looksLikeBoletos(html);
    boletos.push(...parseBoletos(html, ra));
  }
  // sure = dá pra dizer que o boleto que sumiu foi pago (página reconhecida em todos os RAs).
  return { subjects, boletos, sure };
}

// Matérias do vault ganham professor, horário, sala, faltas e menções; boleto pendente vira tarefa com prazo
// (assim aparece no calendário e no Google). Boleto que sumiu da lista foi pago: a tarefa fica feita.
export function applyEA({ subjects, boletos, sure = false }: Awaited<ReturnType<typeof fetchEA>>) {
  const vault = notes("facul/materias");
  let updated = 0;
  for (const s of subjects) {
    const name = matchCourse(s.grade?.name ?? s.name, vault.map((n) => n.name));
    const n = vault.find((v) => v.name === name);
    if (!n) continue;
    const fields: Record<string, string> = {
      professor: s.teacher, faltas: String(s.faltas), limite_faltas: String(s.grade?.limit || s.limit || ""),
      mencoes: s.mencoes.join(", "), mencao_final: s.final ?? "",
    };
    if (s.grade) {
      const next = s.grade.rooms.find((r) => r.next);
      Object.assign(fields, { horario: horario(s.grade), sala: s.grade.rooms.map((r) => r.name).join(" / "),
        sala_proxima: next ? [next.name, next.place].filter(Boolean).join(" · ") : "" });
    }
    let changed = false;
    // sala_proxima pode ficar vazia (a aula da semana já passou e o site ainda não marcou a próxima); o resto só preenche.
    for (const [k, v] of Object.entries(fields)) if ((v || k === "sala_proxima") && (n.data[k] ?? "") !== v) {
      setField(n.file, k, /[:#,]/.test(v) ? `"${v}"` : v); changed = true;
    }
    if (changed) updated++;
  }
  const tasks = notes("tarefas");
  let created = 0;
  for (const b of boletos) {
    if (tasks.some((t) => t.data.ea_id === b.id)) continue;
    create("tarefas", `Pagar mensalidade Faculdade — ${b.month} ${b.due.slice(0, 4)}`, "modelos/Tarefa.md",
      { prazo: b.due, fonte: "ea", ea_id: b.id, valor: `"${b.value}"`, status: "aberta" });
    created++;
  }
  if (sure) for (const t of tasks) if (t.data.ea_id?.startsWith("boleto:") && t.data.status !== "feita" && !boletos.some((b) => b.id === t.data.ea_id)) setField(t.file, "status", "feita");
  save({ ...eaState(), boletos });
  return { updated, created, boletos: boletos.length };
}

export async function syncEA() {
  const s = faculStatus();
  const at = new Date().toISOString();
  try {
    const r = applyEA(await fetchEA());
    s.ea = { okAt: at, at };
    return r;
  } catch (e) {
    s.ea = { okAt: s.ea?.okAt, error: e instanceof Error ? e.message : String(e), at };
    throw e;
  } finally {
    saveStatus(s);
  }
}
