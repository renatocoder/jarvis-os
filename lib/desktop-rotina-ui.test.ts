// Executa o script real da tela com DOM/transporte mínimos, sem servidor ou vault.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import { localDay as date } from "./format.ts";

class Elemento {
  children: (Elemento | string)[] = [];
  dataset: Record<string, string> = {};
  attrs: Record<string, string> = {};
  style = { setProperty() {} };
  eventos: Record<string, (() => unknown)[]> = {};
  disabled = false;
  hidden = false;
  className = "";
  get textContent(): string { return this.children.map((e) => typeof e === "string" ? e : e.textContent).join(""); }
  set textContent(texto: string) { this.children = [texto]; }
  append(...filhos: (Elemento | string)[]) { this.children.push(...filhos); }
  replaceChildren(...filhos: (Elemento | string)[]) { this.children = filhos; }
  setAttribute(k: string, v: string) { this.attrs[k] = v; }
  addEventListener(k: string, fn: () => unknown) { (this.eventos[k] ??= []).push(fn); }
  focus() {}
}
const html = readFileSync(new URL("../desktop/telas/rotina.html", import.meta.url), "utf8");
const script = /<script>([\s\S]*?)<\/script>/.exec(html)![1];
const pausa = () => new Promise<void>((resolve) => setImmediate(resolve));
const snapshot = () => ({
  date: date(), now: "09:00",
  rotina: [{ line: 1, start: "07:00", end: "08:00", text: "<img src=x onerror=alert(1)>", tag: "importante", done: false }],
  habitos: [{ key: "agua", label: "Água", done: false, auto: false }, { key: "sono", label: "Sono", done: true, auto: true, by: "relógio" }],
  tarefas: [{ file: "tarefas/pessoal/a.md", name: "Entrega", done: false, time: null }],
});
type Opc = { method?: string; body?: string };
type Resposta = { ok: boolean; json: () => Promise<unknown> };
const resposta = (dados: unknown, ok = true): Resposta => ({ ok, json: async () => dados });
async function tela() {
  const ids = new Map([...html.matchAll(/\bid="([^"]+)"/g)].map((m) => [m[1], new Elemento()]));
  const filtros = ["todos", "pendentes", "feitos"].map((f) => { const b = new Elemento(); b.dataset.filtro = f; return b; });
  function todos(): Elemento[] {
    const visitar = (e: Elemento): Elemento[] => [e, ...e.children.flatMap((n) => typeof n === "string" ? [] : visitar(n))];
    return [...ids.values()].flatMap(visitar);
  }
  const documento = {
    activeElement: null, hidden: false,
    getElementById: (id: string) => ids.get(id), createElement: () => new Elemento(),
    querySelectorAll: (q: string) => q === "[data-filtro]" ? filtros : todos().filter((e) => e.dataset.acao),
    addEventListener() {},
  };
  const chamadas: { url: string; opc: Opc }[] = [];
  const atual = snapshot();
  let transporte: (url: string, opc: Opc) => Promise<Resposta> = async () => resposta(structuredClone(atual));
  const contexto = vm.createContext({
    document: documento, Date, AbortSignal,
    fetch: (url: string, opc: Opc) => { chamadas.push({ url, opc }); return transporte(url, opc); },
    setTimeout: () => 1, clearTimeout() {}, setInterval() {},
  });
  vm.runInContext(script, contexto);
  await pausa();
  return {
    ids, filtros, chamadas, run: (s: string) => vm.runInContext(s, contexto),
    setTransporte: (fn: typeof transporte) => { transporte = fn; },
    check: (id: string) => todos().find((e) => e.dataset.acao === id)!,
  };
}

test("tela lê a fonte real, trata título como texto e respeita hábito automático", async () => {
  const t = await tela();
  assert.equal(t.chamadas[0].url, "/dados/rotina");
  assert.equal(t.ids.get("blocos")!.textContent.includes("<img src=x onerror=alert(1)>"), true);
  assert.equal(t.check("hsono").disabled, true);
  assert.equal(t.check("hagua").disabled, false);
  assert.match(t.check("hsono").attrs["aria-label"], /automaticamente/);
  t.filtros[2].eventos.click[0]();
  assert.match(t.ids.get("blocos")!.textContent, /Nenhum bloco neste filtro/);
});

test("check só muda depois de POST confirmado e releitura; o corpo inclui a identidade do bloco", async () => {
  const t = await tela();
  let confirmar!: (r: Resposta) => void;
  const novo = snapshot(); novo.rotina[0].done = true;
  t.setTransporte((url) => url === "/api/rotina" ? new Promise((resolve) => { confirmar = resolve; }) : Promise.resolve(resposta(novo)));
  const envio = t.check("r1").eventos.click[0]();
  assert.equal(t.check("r1").attrs["aria-pressed"], "false");
  assert.equal(t.check("r1").disabled, true);
  // Outro clique durante o envio não inicia uma segunda gravação.
  t.check("r1").eventos.click[0]();
  assert.equal(t.chamadas.filter((c) => c.opc.method === "POST").length, 1);
  const corpo = JSON.parse(t.chamadas.at(-1)!.opc.body!);
  assert.equal(corpo.date, date());
  assert.equal(corpo.line, 1);
  assert.equal(corpo.done, true);
  confirmar(resposta({ ok: true })); await envio;
  assert.equal(t.check("r1").attrs["aria-pressed"], "true");
  assert.equal(t.check("r1").disabled, false);
  assert.equal(t.ids.get("acao-status")!.textContent, "Alteração salva.");
});

test("falha ambígua mantém última leitura, bloqueia checks e só repete leitura", async () => {
  const t = await tela();
  t.setTransporte(async () => { throw new Error("Rede indisponível"); });
  await t.check("hagua").eventos.click[0]();
  assert.equal(t.check("hagua").attrs["aria-pressed"], "false");
  assert.equal(t.check("hagua").disabled, true);
  assert.match(t.ids.get("fonte-status")!.textContent, /última leitura/);
  assert.match(t.ids.get("acao-status")!.textContent, /Não foi possível confirmar/);
  const novo = snapshot(); novo.habitos[0].done = true;
  t.setTransporte(async () => resposta(novo));
  await t.run("atualizar()");
  assert.equal(t.check("hagua").attrs["aria-pressed"], "true");
  assert.equal(t.chamadas.filter((c) => c.opc.method === "POST").length, 1);
});

test("dia inválido é recusado e ausência de rotina mostra vazio", async () => {
  const t = await tela();
  t.setTransporte(async () => resposta({ ...snapshot(), date: "2000-01-01" }));
  await t.run("atualizar()");
  assert.equal(t.check("r1").disabled, true);
  assert.match(t.ids.get("fonte-status")!.textContent, /Dados do dia indisponíveis/);
  t.setTransporte(async () => resposta({ ...snapshot(), rotina: null, habitos: [], tarefas: [] }));
  await t.run("atualizar()");
  assert.match(t.ids.get("blocos")!.textContent, /Nenhuma rotina registrada/);
  assert.match(t.ids.get("tarefas")!.textContent, /Nenhuma tarefa/);
  assert.equal(t.ids.get("progresso")!.textContent, "—");
});
