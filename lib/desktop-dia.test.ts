import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createContext, runInContext, runInNewContext } from "node:vm";

const html = readFileSync(new URL("../desktop/telas/dia.html", import.meta.url), "utf8");
const script = /<script>([\s\S]*?)<\/script>/.exec(html)![1];
const puro = script.split("// Leituras e eventos.")[0];
function avaliar(expressao: string, contexto: Record<string, unknown> = {}) {
  return JSON.parse(runInNewContext(puro + `\nJSON.stringify(${expressao})`, contexto));
}

test("Dia: 07:30–08:00 tem posição e altura proporcionais ao dia inteiro", () => {
  assert.deepEqual(avaliar("posicao('07:30','08:00')"), { s: 450, e: 480, top: 450 / 1440, height: 30 / 1440 });
  assert.equal(avaliar("posicao('23:50',null).e"), 1440);
});

test("Dia: sobrepostos dividem subcolunas; adjacentes reutilizam a coluna", () => {
  const itens = [{ s: 450, e: 480 }, { s: 460, e: 500 }, { s: 500, e: 530 }];
  assert.deepEqual(avaliar("subcolunas(itens).map(({col,n})=>({col,n}))", { itens }), [
    { col: 0, n: 2 }, { col: 1, n: 2 }, { col: 0, n: 1 },
  ]);
  assert.deepEqual(itens, [{ s: 450, e: 480 }, { s: 460, e: 500 }, { s: 500, e: 530 }]);
});

test("Dia: data pura é montada por componentes e não volta ao dia anterior", () => {
  assert.equal(avaliar("parseData('2026-11-03').toLocaleDateString('sv-SE',{timeZone:'America/Sao_Paulo'})"), "2026-11-03");
  assert.equal(avaliar("somarDias('2026-11-01',-1)"), "2026-10-31");
  assert.equal(avaliar("somarMes('2026-12-31',1)"), "2027-01-01");
  assert.doesNotMatch(script, /new Date\(['"]\d{4}-\d{2}-\d{2}['"]\)/);
});

test("Dia: agenda mistura rotina, evento e tarefa, mantendo a identidade do check", () => {
  const dia = { date: "2026-11-03", rotina: [{ line: 2, start: "07:30", end: "08:00", text: "Leitura", done: true, tag: "importante" }],
    eventos: [{ id: "ev", cal: "primary", eid: "ev", title: "Reunião", start: "07:30", end: "08:30" }],
    tarefas: [{ file: "tarefas/A.md", name: "Entrega", due: "2026-11-03", time: "08:00" }] };
  assert.deepEqual(avaliar("itensDoDia(dia).map(i=>[i.tipo,i.inicio,i.date])", { dia }), [
    ["rotina", "07:30", "2026-11-03"], ["evento", "07:30", "2026-11-03"], ["tarefa", "08:00", "2026-11-03"],
  ]);
  assert.deepEqual(avaliar("itensDoDia(dia)[0].original", { dia }), dia.rotina[0]);
  assert.deepEqual(avaliar("itensDoDia({date:'2026-11-03',rotina:null})"), []);
});

test("Dia: desfazer cancela sem POST; expiração envia uma vez; flush envia os pendentes", () => {
  const timers = new Map<number, () => void>(), envios: unknown[] = [];
  let id = 0;
  const contexto = { enviar: (...args: unknown[]) => envios.push(args), agendar: (fn: () => void, ms: number) => {
    assert.equal(ms, 5000); timers.set(++id, fn); return id;
  }, cancelar: (id: number) => timers.delete(id) };
  const executar = (codigo: string) => runInNewContext(puro + "\nconst fila=filaDesfazer(enviar,agendar,cancelar);\n" + codigo, { ...contexto });
  executar("fila.adicionar('a',{file:'a'}); fila.cancelar('a'); fila.flush();");
  assert.deepEqual(envios, []); assert.equal(timers.size, 0);
  executar("fila.adicionar('b',{file:'b'}); fila.expirar('b'); fila.expirar('b'); fila.flush();");
  assert.equal(envios.length, 1); assert.equal(timers.size, 0);
  assert.equal(JSON.stringify(envios[0]), JSON.stringify(["b", { file: "b" }, false]));
  executar("fila.adicionar('c',{file:'c'}); fila.adicionar('d',{file:'d'}); fila.flush(); fila.flush();");
  assert.equal(envios.length, 3); assert.equal(timers.size, 0);
  assert.equal(JSON.stringify(envios.slice(1)), JSON.stringify([["c", { file: "c" }, true], ["d", { file: "d" }, true]]));
  executar("fila.adicionar('e',{});");
  const expirar = [...timers.values()][0]; expirar(); expirar();
  assert.equal(envios.length, 4);
});

// DOM mínimo para verificar a ligação das ações à API, sem dados reais nem rede.
class Elemento {
  children: Elemento[] = [];
  textContent = ""; className = ""; value = ""; hidden = false; disabled = false; checked = false; open = false;
  style: Record<string, string> = {}; atributos: Record<string, string> = {}; offsetHeight = 88;
  classList = { add: (nome: string) => { this.className += " " + nome; } };
  onclick?: () => void;
  append(...filhos: Elemento[]) { this.children.push(...filhos); }
  replaceChildren(...filhos: Elemento[]) { this.children = filhos; }
  setAttribute(k: string, v: string) { this.atributos[k] = v; }
  querySelectorAll(seletor: string): Elemento[] {
    return this.children.flatMap((c) => [...(c.className.split(" ").includes(seletor.slice(1)) ? [c] : []), ...c.querySelectorAll(seletor)]);
  }
  reset() {}
  reportValidity() { return true; }
  showModal() { this.open = true; }
  close() { this.open = false; }
}
const texto = (e: Elemento): string => e.textContent + e.children.map(texto).join("");
const turno = () => new Promise<void>((resolve) => setImmediate(resolve));
async function telaDia() {
  const ids = new Map([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => [m[1], new Elemento()]));
  const date = "2026-11-03", rotina = [{ line: 1, start: "07:30", end: "08:00", text: "Leitura", done: false, tag: "importante" }];
  const tarefas = [{ file: "tarefas/pessoal/Entrega.md", name: "Entrega", due: date, time: "07:30", descricao: "Caderno", done: false }];
  const eventos = [{ id: "ev", eid: "ev", cal: "primary", title: "Reunião", start: "07:30", end: "08:30", description: "Pauta" }];
  const r = { date, now: "07:40", temRotina: true, rotina, tarefas, habitos: [{ key: "agua", label: "Água", done: false, auto: false }] };
  const dias = Array.from({ length: 42 }, (_, i) => {
    const data = new Date(Date.UTC(2026, 10, 1 + i, 12)).toISOString().slice(0, 10);
    return { date: data, rotina: data === date ? rotina : null, temRotina: data === date,
      tarefas: data === date ? tarefas : [], eventos: data === date ? eventos : [] };
  });
  const a = { date, now: "07:40", conectado: true, escrita: true, dias, atrasadas: [], mes: { ym: "2026-11", dias } };
  type Opcoes = { method?: string; body?: string; keepalive?: boolean };
  const chamadas: { url: string; opcoes: Opcoes }[] = [];
  let falhar = false;
  const contexto = createContext({
    document: { hidden: false, getElementById: (id: string) => ids.get(id), createElement: () => new Elemento(),
      createElementNS: () => new Elemento(), createTextNode: (s: string) => Object.assign(new Elemento(), { textContent: s }), addEventListener() {} },
    window: { addEventListener() {} }, Date, AbortSignal, crypto: { randomUUID: () => "id-novo" },
    setTimeout: () => 1, clearTimeout() {}, setInterval() {},
    fetch: async (url: string, opcoes: Opcoes = {}) => {
      chamadas.push({ url, opcoes });
      if (opcoes.method === "POST") return falhar ? Response.json({ error: "A nota mudou" }, { status: 409 }) : Response.json({ ok: true });
      return Response.json(url === "/dados/rotina" ? r : a);
    },
  });
  runInContext(script, contexto); await turno();
  return { ids, chamadas, r, a, run: (s: string) => runInContext(s, contexto), falhar: () => { falhar = true; } };
}

test("Dia: Hoje e Semana renderizam os três tipos posicionados; Mês mantém seis semanas", async () => {
  const t = await telaDia(), painel = t.ids.get("agenda")!;
  const blocos = painel.querySelectorAll(".compromisso");
  assert.equal(blocos.length, 3);
  for (const b of blocos) {
    assert.equal(b.style.top, "31.25%"); assert.match(b.style.width, /33\.333/);
    assert.match(texto(b), /Rotina|Evento|Tarefa/);
  }
  t.run("mudarVista('semana')");
  assert.equal(painel.querySelectorAll(".dia-coluna").length, 7);
  t.run("mudarVista('mes')");
  assert.equal(painel.querySelectorAll(".dia-mes").length, 42);
  assert.equal(t.ids.get("tab-mes")!.atributos["aria-selected"], "true");
});

test("Dia: formulário edita tarefa e evento no desktop e mantém erro no próprio diálogo", async () => {
  const t = await telaDia();
  t.run("abrirEditor(visiveis(dia(agenda.date)).find(i=>i.tipo==='tarefa'))");
  assert.equal(t.ids.get("descricao")!.value, "Caderno");
  t.ids.get("data")!.value = "2026-11-04"; t.ids.get("inicio")!.value = "09:00";
  t.ids.get("descricao")!.value = "Nova descrição";
  await t.run("$('formulario').onsubmit({preventDefault(){}})");
  let p = JSON.parse(t.chamadas.find((c) => c.opcoes.method === "POST")!.opcoes.body!);
  assert.equal(p.acao, "editar"); assert.equal(p.file, "tarefas/pessoal/Entrega.md");
  assert.equal(p.prazo, "2026-11-04"); assert.equal(p.hora, "09:00"); assert.equal(p.descricao, "Nova descrição");
  t.run("abrirEditor(visiveis(dia(agenda.date)).find(i=>i.tipo==='evento'))");
  t.ids.get("titulo")!.value = "Novo evento"; t.falhar();
  await t.run("$('formulario').onsubmit({preventDefault(){}})");
  p = JSON.parse(t.chamadas.filter((c) => c.opcoes.method === "POST").at(-1)!.opcoes.body!);
  assert.equal(p.cal, "primary"); assert.equal(p.eid, "ev"); assert.equal(p.titulo, "Novo evento");
  assert.equal(p.antes.title, "Reunião"); assert.equal(p.descricao, "Pauta");
  assert.equal(t.ids.get("editor")!.open, true); assert.equal(t.ids.get("form-erro")!.textContent, "A nota mudou");
});

test("Dia: check envia estado desejado e ausência de nota oferece gerar dentro da agenda", async () => {
  const t = await telaDia();
  t.run("const c=check(visiveis(dia(agenda.date))[0]).children[0]; c.checked=true; c.onchange()");
  await turno();
  const p = JSON.parse(t.chamadas.find((c) => c.opcoes.method === "POST")!.opcoes.body!);
  assert.deepEqual(p, { tipo: "rotina", date: "2026-11-03", line: 1, start: "07:30", end: "08:00", text: "Leitura", tag: "importante", done: true });
  t.r.temRotina = false; t.r.rotina = [];
  const d = t.a.mes.dias.find((d) => d.date === t.a.date)!;
  d.temRotina = false; d.rotina = [];
  await t.run("atualizar()");
  assert.match(texto(t.ids.get("sem-rotina")!), /Sem rotina para hoje.*Gerar rotina/);
  assert.equal(t.ids.get("agenda")!.querySelectorAll(".compromisso").length, 2);
});
