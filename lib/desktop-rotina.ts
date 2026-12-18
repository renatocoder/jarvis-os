import { routine, routineFile, tasks, today, nowHM } from "./life.ts";
import { ensureDay, habits, isHabit } from "./saude.ts";
import { notes, setField, tidyTasks, toggleCheck } from "./vault.ts";
import { ensureRoutine } from "./rotina.ts";

// A tela desktop usa as mesmas fontes e regras do Hoje, sem gravar pelo Python.
export function rotinaDesktop() {
  const date = today();
  const rotina = routine(date);
  const ns = notes("tarefas");
  return {
    date, now: nowHM(), rotina, temRotina: rotina !== null, habitos: habits(date),
    tarefas: tasks().filter((t) => t.due === date).map(({ file, name, time, done, course, area }) => {
      const nota = ns.find((n) => n.file === file);
      return { file, name, time, done, course, area, descricao: nota?.data.descricao ?? "", moodle: !!nota?.data.moodle_id };
    }),
  };
}

export class ErroRotina extends Error {
  status: 400 | 409;
  constructor(message: string, status: 400 | 409) { super(message); this.status = status; }
}

// Estado desejado, nunca um toggle cego: repetir o mesmo pedido não desfaz o check.
export function marcarRotinaDesktop(j: Record<string, unknown>) {
  if (j.date !== today()) throw new ErroRotina("O dia mudou. Atualize a rotina.", 409);
  if (j.acao === "gerar") { ensureRoutine(j.date as string, true); return; }
  if (typeof j.done !== "boolean") throw new ErroRotina("Estado inválido.", 400);
  if (j.tipo === "rotina") {
    if (!Number.isInteger(j.line) || typeof j.start !== "string" || typeof j.text !== "string")
      throw new ErroRotina("Bloco inválido.", 400);
    const b = routine(j.date as string)?.find((b) => b.line === j.line);
    if (!b || b.start !== j.start || b.end !== j.end || b.text !== j.text || b.tag !== j.tag)
      throw new ErroRotina("A rotina mudou. Atualize antes de marcar.", 409);
    if (b.done !== j.done) toggleCheck(routineFile(j.date as string), b.line);
  } else if (j.tipo === "habito") {
    if (typeof j.key !== "string" || !isHabit(j.key)) throw new ErroRotina("Hábito inválido.", 400);
    const h = habits(j.date as string).find((h) => h.key === j.key)!;
    if (h.auto && !j.done) throw new ErroRotina("Hábito confirmado pela rotina ou pelo relógio.", 409);
    if (h.done !== j.done) setField(ensureDay(j.date as string), j.key, String(j.done));
  } else if (j.tipo === "tarefa") {
    const t = tasks().find((t) => t.file === j.file && t.due === j.date);
    if (!t) throw new ErroRotina("A tarefa mudou. Atualize antes de marcar.", 409);
    if (t.done !== j.done) {
      setField(t.file, "status", j.done ? "feita" : "aberta");
      tidyTasks();
    }
  } else throw new ErroRotina("Tipo inválido.", 400);
}
