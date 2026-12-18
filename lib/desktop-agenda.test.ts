import { after, beforeEach, mock, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import vm from "node:vm";

const html = readFileSync(new URL("../desktop/telas/agenda.html", import.meta.url), "utf8");
const root = mkdtempSync(path.join(tmpdir(), "desktop-agenda-"));
const cwd = process.cwd();
process.chdir(root); // Cache do Google e registro padrão também ficam fora do checkout.
const vault = path.join(root, "vault");
process.env.JARVIS_VAULT = vault;
const { agendaDesktop, apagarAgendaDesktop, criarAgendaDesktop, ErroAgenda } = await import("./desktop-agenda.ts");
const { criarExecucoes, execucoes } = await import("./execucoes.ts");
const { ACOES } = await import("./acoes.ts");
const { notes, setField } = await import("./vault.ts");
const { addDays, today, tasks } = await import("./life.ts");
const { GET, POST } = await import("../app/api/agenda/route.ts");
const agora = new Date("2026-10-29T13:00:00Z");
const date = "2026-10-29";
const registro = path.join(root, "execucoes.json");
const google = (s: Record<string, unknown>) => writeFileSync(path.join(root, "data/google.json"), JSON.stringify(s));
const conectado = () => google({ refresh: "falso", access: "falso", expires: Date.now() + 3600_000, scope: "https://www.googleapis.com/auth/calendar.events" });
const evento = (id: string, day: string, start: string | null = "12:00") => ({ id, title: id, day, start, end: start ? "13:00" : null });
function tarefa(nome: string, prazo = "", hora = "", status = "aberta") {
  writeFileSync(path.join(vault, "tarefas/pessoal", nome + ".md"), `---\ntipo: tarefa\nprazo: ${prazo}\nhora: ${hora}\nstatus: ${status}\narea: pessoal\n---\n`);
}
const pedido = (extra: Record<string, unknown> = {}) => ({ chave: randomUUID(), tipo: "tarefa", titulo: "Entrega", prazo: date, ...extra });
const erro = (status: number) => (e: unknown) => e instanceof ErroAgenda && e.status === status;
let exec = criarExecucoes(registro);

beforeEach(() => {
  mock.restoreAll();
  rmSync(vault, { recursive: true, force: true });
  rmSync(path.join(root, "data"), { recursive: true, force: true });
  rmSync(registro, { force: true });
  for (const p of ["tarefas/pessoal", "modelos"]) mkdirSync(path.join(vault, p), { recursive: true });
  mkdirSync(path.join(root, "data"));
  writeFileSync(path.join(vault, "modelos/Tarefa.md"), "---\ntipo: tarefa\nstatus: aberta\nprazo:\nhora:\narea:\n---\n# {{title}}\n");
  google({});
  exec = criarExecucoes(registro);
  mock.method(execucoes, "umaVez", (...args: Parameters<typeof exec.umaVez>) => exec.umaVez(...args));
  mock.method(globalThis, "fetch", async () => { throw new Error("Rede não permitida neste teste."); });
});
after(() => { mock.restoreAll(); process.chdir(cwd); rmSync(root, { recursive: true, force: true }); });

test("janela inclui hoje e +14, exclui ontem e +15, sem rede", () => {
  google({ refresh: "falso", scope: "https://www.googleapis.com/auth/calendar.events", okAt: "2026-10-29T12:00:00Z", error: "Falha anterior", events: [
    evento("hoje", date), evento("limite", addDays(date, 14)), evento("fora", addDays(date, 15)), evento("ontem", addDays(date, -1)),
  ] });
  const d = agendaDesktop(agora);
  assert.equal(d.date, date); assert.equal(d.now, "10:00");
  assert.equal(d.conectado, true); assert.equal(d.escrita, true);
  assert.equal(d.sincronizadoEm, "2026-10-29T12:00:00Z"); assert.equal(d.erroGoogle, "Falha anterior");
  assert.equal(d.dias.length, 15);
  assert.deepEqual(d.dias.map((d) => d.date), Array.from({ length: 15 }, (_, i) => addDays(date, i)));
  assert.deepEqual(d.dias.flatMap((d) => d.eventos.map((e) => e.id)), ["hoje", "limite"]);
  assert.equal(agendaDesktop(new Date("2026-10-30T01:00:00Z")).date, date);
});

test("agenda desktop muda de dia à meia-noite de Brasília, às 03:00 UTC", () => {
  const antes = agendaDesktop(new Date("2026-11-01T02:59:59.999Z"));
  const depois = agendaDesktop(new Date("2026-11-01T03:00:00.000Z"));
  assert.equal(antes.date, "2026-10-31");
  assert.equal(antes.dias[0].date, "2026-10-31");
  assert.equal(depois.date, "2026-11-01");
  assert.equal(depois.dias[0].date, "2026-11-01");
});

test("dia inteiro vem primeiro; período usa fim exclusivo e não duplica cache já expandido", () => {
  const viagem = { ...evento("viagem", date, null), from: date, to: addDays(date, 3) };
  google({ events: [evento("tarde", date, "18:00"), evento("manha", date, "08:00"), viagem] });
  let d = agendaDesktop(agora);
  assert.deepEqual(d.dias[0].eventos.map((e) => e.id), ["viagem", "manha", "tarde"]);
  assert.deepEqual(d.dias.slice(0, 4).map((d) => d.eventos.filter((e) => e.id === "viagem").length), [1, 1, 1, 0]);
  google({ events: Array.from({ length: 3 }, (_, i) => ({ ...viagem, id: "viagem:" + addDays(date, i), day: addDays(date, i), cal: "privado", eid: "original" })) });
  d = agendaDesktop(agora);
  assert.deepEqual(d.dias.slice(0, 4).map((d) => d.eventos.length), [1, 1, 1, 0]);
  assert.equal(d.dias[1].eventos[0].id, "viagem:" + addDays(date, 1));
});

test("tarefas com prazo, atrasadas em ordem e sem duplicação; feitas e sem prazo ficam fora", () => {
  tarefa("Ontem", addDays(date, -1)); tarefa("Oito", date, "08:00");
  tarefa("Meio-dia", date, "12:00"); tarefa("Sem hora", date); tarefa("Dez", date, "10:00");
  tarefa("Feita", date, "", "feita"); tarefa("Sem prazo");
  tarefa("Limite", addDays(date, 14)); tarefa("Fora", addDays(date, 15));
  const d = agendaDesktop(agora);
  assert.deepEqual(d.atrasadas.map((t) => t.name), ["Ontem", "Oito"]);
  assert.deepEqual(d.dias[0].tarefas.map((t) => t.name), ["Sem hora", "Dez", "Meio-dia"]);
  assert.deepEqual(d.dias[14].tarefas.map((t) => t.name), ["Limite"]);
  const nomes = [...d.atrasadas, ...d.dias.flatMap((d) => d.tarefas)].map((t) => t.name);
  assert.equal(new Set(nomes).size, nomes.length);
  assert.equal(nomes.length, 6);
});

test("Google vazio ou ausente continua mostrando tarefas, sem campos internos", () => {
  rmSync(path.join(root, "data/google.json"));
  tarefa("Entrega", date);
  let d = agendaDesktop(agora);
  assert.equal(d.conectado, false); assert.equal(d.escrita, false);
  assert.equal(d.sincronizadoEm, null); assert.equal(d.erroGoogle, null);
  assert.deepEqual(d.dias.flatMap((d) => d.eventos), []);
  assert.equal(d.dias[0].tarefas.length, 1);
  google({ events: [{ ...evento("e", date), cal: "agenda-secreta", eid: "id-secreto" }] });
  d = agendaDesktop(agora);
  assert.deepEqual(Object.keys(d.dias[0].eventos[0]).sort(), ["cal", "eid", "end", "id", "start", "title"]);
  assert.deepEqual(Object.keys(d.dias[0].tarefas[0]).sort(), ["area", "due", "file", "moodle", "name", "time"]);
  // file/cal/eid saem de propósito: a tela precisa deles para apagar.
});

test("criação usa a ação real; repetir chave devolve sucesso sem criar outra nota", async () => {
  const p = pedido({ hora: "12:00", area: "trabalho", file: "privado/nota.md", status: "feita" });
  const resultado = await criarAgendaDesktop(p, exec);
  const antes = notes("tarefas");
  assert.deepEqual(resultado, { ok: true, msg: "Tarefa criada." });
  assert.equal(antes.length, 1);
  assert.equal(antes[0].file, "tarefas/trabalho/Entrega.md");
  assert.equal(antes[0].data.status, "aberta"); assert.equal(antes[0].data.hora, "12:00");
  assert.equal(antes[0].data.prazo, date);
  assert.deepEqual(await criarAgendaDesktop(p, exec), resultado);
  assert.deepEqual(notes("tarefas"), antes);
  assert.equal(existsSync(path.join(vault, "privado")), false);
});

test("entradas inválidas dão 400 antes de reservar qualquer chave", async () => {
  for (const p of [
    pedido({ chave: "invalida" }), pedido({ tipo: "outro" }), pedido({ titulo: "  " }), pedido({ titulo: "a".repeat(201) }),
    pedido({ titulo: 123 }), pedido({ titulo: { texto: "Entrega" } }), pedido({ titulo: ["Entrega"] }),
    pedido({ prazo: null }), pedido({ hora: 10 }), pedido({ area: ["trabalho"] }),
    pedido({ prazo: "2026-02-31" }), pedido({ prazo: "", hora: "08:00" }), pedido({ hora: "25:00" }),
    pedido({ tipo: "evento", data: [date] }), pedido({ tipo: "evento", data: date, inicio: null }),
    pedido({ tipo: "evento", data: date, fim: "11:00" }),
    pedido({ tipo: "evento", data: date, inicio: "  ", fim: "11:00" }),
    pedido({ tipo: "evento", data: date, inicio: "10:00", fim: 11 }),
    pedido({ tipo: "evento", data: "2026-02-31" }),
    pedido({ tipo: "evento", data: date, inicio: "12:00", fim: "12:00" }),
    pedido({ tipo: "evento", data: date, inicio: "12:00", fim: "11:00" }),
  ]) await assert.rejects(criarAgendaDesktop(p, exec), erro(400));
  assert.equal(existsSync(registro), false);
  assert.deepEqual(notes("tarefas"), []);
  await assert.rejects(criarAgendaDesktop(pedido({ titulo: "" }), exec), /falta o título/);
});

test("evento sem escrita não reserva nem chama a ação ou o Google", async () => {
  const run = mock.method(ACOES.criar_evento, "run", async () => "Não deve executar");
  const rede = mock.method(globalThis, "fetch", async () => { throw new Error("Não deve chamar saveEvent"); });
  await assert.rejects(criarAgendaDesktop(pedido({ tipo: "evento", data: date }), exec), (e: unknown) =>
    erro(409)(e) && /Reconecte o Google/.test((e as Error).message));
  assert.equal(run.mock.callCount(), 0); assert.equal(rede.mock.callCount(), 0);
  assert.equal(existsSync(registro), false);
});

test("permissão sem conexão não habilita nem executa a criação de evento", async () => {
  google({ scope: "https://www.googleapis.com/auth/calendar.events" });
  const d = agendaDesktop(agora);
  assert.equal(d.conectado, false); assert.equal(d.escrita, false);
  const run = mock.method(ACOES.criar_evento, "run", async () => "Não deve executar");
  await assert.rejects(criarAgendaDesktop(pedido({ tipo: "evento", data: date }), exec), erro(409));
  assert.equal(run.mock.callCount(), 0);
  assert.equal(existsSync(registro), false);
});

test("evento passa pelo saveEvent real com os argumentos filtrados e repete sem rede", async () => {
  conectado();
  const chamadas: { url: string; init?: RequestInit }[] = [];
  mock.method(globalThis, "fetch", async (url: string, init?: RequestInit) => {
    chamadas.push({ url, init });
    if (url.endsWith("/calendars/primary/events") && init?.method === "POST") return Response.json({ id: "novo" });
    if (url.endsWith("/users/me/calendarList")) return Response.json({ items: [] });
    throw new Error("Chamada inesperada");
  });
  const p = pedido({ tipo: "evento", data: date, inicio: "10:00", fim: "11:00", file: "ignorar", status: "feita" });
  assert.deepEqual(await criarAgendaDesktop(p, exec), { ok: true, msg: "Evento criado na Agenda." });
  assert.deepEqual(JSON.parse(String(chamadas[0].init?.body)), {
    summary: "Entrega", start: { dateTime: date + "T10:00:00", timeZone: "America/Sao_Paulo" },
    end: { dateTime: date + "T11:00:00", timeZone: "America/Sao_Paulo" },
  });
  const n = chamadas.length;
  await criarAgendaDesktop(p, exec);
  assert.equal(chamadas.length, n);
});

test("falha no run devolve a mensagem do registro, dá 502 e nunca reexecuta", async () => {
  const run = mock.method(ACOES.criar_tarefa, "run", () => { throw new Error("Detalhe privado"); });
  const p = pedido();
  await assert.rejects(criarAgendaDesktop(p, exec), erro(502));
  const r = exec.reservar(p.chave, "agenda:tarefa").registro;
  assert.equal(r.status, "failed");
  await assert.rejects(criarAgendaDesktop(p, exec), (e: unknown) => erro(502)(e) && (e as Error).message === r.msg);
  assert.equal(run.mock.callCount(), 1);
});

test("reserva em andamento dá 409 sem executar", async () => {
  const p = pedido(); exec.reservar(p.chave, "agenda:tarefa");
  const run = mock.method(ACOES.criar_tarefa, "run", () => "Não deve executar");
  await assert.rejects(criarAgendaDesktop(p, exec), erro(409));
  assert.equal(run.mock.callCount(), 0);
});

test("API sem cache, corpo limitado, erros públicos e POST idempotente", async () => {
  const get = await GET(new Request("http://localhost/api/agenda"));
  assert.equal(get.status, 200); assert.equal(get.headers.get("cache-control"), "no-store");
  assert.equal((await get.json()).date, today());
  const post = (j: unknown) => POST(new Request("http://localhost/api/agenda", { method: "POST", body: JSON.stringify(j) }));
  const p = pedido();
  for (let i = 0; i < 2; i++) {
    const r = await post(p);
    assert.equal(r.status, 200); assert.equal(r.headers.get("cache-control"), "no-store");
    assert.deepEqual(await r.json(), { ok: true, msg: "Tarefa criada." });
  }
  assert.equal(notes("tarefas").length, 1);
  for (const [j, status] of [[null, 400], [[], 400], [{ lixo: "x".repeat(4097) }, 413], [pedido({ titulo: "" }), 400], [pedido({ titulo: ["Entrega"] }), 400], [pedido({ tipo: "evento", data: date, fim: "11:00" }), 400], [pedido({ tipo: "evento", data: date }), 409]] as const) {
    const r = await post(j);
    assert.equal(r.status, status); assert.equal(r.headers.get("cache-control"), "no-store");
    assert.equal(typeof (await r.json()).error, "string");
  }
  writeFileSync(path.join(root, "data/google.json"), "json inválido");
  const falha = await GET(new Request("http://localhost/api/agenda"));
  assert.equal(falha.status, 503); assert.equal(falha.headers.get("cache-control"), "no-store");
  assert.deepEqual(await falha.json(), { error: "Agenda indisponível." });
  const r = await post(pedido());
  assert.equal(r.status, 502); // Falha depois da reserva, no pushGoogle da ação real.
  assert.equal(r.headers.get("cache-control"), "no-store");
  assert.doesNotMatch(await r.text(), new RegExp(root));
  const inesperado = await post(pedido({ tipo: "evento", data: date }));
  assert.equal(inesperado.status, 503);
  assert.equal(inesperado.headers.get("cache-control"), "no-store");
  assert.deepEqual(await inesperado.json(), { error: "Agenda indisponível." });
});

// Exercita o script da tela sem servidor; os tamanhos ainda precisam de conferência no navegador.
class Elemento {
  children: Elemento[] = [];
  attrs: Record<string, string> = {};
  value = ""; disabled = false; hidden = false; className = ""; textContent = ""; required = false;
  append(...filhos: Elemento[]) { this.children.push(...filhos); }
  replaceChildren(...filhos: Elemento[]) { this.children = filhos; }
  setAttribute(k: string, v: string) { this.attrs[k] = v; }
  addEventListener() {}
  reportValidity() { return true; }
  reset() {}
}
type Opc = { method?: string; body?: string };
async function tela() {
  const ids = new Map([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => [m[1], new Elemento()]));
  ids.get("criar")!.reset = () => { for (const id of ["titulo", "prazo", "inicio", "fim"]) ids.get(id)!.value = ""; };
  const atual = { ...agendaDesktop(new Date(), today().slice(0, 7)), conectado: true, escrita: true };
  atual.dias[0].eventos.push({ id: "x", title: "<img onerror=alert(1)>", start: null, end: null });
  const chamadas: { url: string; opc: Opc }[] = [];
  let transporte: (url: string, opc: Opc) => Promise<Response> = async (url) => Response.json(url === "/api/agenda" ? { ok: true, msg: "Tarefa criada." } : atual);
  const contexto = vm.createContext({
    document: { hidden: false, getElementById: (id: string) => ids.get(id), createElement: () => new Elemento(), addEventListener() {} },
    window: { addEventListener() {} }, Date, AbortSignal, crypto: { randomUUID },
    fetch: (url: string, opc: Opc) => { chamadas.push({ url, opc }); return transporte(url, opc); },
    setTimeout: () => 1, clearTimeout() {}, setInterval() {},
  });
  vm.runInContext(/<script>([\s\S]*?)<\/script>/.exec(html)![1], contexto);
  await new Promise<void>((resolve) => setImmediate(resolve));
  const texto = (e: Elemento): string => e.textContent + e.children.map(texto).join("");
  return { ids, chamadas, atual, texto, run: (s: string) => vm.runInContext(s, contexto), setTransporte: (fn: typeof transporte) => { transporte = fn; } };
}

test("tela usa texto, mantém última leitura offline e bloqueia evento sem escrita", async () => {
  const t = await tela();
  assert.equal(t.chamadas[0].url, "/dados/agenda");
  assert.match(t.texto(t.ids.get("hoje")!), /<img onerror=alert\(1\)>/);
  t.setTransporte(async () => { throw new Error("Sem rede"); });
  await t.run("atualizar()");
  assert.match(t.texto(t.ids.get("hoje")!), /<img onerror=alert\(1\)>/);
  assert.equal(t.ids.get("conexao")!.textContent, "SEM ATUALIZAÇÃO");
  assert.match(t.ids.get("fonte-status")!.textContent, /última leitura/);
  t.setTransporte(async () => Response.json({ ...t.atual, escrita: false }));
  await t.run("atualizar();");
  t.run("alternar('evento')");
  assert.equal(t.ids.get("enviar")!.disabled, true);
  assert.equal(t.ids.get("form-aviso")!.textContent, "Reconecte o Google (botão no topo)");
});

test("tela agrupa os próximos 14 dias em duas semanas com sete dias cada", async () => {
  const t = await tela();
  const semanas = t.ids.get("dias")!.children;
  assert.equal(semanas.length, 2);
  for (const [i, semana] of semanas.entries()) {
    assert.match(semana.children[0].textContent, new RegExp("^Semana " + (i + 1)));
    const dias = semana.children[1].children;
    assert.equal(dias.length, 7);
    for (const [j, dia] of dias.entries()) {
      const date = t.atual.dias[1 + i * 7 + j].date;
      assert.match(dia.children[0].textContent, new RegExp(date.slice(8) + "/" + date.slice(5, 7)));
    }
  }
});

test("resposta inválida preserva a última leitura e bloqueia a escrita", async () => {
  const t = await tela();
  const anterior = t.texto(t.ids.get("hoje")!);
  for (const invalido of [null, { ...t.atual, dias: [null, ...t.atual.dias.slice(1)] },
    { ...t.atual, atrasadas: [null] },
    { ...t.atual, dias: [{ ...t.atual.dias[0], eventos: [null] }, ...t.atual.dias.slice(1)] }]) {
    t.setTransporte(async () => Response.json(invalido));
    await t.run("atualizar()");
    assert.equal(t.texto(t.ids.get("hoje")!), anterior);
    assert.equal(t.ids.get("enviar")!.disabled, true);
    assert.match(t.ids.get("fonte-status")!.textContent, /última leitura/);
  }
  t.setTransporte(async () => Response.json({ ...t.atual, conectado: false, escrita: true }));
  await t.run("atualizar()");
  t.run("alternar('evento')");
  assert.equal(t.ids.get("enviar")!.disabled, true);
});

test("criação confirmada mantém sucesso quando a atualização seguinte falha", async () => {
  const t = await tela(); t.ids.get("titulo")!.value = "Entrega";
  t.setTransporte(async (url) => {
    if (url === "/api/agenda") return Response.json({ ok: true, msg: "Tarefa criada." });
    throw new Error("Sem rede");
  });
  await t.run("salvar({preventDefault(){}})");
  assert.equal(t.ids.get("titulo")!.value, "");
  assert.equal(t.ids.get("acao-status")!.textContent, "Tarefa criada.");
  assert.equal(t.ids.get("enviar")!.disabled, true);
  assert.match(t.ids.get("fonte-status")!.textContent, /última leitura/);
  assert.equal(t.chamadas.filter((c) => c.opc.method === "POST").length, 1);
});

test("tela bloqueia envio duplo e mantém chave após falha ambígua", async () => {
  const t = await tela(); t.ids.get("titulo")!.value = "Entrega";
  let rejeitar!: (e: Error) => void;
  t.setTransporte(async (url) => url === "/api/agenda" ? new Promise<Response>((_, reject) => { rejeitar = reject; }) : Response.json(t.atual));
  const envio = t.run("salvar({preventDefault(){}})");
  assert.equal(t.ids.get("enviar")!.disabled, true);
  await t.run("salvar({preventDefault(){}})");
  assert.equal(t.chamadas.filter((c) => c.opc.method === "POST").length, 1);
  rejeitar(new Error("Resposta perdida")); await envio;
  assert.equal(t.ids.get("titulo")!.value, "Entrega");
  await t.run("atualizar()");
  t.setTransporte(async (url) => Response.json(url === "/api/agenda" ? { ok: true, msg: "Tarefa criada." } : t.atual));
  await t.run("salvar({preventDefault(){}})");
  const posts = t.chamadas.filter((c) => c.opc.method === "POST").map((c) => JSON.parse(c.opc.body!));
  assert.equal(posts.length, 2); assert.equal(posts[0].chave, posts[1].chave);
  assert.equal(t.ids.get("acao-status")!.textContent, "Tarefa criada.");
  assert.equal(t.ids.get("titulo")!.value, "");
  assert.equal(t.chamadas.at(-1)!.url, "/dados/agenda");
});

test("grade do mês: 42 dias de domingo a sábado, com atrasadas no dia delas; mês inválido é 400", async () => {
  tarefa("Velha", "2026-10-03");
  const d = agendaDesktop(agora, "2026-10");
  assert.equal(d.mes!.dias.length, 42);
  assert.equal(d.mes!.dias[0].date, "2026-09-27"); // 1/10/2026 é quinta; a grade começa no domingo anterior
  assert.equal(d.mes!.dias.find((x) => x.date === "2026-10-03")!.tarefas[0].name, "Velha");
  assert.equal(d.atrasadas.length, 1);
  assert.throws(() => agendaDesktop(agora, "2026-13"), erro(400));
  const r = await GET(new Request("http://localhost/api/agenda?mes=lixo"));
  assert.equal(r.status, 400);
});

test("apagar tarefa remove a nota; recusa Moodle, caminho fora de tarefas/ e nota inexistente", async () => {
  tarefa("Some", date);
  const file = notes("tarefas")[0].file;
  await assert.rejects(apagarAgendaDesktop({ tipo: "tarefa", file: "ia/x.md" }), erro(400));
  await assert.rejects(apagarAgendaDesktop({ tipo: "tarefa", file: "tarefas/../x.md" }), erro(400));
  await assert.rejects(apagarAgendaDesktop({ tipo: "tarefa", file: "tarefas/Nao existe.md" }), erro(409));
  assert.deepEqual(await apagarAgendaDesktop({ tipo: "tarefa", file }), { ok: true, msg: "Tarefa apagada." });
  assert.equal(notes("tarefas").length, 0);
  tarefa("Do Moodle", date);
  const m = notes("tarefas")[0].file;
  setField(m, "moodle_id", "123");
  await apagarAgendaDesktop({ tipo: "tarefa", file: m }); // Moodle: conclui em vez de apagar
  assert.equal(notes("tarefas").length, 1);
  assert.equal(tasks().find((t) => t.name === "Do Moodle")!.done, true);
});

test("apagar evento exige Google com escrita e id válido", async () => {
  await assert.rejects(apagarAgendaDesktop({ tipo: "evento", cal: "c", eid: "a b" }), erro(400));
  await assert.rejects(apagarAgendaDesktop({ tipo: "evento", cal: "c", eid: "abc" }), erro(409));
  const r = await POST(new Request("http://localhost/api/agenda", { method: "POST", body: JSON.stringify({ acao: "apagar", tipo: "tarefa", file: "x" }) }));
  assert.equal(r.status, 400);
});

test("tela desenha a grade do mês (7 rótulos + 42 dias) e abre o painel do dia ao clicar", async () => {
  const t = await tela();
  const grade = t.ids.get("cal-grade")!;
  assert.equal(grade.children.length, 49);
  assert.match(t.ids.get("t-cal")!.textContent, /^(Janeiro|Fevereiro|Março|Abril|Maio|Junho|Julho|Agosto|Setembro|Outubro|Novembro|Dezembro) \d{4}$/);
  assert.equal(t.ids.get("painel-dia")!.hidden, true);
});

const { editarAgendaDesktop } = await import("./desktop-agenda.ts");
const edicaoEvento = () => ({ tipo: "evento", cal: "primary", eid: "evento_1", titulo: "Novo título", data: date,
  inicio: "10:00", fim: "11:00", diaTodo: false,
  antes: { title: "Antigo", date, start: "10:00", end: "11:00", allDay: false } });

test("editar tarefa grava prazo, hora e descrição pelo POST, preservando corpo e demais campos", async () => {
  tarefa("Editar", date, "08:00");
  const file = notes("tarefas")[0].file;
  setField(file, "materia", '"[[Cálculo]]"');
  const r = await POST(new Request("http://localhost/api/agenda", { method: "POST", body: JSON.stringify({
    acao: "editar", tipo: "tarefa", file, prazo: "2026-11-03", hora: "07:30", descricao: "Levar caderno",
  }) }));
  assert.equal(r.status, 200);
  const n = notes("tarefas")[0];
  assert.equal(n.data.prazo, "2026-11-03"); assert.equal(n.data.hora, "07:30");
  assert.equal(n.data.descricao, "Levar caderno"); assert.equal(n.data.materia, "[[Cálculo]]");
  assert.equal(n.file, "tarefas/facul/Editar.md"); assert.equal(n.body, "");
  assert.equal(agendaDesktop(agora, "2026-11").mes!.dias.find((d) => d.date === "2026-11-03")!.tarefas[0].descricao, "Levar caderno");
});

test("editar tarefa recusa caminhos, datas, horas e injeção no frontmatter antes de gravar", async () => {
  tarefa("Editar", date);
  const p = { tipo: "tarefa", file: notes("tarefas")[0].file, prazo: date, hora: "08:00", descricao: "Texto" };
  const antes = notes("tarefas");
  for (const extra of [{ file: "saude/x.md" }, { file: "tarefas/../saude/x.md" },
    { file: "tarefas/pessoal/../pessoal/Editar.md" }, { file: "tarefas\\pessoal\\Editar.md" },
    { hora: "24:00" }, { hora: "12:60" }, { hora: "7:30" }, { prazo: "2026-02-31" }, { prazo: "2026-99-99" },
    { prazo: "", hora: "08:00" }, { descricao: "Texto\nstatus: feita" }, { descricao: 1 }])
    await assert.rejects(editarAgendaDesktop({ ...p, ...extra }), erro(400));
  assert.deepEqual(notes("tarefas"), antes);
});

test("Moodle edita somente prazo e hora; renomear tarefa é recusado sem apagar a nota", async () => {
  tarefa("Moodle", date); const file = notes("tarefas")[0].file; setField(file, "moodle_id", "123");
  const p = { tipo: "tarefa", file, prazo: date, hora: "10:30" };
  await editarAgendaDesktop(p);
  assert.equal(notes("tarefas")[0].data.hora, "10:30");
  await assert.rejects(editarAgendaDesktop({ ...p, descricao: "Não gravar" }), erro(409));
  await assert.rejects(editarAgendaDesktop({ ...p, titulo: "Outro nome" }), erro(409));
  assert.equal(notes("tarefas")[0].name, "Moodle");
  assert.equal(notes("tarefas")[0].data.moodle_id, "123");
});

test("editar evento valida eid e horários, exige Google conectado com escrita", async () => {
  await assert.rejects(editarAgendaDesktop({ ...edicaoEvento(), eid: "a/b" }), erro(400));
  await assert.rejects(editarAgendaDesktop({ ...edicaoEvento(), inicio: "25:00" }), erro(400));
  await assert.rejects(editarAgendaDesktop({ ...edicaoEvento(), data: "2026-02-31" }), erro(400));
  for (const estado of [{}, { scope: "https://www.googleapis.com/auth/calendar.events" }, { refresh: "falso" }]) {
    google(estado);
    await assert.rejects(editarAgendaDesktop(edicaoEvento()), (e) => erro(409)(e) && /Reconecte o Google/.test((e as Error).message));
  }
});

test("editar evento usa PATCH só das mudanças, inclui descrição e traduz Google 403 para 409", async () => {
  conectado();
  const corpos: unknown[] = [];
  mock.method(globalThis, "fetch", async (url: string, init?: RequestInit) => {
    if (init?.method === "PATCH") {
      assert.match(url, /\/calendars\/primary\/events\/evento_1$/);
      corpos.push(JSON.parse(String(init.body))); return Response.json({});
    }
    if (url.endsWith("/users/me/calendarList")) return Response.json({ items: [] });
    throw new Error("Chamada inesperada");
  });
  await editarAgendaDesktop({ ...edicaoEvento(), descricao: "Levar documentos" });
  assert.deepEqual(corpos, [{ summary: "Novo título", description: "Levar documentos" }]);
  mock.method(globalThis, "fetch", async () => Response.json({ error: { message: "Forbidden" } }, { status: 403 }));
  await assert.rejects(editarAgendaDesktop(edicaoEvento()), (e) => erro(409)(e) && /somente leitura/.test((e as Error).message));
});

test("agenda inclui a rotina horária de cada dia da semana, inclusive sem nota", () => {
  mkdirSync(path.join(vault, "rotina"));
  writeFileSync(path.join(vault, "rotina", date + ".md"), "- [ ] 07:30–08:00 Leitura #importante\n");
  const dias = agendaDesktop(agora, "2026-10").mes!.dias;
  const d = dias.find((d) => d.date === date)!;
  assert.equal(d.temRotina, true); assert.equal(d.rotina![0].start, "07:30");
  assert.equal(d.rotina![0].end, "08:00"); assert.equal(d.rotina![0].done, false);
  assert.equal(dias.find((d) => d.date === addDays(date, 1))!.temRotina, false);
});

test("editar título de evento que termina no dia seguinte preserva início e fim", async () => {
  conectado();
  const corpos: unknown[] = [];
  mock.method(globalThis, "fetch", async (url: string, init?: RequestInit) => {
    if (init?.method === "PATCH") { corpos.push(JSON.parse(String(init.body))); return Response.json({}); }
    if (url.endsWith("/users/me/calendarList")) return Response.json({ items: [] });
    throw new Error("Chamada inesperada");
  });
  const p = { ...edicaoEvento(), fim: "24:00", antes: { ...edicaoEvento().antes, end: "24:00" } };
  await editarAgendaDesktop(p);
  assert.deepEqual(corpos, [{ summary: "Novo título" }]);
  await assert.rejects(editarAgendaDesktop({ ...p, data: "2026-10-30" }), erro(400));
});
