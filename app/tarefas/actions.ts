"use server";
import { refresh } from "next/cache";
import path from "node:path";
import { create, setField, tidyTasks } from "@/lib/vault.ts";
import { googleConnected, syncGoogle } from "@/lib/google.ts";
import { isDate } from "@/lib/life.ts";
import { apagarAgendaDesktop } from "@/lib/desktop-agenda.ts";

// Só mexe em nota dentro de tarefas/ (normaliza antes, pra "tarefas/../x" não passar).
const own = (file: string) => {
  const f = path.posix.normalize(file);
  if (!f.startsWith("tarefas/") || !f.endsWith(".md")) throw new Error("nota fora de tarefas/");
  return f;
};

export async function setDone(form: FormData) {
  setField(own(String(form.get("file"))), "status", form.get("done") === "1" ? "feita" : "aberta");
  tidyTasks();
  pushGoogle();
  refresh();
}

// Apagar: mesma regra do desktop (remove a nota e o lembrete no Google; tarefa do Moodle só conclui).
export async function apagarTask(form: FormData) {
  await apagarAgendaDesktop({ tipo: "tarefa", file: own(String(form.get("file"))) }).catch(() => {});
  refresh();
}

// Tarefa arrastada para outro dia (ou data escolhida no celular): muda o prazo e avisa o Google.
export async function setDue(file: string, date: string) {
  if (!isDate(date)) throw new Error("data inválida");
  setField(own(String(file)), "prazo", date);
  pushGoogle();
  refresh();
}

export async function addTask(form: FormData) {
  const title = String(form.get("title") ?? "").trim();
  if (!title) return;
  const due = String(form.get("due") ?? "");
  const course = String(form.get("course") ?? "");
  const time = String(form.get("time") ?? "");
  create("tarefas", title, "modelos/Tarefa.md", {
    prazo: /^\d{4}-\d{2}-\d{2}$/.test(due) ? due : "",
    hora: /^\d{2}:\d{2}$/.test(time) && /^\d{4}-\d{2}-\d{2}$/.test(due) ? time : "",
    materia: course ? `"[[${course}]]"` : "",
    area: form.get("area") === "trabalho" ? "trabalho" : "",
  });
  tidyTasks();
  pushGoogle();
  refresh();
}

// Marcou ou criou aqui: manda pro Google na hora, sem esperar o sync de 15 min (e sem travar a tela).
const pushGoogle = () => { if (googleConnected()) syncGoogle().catch(() => {}); };

export async function syncGoogleNow() {
  await syncGoogle().catch(() => {});
  refresh();
}
