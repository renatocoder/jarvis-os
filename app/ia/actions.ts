"use server";
import { refresh } from "next/cache";
import { clearNotice, flowCli, flowTasks, projects, setNotice, startFlow, stopAll, validarPedidoFlow } from "@/lib/ia.ts";

// O PIN já protege tudo pelo proxy.ts; aqui só valida o formato antes de chamar a CLI.
const ID = /^t\d{10}(?:-[0-9a-f]{8})?$/, SHA = /^[0-9a-f]{7,40}$/;

export async function approve(form: FormData) {
  clearNotice();
  const id = String(form.get("id")), sha = String(form.get("sha"));
  if (!ID.test(id) || !SHA.test(sha)) throw new Error("tarefa inválida");
  setNotice(await flowCli("aprovar", id, sha)); // main andou -> a CLI rebaseia e o aviso diz para aprovar de novo
  refresh();
}
export async function reject(form: FormData) {
  clearNotice();
  const id = String(form.get("id"));
  if (!ID.test(id)) throw new Error("tarefa inválida");
  setNotice(await flowCli("recusar", id));
  refresh();
}
export async function editTask(form: FormData) {
  clearNotice();
  const id = String(form.get("id"));
  const pedido = String(form.get("pedido") ?? "").trim().slice(0, 1500);
  if (!pedido) return;
  if (!ID.test(id) || pedido.length < 5) throw new Error("tarefa inválida");
  const task = flowTasks().find((t) => t.id === id);
  if (!task) throw new Error("tarefa não encontrada");
  const projeto = task.projeto ?? "jarvis";
  validarPedidoFlow(pedido, task.nivel, task.dev, projeto, projects()); // antes de descartar a tarefa atual
  await flowCli("recusar", id);
  const r = await startFlow(pedido, task.nivel, task.dev, projeto);
  setNotice(r.encaminhado ? `Encaminhei ao Flow (${r.id}).` : `Não consegui iniciar o Flow (${r.id}).`);
  refresh();
}
export async function create(form: FormData) {
  clearNotice();
  const pedido = String(form.get("pedido") ?? "").trim().slice(0, 1500);
  const nivel = String(form.get("nivel")), dev = String(form.get("dev")), projeto = String(form.get("projeto"));
  validarPedidoFlow(pedido, nivel, dev, projeto, projects());
  const r = await startFlow(pedido, nivel, dev, projeto);
  setNotice(r.encaminhado ? `Encaminhei ao Flow (${projeto}, ${r.id}). Acompanhe a execução aqui.` : `Não consegui iniciar o Flow (${r.id}).`);
  refresh();
}
export async function stopEverything() {
  clearNotice();
  stopAll();
  refresh();
}
