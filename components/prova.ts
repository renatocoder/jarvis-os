import { ehProva, provasAbertas, type Task } from "../lib/life.ts";

export function chipInfo(t: Task, locale = "pt-BR"): { selo: "Prova" | null; dataComDia: string | null; mostraCirculo: boolean } {
  const prova = ehProva(t);
  const dataComDia = prova && t.due
    ? new Date(`${t.due}T12:00:00`).toLocaleDateString(locale, { weekday: "short", day: "2-digit", month: "2-digit" }).replace(".", "")
    : null;
  return { selo: prova ? "Prova" : null, dataComDia, mostraCirculo: !prova };
}

export function calendarTasks(ts: Task[], hoje: string): Task[] {
  return [...ts.filter((t) => !ehProva(t) && t.due), ...provasAbertas(ts, hoje).filter((t) => t.due)];
}
