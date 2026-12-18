import path from "node:path";
import { addDays, isDate, nowHM, routine, tasks } from "./life.ts";
import { notes, remove, setField, setFields, tidyTasks } from "./vault.ts";
import { localDay } from "./format.ts";
import { deleteEvent, googleCanWrite, googleConnected, googleState, saveEvent, syncGoogle, type EventInput } from "./google.ts";
import { execute, prepare } from "./acoes.ts";
import { execucoes, UUID } from "./execucoes.ts";

export const MES = /^\d{4}-(0[1-9]|1[0-2])$/;

// O argumento opcional fixa o relógio nos testes; a leitura nunca sincroniza pela rede.
// `mes` (AAAA-MM) acrescenta a grade de 6 semanas (domingo a sábado) para a visão de calendário.
export function agendaDesktop(agora?: Date, mes?: string) {
  const date = localDay(agora);
  const now = agora ? agora.toLocaleTimeString("pt-BR", { timeZone: "America/Sao_Paulo", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }) : nowHM();
  const google = googleState();
  const ns = notes("tarefas");
  const moodle = new Set(ns.filter((n) => n.data.moodle_id).map((n) => n.file));
  const pendentes = tasks().filter((t) => !t.done && t.due)
    .map(({ file, name, due, time, area }) => {
      const descricao = ns.find((n) => n.file === file)?.data.descricao;
      return { file, name, due: due!, time, area, moodle: moodle.has(file), ...(descricao ? { descricao } : {}) };
    });
  type P = typeof pendentes[number];
  const atrasada = (t: P) => t.due < date || (t.due === date && !!t.time && t.time < now);
  const ordem = (a: P, b: P) =>
    a.due.localeCompare(b.due) || (a.time ?? "").localeCompare(b.time ?? "") || a.name.localeCompare(b.name);
  // `comAtrasadas`: a grade mensal mostra a tarefa atrasada no dia dela; a lista de 15 dias a deixa em "Atrasadas".
  const diaDe = (dia: string, comAtrasadas: boolean) => {
    const eventos = new Map<string, { id: string; title: string; start: string | null; end: string | null; cal?: string; eid?: string; description?: string }>();
    for (const ev of google.events ?? []) {
      // `to` é exclusivo, como no cache do Google. Ele já pode conter uma linha por dia.
      if (!(ev.from && ev.to ? ev.from <= dia && dia < ev.to : ev.day === dia)) continue;
      const idBase = ev.from && ev.to && ev.id.endsWith(":" + ev.day) ? ev.id.slice(0, -(ev.day.length + 1)) : ev.id;
      const key = JSON.stringify([ev.cal, ev.eid ?? idBase]);
      if (!eventos.has(key) || ev.day === dia)
        eventos.set(key, { id: ev.id, title: ev.title, start: ev.start, end: ev.end, cal: ev.cal, eid: ev.eid ?? idBase,
          ...(ev.description ? { description: ev.description } : {}) });
    }
    const rotina = routine(dia);
    return {
      date: dia, rotina, temRotina: rotina !== null,
      eventos: [...eventos.values()].sort((a, b) => (a.start ?? "").localeCompare(b.start ?? "") || a.title.localeCompare(b.title)),
      tarefas: pendentes.filter((t) => t.due === dia && (comAtrasadas || !atrasada(t))).sort(ordem),
    };
  };
  const dias = Array.from({ length: 15 }, (_, i) => diaDe(addDays(date, i), false));
  const conectado = googleConnected();
  let grade: { ym: string; dias: ReturnType<typeof diaDe>[] } | undefined;
  if (mes !== undefined) {
    if (!MES.test(mes)) throw new ErroAgenda("Mês inválido. Use AAAA-MM.", 400);
    const primeiro = `${mes}-01`;
    const inicio = addDays(primeiro, -new Date(`${primeiro}T12:00:00Z`).getUTCDay());
    grade = { ym: mes, dias: Array.from({ length: 42 }, (_, i) => diaDe(addDays(inicio, i), true)) };
  }
  return {
    date, now, conectado, escrita: conectado && googleCanWrite(),
    sincronizadoEm: google.okAt ?? null, erroGoogle: google.error ?? null,
    dias, atrasadas: pendentes.filter(atrasada).sort(ordem), ...(grade ? { mes: grade } : {}),
  };
}

export class ErroAgenda extends Error {
  status: 400 | 409 | 502;
  constructor(message: string, status: 400 | 409 | 502) { super(message); this.status = status; }
}

const HM = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
function dataAgenda(value: unknown): value is string {
  try { return typeof value === "string" && isDate(value); } catch { return false; }
}

// Mesma gravação do site: campos da nota e saveEvent (PATCH apenas das diferenças).
export async function editarAgendaDesktop(json: Record<string, unknown>) {
  if (json.tipo === "evento") {
    if (typeof json.cal !== "string" || !json.cal || typeof json.eid !== "string" || !/^[\w-]+$/.test(json.eid))
      throw new ErroAgenda("Evento inválido.", 400);
    const input = (j: Record<string, unknown>, anterior = false): EventInput => {
      if (typeof j.titulo !== "string" || !j.titulo.trim() || j.titulo.trim().length > 200 ||
          !dataAgenda(j.data) || typeof j.diaTodo !== "boolean" ||
          (!j.diaTodo && (typeof j.inicio !== "string" || !HM.test(j.inicio) || typeof j.fim !== "string" ||
            !(HM.test(j.fim) || (anterior && j.fim === "24:00")) || j.fim <= j.inicio)) ||
          (j.descricao !== undefined && (typeof j.descricao !== "string" || j.descricao.length > 2000)))
        throw new ErroAgenda("Título, data, horário ou descrição inválidos.", 400);
      return { title: j.titulo.trim(), date: j.data, start: j.inicio as string | undefined, end: j.fim as string | undefined,
        allDay: j.diaTodo, ...(typeof j.descricao === "string" ? { description: j.descricao } : {}) };
    };
    if (!json.antes || typeof json.antes !== "object" || Array.isArray(json.antes)) throw new ErroAgenda("Estado anterior inválido.", 400);
    const antes = json.antes as Record<string, unknown>;
    const before = input({ titulo: antes.title, data: antes.date, inicio: antes.start, fim: antes.end,
      diaTodo: antes.allDay, descricao: antes.description }, true);
    const novo = input(json, json.data === before.date && json.inicio === before.start && json.fim === before.end);
    if (!googleConnected() || !googleCanWrite()) throw new ErroAgenda("Reconecte o Google para editar eventos.", 409);
    try { await saveEvent(novo, { cal: json.cal, eid: json.eid, before }); }
    catch (e) {
      if (e instanceof Error && /Google 403/.test(e.message)) throw new ErroAgenda("Calendário somente leitura: não dá para editar este evento.", 409);
      throw new ErroAgenda("Não consegui editar o evento. Atualize a agenda e tente novamente.", 502);
    }
    return { ok: true, msg: "Evento atualizado." };
  }
  if (json.tipo !== "tarefa" || typeof json.file !== "string") throw new ErroAgenda("Pedido inválido.", 400);
  const file = path.posix.normalize(json.file);
  if (!file.startsWith("tarefas/") || !file.endsWith(".md") || json.file.split("/").includes("..") || json.file.includes("\\"))
    throw new ErroAgenda("Tarefa inválida.", 400);
  if (typeof json.prazo !== "string" || (json.prazo !== "" && !dataAgenda(json.prazo)) ||
      typeof json.hora !== "string" || (json.hora !== "" && (!HM.test(json.hora) || !json.prazo)) ||
      (json.descricao !== undefined && (typeof json.descricao !== "string" || json.descricao.length > 2000 || /[\r\n]/.test(json.descricao))))
    throw new ErroAgenda("Data, hora ou descrição inválidos. A descrição deve ocupar uma linha.", 400);
  const nota = notes("tarefas").find((n) => n.file === file);
  if (!nota) throw new ErroAgenda("Tarefa não encontrada. Atualize a agenda.", 409);
  if (json.titulo !== undefined && json.titulo !== nota.name) throw new ErroAgenda("O título é o nome da nota. Renomeie pelo Obsidian.", 409);
  if (nota.data.moodle_id && json.descricao !== undefined && json.descricao !== (nota.data.descricao ?? ""))
    throw new ErroAgenda("Tarefa do Moodle permite editar somente prazo e hora.", 409);
  setFields(file, { prazo: json.prazo, hora: json.hora,
    ...(!nota.data.moodle_id && typeof json.descricao === "string" ? { descricao: json.descricao.trim() } : {}) });
  tidyTasks();
  if (googleConnected()) syncGoogle().catch(() => {});
  return { ok: true, msg: "Tarefa atualizada." };
}

export async function criarAgendaDesktop(json: Record<string, unknown>, exec = execucoes) {
  if (typeof json.chave !== "string" || !UUID.test(json.chave)) throw new ErroAgenda("Chave inválida.", 400);
  if (json.tipo !== "tarefa" && json.tipo !== "evento") throw new ErroAgenda("Tipo inválido.", 400);
  const campos = json.tipo === "tarefa" ? ["titulo", "prazo", "hora", "area"] : ["titulo", "data", "inicio", "fim"];
  for (const campo of campos) {
    if (Object.hasOwn(json, campo) && typeof json[campo] !== "string")
      throw new ErroAgenda(`O campo ${campo} deve ser texto.`, 400);
  }
  if (typeof json.titulo === "string" && json.titulo.length > 200) throw new ErroAgenda("O título deve ter até 200 caracteres.", 400);
  if (json.tipo === "evento" && typeof json.fim === "string" && json.fim.trim() && !(typeof json.inicio === "string" && json.inicio.trim()))
    throw new ErroAgenda("Informe o início antes do fim do evento.", 400);
  const nome = json.tipo === "tarefa" ? "criar_tarefa" : "criar_evento";
  let args: Record<string, unknown>;
  try { ({ args } = prepare(nome, json)); }
  catch (e) { throw new ErroAgenda(e instanceof Error ? e.message : "Entrada inválida.", 400); }
  if (String(args.titulo).length > 200) throw new ErroAgenda("O título deve ter até 200 caracteres.", 400);
  if (json.tipo === "evento" && (!googleConnected() || !googleCanWrite())) throw new ErroAgenda("Reconecte o Google em Tarefas para criar eventos.", 409);
  const registro = await exec.umaVez(json.chave, "agenda:" + json.tipo, () => execute(nome, args));
  if (registro.status === "running") throw new ErroAgenda(registro.msg, 409);
  if (registro.status === "failed") throw new ErroAgenda(registro.msg, 502);
  return { ok: true, msg: registro.msg };
}

// Apagar de verdade. Tarefa = remove a nota (o sync apaga no Google Tasks); o lembrete do Google sai antes,
// porque depois da nota some ninguém mais o conhece. Tarefa do Moodle o facul-sync recriaria: não apaga.
export async function apagarAgendaDesktop(json: Record<string, unknown>) {
  if (json.tipo === "evento") {
    const cal = json.cal, eid = json.eid;
    if (typeof cal !== "string" || !cal || typeof eid !== "string" || !/^[\w-]+$/.test(eid)) throw new ErroAgenda("Evento inválido.", 400);
    if (!googleConnected() || !googleCanWrite()) throw new ErroAgenda("Reconecte o Google para apagar eventos.", 409);
    try { await deleteEvent(cal, eid); }
    catch (e) {
      const m = e instanceof Error ? e.message : "";
      if (/Google 403/.test(m)) throw new ErroAgenda("Esse evento é de um calendário somente leitura (feriados, compartilhado): não dá para apagar.", 409);
      throw new ErroAgenda(m || "Não consegui apagar o evento.", 502);
    }
    return { ok: true, msg: "Evento apagado." };
  }
  if (json.tipo !== "tarefa" || typeof json.file !== "string") throw new ErroAgenda("Pedido inválido.", 400);
  const file = path.posix.normalize(json.file);
  if (!file.startsWith("tarefas/") || !file.endsWith(".md")) throw new ErroAgenda("Tarefa inválida.", 400);
  const nota = notes("tarefas").find((n) => n.file === file);
  if (!nota) throw new ErroAgenda("Tarefa não encontrada. Atualize a agenda.", 409);
  if (nota.data.moodle_id) { // apagar a nota faria o facul-sync recriá-la: conclui, que some da agenda e não volta
    setField(file, "status", "feita");
    tidyTasks();
    if (googleConnected()) syncGoogle().catch(() => {});
    return { ok: true, msg: "Tarefa do Moodle concluída (apagar faria ela voltar no sync)." };
  }
  const eid = nota.data.evento_google;
  if (eid && googleConnected() && googleCanWrite()) {
    try { await deleteEvent("primary", eid); } catch { /* já apagado no Google; o resto segue */ }
  }
  remove(file);
  tidyTasks();
  if (googleConnected()) syncGoogle().catch(() => {});
  return { ok: true, msg: "Tarefa apagada." };
}
