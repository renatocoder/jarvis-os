import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import { create, link, notes, setField } from "./vault.ts";
import { fetchMoodle, type MoodleItem } from "./moodle.ts";
import { avisoPrazoMoodle, JANELA_PRAZO_MOODLE_H } from "./avisos-gatilhos.ts";
import { avisar } from "./avisos.ts";

// Faculdade: o Moodle vira tarefas no vault. O sync só mexe nos campos dele, nunca no corpo da nota,
// e tarefa "feita" (por ele ou pelo usuário) continua feita.

const norm = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

// "ÁLGEBRA LINEAR E GEOMETRIA ANALÍTICA - 2026/2" → "Álgebra Linear": palavras do vault presentes no nome do Moodle
// (por começo, "estrutura" casa com "estruturas"). ponytail: heurística de palavras; se errar, mapear à mão no frontmatter.
export function matchCourse(moodleName: string, vault: string[]) {
  const words = norm(moodleName).split(/\W+/);
  let best: [string | null, number] = [null, 0];
  for (const v of vault) {
    const ws = norm(v).split(/\W+/).filter((w) => w.length > 2);
    const score = ws.filter((w) => words.some((m) => m.startsWith(w) || (w.startsWith(m) && m.length > 3))).length / ws.length;
    if (score > best[1]) best = [v, score];
  }
  return best[1] >= 0.6 ? best[0] : null;
}

export function applyMoodle(items: MoodleItem[]) {
  const courses = notes("facul/materias").map((n) => n.name);
  const tasks = notes("tarefas");
  let created = 0, updated = 0;
  for (const it of items) {
    const course = matchCourse(it.course, courses);
    // Já importada, ou a tarefa manual da mesma matéria com o mesmo prazo (ex.: "AED — MP1" que ele criou antes).
    const t = tasks.find((n) => n.data.moodle_id === it.id)
      ?? tasks.find((n) => !n.data.moodle_id && n.data.prazo === it.due && course && link(n.data.materia) === course);
    const manual = t?.data.prazo_manual === "true";
    const fields: Record<string, string> = { ...(manual ? {} : { prazo: it.due }), prazo_moodle: it.due, fonte: "moodle", moodle_id: it.id };
    // Prazo ajustado à mão: avisa se o Moodle mudou depois do último valor visto; a flag fica até ele aceitar ou editar.
    if (manual && t?.data.prazo_moodle && t.data.prazo_moodle !== it.due) fields.moodle_mudou = "true";
    if (course) fields.materia = `"[[${course}]]"`;
    if (it.grade) fields.nota = `"${it.grade}"`;
    if (it.opens) fields.abre = it.opens;
    if (it.closes) fields.fecha = it.closes;
    if (it.cutoff) fields.aceita_ate = it.cutoff;
    if (t) {
      for (const [k, v] of Object.entries(fields)) if (t.data[k] !== v.replace(/^"(.*)"$/, "$1")) setField(t.file, k, v);
      if (it.done && t.data.status !== "feita") setField(t.file, "status", "feita");
      t.data.moodle_id = it.id;
      updated++;
    } else {
      const title = tasks.some((n) => n.name === it.name) ? `${it.name} (${course ?? it.course})` : it.name;
      const file = create("tarefas", title, "modelos/Tarefa.md", { ...fields, status: it.done ? "feita" : "aberta" });
      tasks.push({ file, name: title, data: { moodle_id: it.id }, body: "" });
      created++;
    }
  }
  return { created, updated };
}

// Estado do último sync (data/, fora do git): a linha de status da tela Faculdade lê daqui.
const STATUS = path.join(process.cwd(), "data", "facul.json");
type Sync = { okAt?: string; error?: string; at: string };
type Status = { moodle?: Sync; ea?: Sync };
export const faculStatus = (): Status => (existsSync(STATUS) ? JSON.parse(readFileSync(STATUS, "utf8")) : {});
export function saveStatus(s: Status) {
  mkdirSync(path.dirname(STATUS), { recursive: true });
  writeFileSync(STATUS, JSON.stringify(s), { mode: 0o600 });
}

// Se o Moodle falhar, o vault fica intocado e o status guarda o erro e a hora do último sucesso.
export async function syncMoodle() {
  const s = faculStatus();
  const at = new Date().toISOString();
  try {
    const items = await fetchMoodle();
    const r = applyMoodle(items);
    for (const item of items) {
      const aviso = avisoPrazoMoodle(item);
      if (aviso) avisar(aviso, { janelaH: JANELA_PRAZO_MOODLE_H });
    }
    s.moodle = { okAt: at, at };
    return r;
  } catch (e) {
    s.moodle = { okAt: s.moodle?.okAt, error: e instanceof Error ? e.message : String(e), at };
    throw e;
  } finally {
    saveStatus(s);
  }
}
