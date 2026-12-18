"use server";
import { refresh } from "next/cache";
import { connectMoodle } from "@/lib/moodle.ts";
import { faculStatus, saveStatus, syncMoodle } from "@/lib/facul-sync.ts";
import { connectEA, syncEA } from "@/lib/espaco-aluno.ts";
import { isDate } from "@/lib/life.ts";
import { notes, setField, setFields } from "@/lib/vault.ts";
import { syncGoogle, googleConnected } from "@/lib/google.ts";

// A senha só passa por aqui para virar token; não é gravada nem registrada em log.
export async function connect(form: FormData) {
  try {
    await connectMoodle(String(form.get("user") ?? "").trim(), String(form.get("pass") ?? ""));
    await syncMoodle().catch(() => {});
  } catch (e) {
    const s = faculStatus();
    saveStatus({ ...s, moodle: { ...s.moodle, error: e instanceof Error ? e.message : String(e), at: new Date().toISOString() } });
  }
  refresh();
}

export async function syncNow() {
  await syncMoodle().catch(() => {});
  refresh();
}

// Abre a janela de login do Espaço Aluno no PC e espera ele entrar; depois já sincroniza.
export async function connectEspaco() {
  try {
    await connectEA();
    await syncEA().catch(() => {});
  } catch (e) {
    const s = faculStatus();
    saveStatus({ ...s, ea: { ...s.ea, error: e instanceof Error ? e.message : String(e), at: new Date().toISOString() } });
  }
  refresh();
}

export async function syncEspaco() {
  await syncEA().catch(() => {});
  refresh();
}

export async function changeDue(form: FormData) {
  const file = String(form.get("file") ?? "");
  const due = String(form.get("prazo") ?? "");
  const task = notes("tarefas").find((n) => n.file === file && n.data.status !== "feita" && !n.file.includes("feitas"));
  if (!task || (!task.data.materia && task.data.fonte !== "moodle" && task.data.area !== "facul") || !isDate(due)) return;
  setField(file, "prazo", due);
  setFields(file, { prazo_manual: "true", moodle_mudou: null });
  if (googleConnected()) syncGoogle().catch(() => {});
  refresh();
}

// Aceita o prazo novo do Moodle: volta a seguir o Moodle e apaga o aviso.
export async function acceptMoodle(form: FormData) {
  const file = String(form.get("file") ?? "");
  const task = notes("tarefas").find((n) => n.file === file);
  if (!task || !isDate(task.data.prazo_moodle ?? "")) return;
  setFields(file, { prazo: task.data.prazo_moodle, prazo_manual: null, moodle_mudou: null });
  if (googleConnected()) syncGoogle().catch(() => {});
  refresh();
}
