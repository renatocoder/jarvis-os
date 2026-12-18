import { test } from "node:test";
import assert from "node:assert/strict";
import { colunaTarefa, estadoTarefaPendente, montarKanban, statusAgente, type TarefaPendente } from "./ia-painel.ts";
import { estadoNos } from "./ia-fases.ts";

const fase = { fornecedor: "claude", fim: null };
const rodando = (fases?: typeof fase[]) => ({ dev: "claude", pedido: "pedido", fases });
const task = (overrides: Partial<TarefaPendente> = {}) => ({ id: "t1", dev: "claude", pedido: "pedido", nivel: "M", gateOk: true, ...overrides });
const hist = (resultado: string, id = "h1") => ({ id, resultado, pedido: "pedido", nivel: "P", dev: "codex" });

test("colunaTarefa classifica tarefas rodando, pendentes e históricas", () => {
  assert.equal(colunaTarefa({ origem: "rodando", fases: [] }), "fila");
  assert.equal(colunaTarefa({ origem: "rodando", fases: undefined }), "fila");
  assert.equal(colunaTarefa({ origem: "rodando", fases: [fase] }), "andamento");
  assert.equal(colunaTarefa({ origem: "task", gateOk: true }), "aprovacao");
  assert.equal(colunaTarefa({ origem: "task", gateOk: true, fases: [fase] }), "aprovacao");
  assert.equal(colunaTarefa({ origem: "task", gateOk: true, bloqueio: "base mudou" }), "bloqueadas");
  assert.equal(colunaTarefa({ origem: "task", gateOk: false }), "bloqueadas");
  assert.equal(colunaTarefa({ origem: "task", gateOk: true, automatico: true }), "andamento");
  assert.equal(colunaTarefa({ origem: "task", gateOk: false, revisaoOk: false, automatico: true }), "andamento");
  assert.equal(colunaTarefa({ origem: "task", gateOk: true, revisaoOk: false, nivel: "P" }), "aprovacao");
  assert.equal(colunaTarefa({ origem: "task", gateOk: true, revisaoOk: false, nivel: "M" }), "bloqueadas");
  assert.equal(colunaTarefa({ origem: "historico", resultado: "aprovada e publicada" }), "aprovadas");
  assert.equal(colunaTarefa({ origem: "historico", resultado: "aprovada, build falhou" }), "bloqueadas");
  assert.equal(colunaTarefa({ origem: "historico", resultado: "aprovada, não publicada" }), "bloqueadas");
  assert.equal(colunaTarefa({ origem: "historico", resultado: "aprovada e publicada", bloqueio: "erro" }), "bloqueadas");
  assert.equal(colunaTarefa({ origem: "historico", resultado: "bloqueada: conflito" }), "bloqueadas");
  assert.equal(colunaTarefa({ origem: "historico", resultado: "recusada" }), "recusadas");
  assert.equal(colunaTarefa({ origem: "historico", resultado: "não rodou: x" }), "bloqueadas");
});

test("montarKanban mantém seis colunas vazias na ordem", () => {
  assert.deepEqual(montarKanban([], [], []).map((c) => [c.id, c.rotulo, c.tarefas]), [
    ["fila", "Na fila", []], ["andamento", "Em andamento", []], ["aprovacao", "Aguardando aprovação", []],
    ["bloqueadas", "Bloqueadas ou com falha", []], ["aprovadas", "Aprovadas", []], ["recusadas", "Recusadas", []],
  ]);
});

test("montarKanban mantém bloqueios e falhas fora da aprovação", () => {
  const result = montarKanban([], [task({ bloqueio: "base mudou" }), task({ id: "t2", gateOk: false }), task({ id: "t3", automatico: true })], [hist("aprovada, não publicada"), hist("aprovada", "h1"), hist("recusada", "h2")]);
  assert.equal(result.find((c) => c.id === "bloqueadas")?.tarefas.length, 3);
  assert.equal(result.find((c) => c.id === "andamento")?.tarefas.length, 1);
  assert.equal(result.find((c) => c.id === "aprovacao")?.tarefas.length, 0);
  assert.equal(result.find((c) => c.id === "aprovadas")?.tarefas.length, 0);
  assert.equal(result.find((c) => c.id === "recusadas")?.tarefas.length, 1);
});

test("automática aguardando validação permanece em andamento até haver bloqueio explícito", () => {
  const aguardando = task({ automatico: true, gateOk: false, revisaoOk: false });
  assert.deepEqual(estadoTarefaPendente(aguardando), { modo: "rodando" });
  assert.deepEqual(estadoTarefaPendente({ ...aguardando, gateOk: true, revisaoOk: true }), { modo: "rodando" });
  const bloqueada = { ...aguardando, bloqueio: "gate não aprovado" };
  assert.equal(colunaTarefa({ ...bloqueada, origem: "task" }), "bloqueadas");
  assert.deepEqual(estadoTarefaPendente(bloqueada), { modo: "falha", falhaEm: "gate" });
});

test("gráfico respeita dispensa de revisão no nível P e falha real nos demais níveis", () => {
  const fases = [{ fase: "gate", fornecedor: "local", inicio: 0, fim: 10 }];
  const p = estadoTarefaPendente(task({ nivel: "P", revisaoOk: false }));
  assert.deepEqual(p, { modo: "aprovacao" });
  assert.equal(estadoNos(fases, p.modo, 20, p.falhaEm).at(-1)?.estado, "ativo");
  const m = estadoTarefaPendente(task({ revisaoOk: false }));
  assert.deepEqual(m, { modo: "falha", falhaEm: "revisão" });
  const nos = estadoNos(fases, m.modo, 20, m.falhaEm);
  assert.equal(nos.find((n) => n.etapa === "revisão")?.estado, "falha");
  assert.equal(nos.at(-1)?.estado, "futuro");
  assert.deepEqual(estadoTarefaPendente(task({ nivel: "P", gateOk: false })), { modo: "falha", falhaEm: "gate" });
  assert.deepEqual(estadoTarefaPendente(task({ nivel: "P", revisaoOk: false, bloqueio: "base mudou" })), { modo: "falha", falhaEm: "aprovação" });
});

test("montarKanban deduplica histórico e oculta ids ativos", () => {
  const result = montarKanban([], [task()], [hist("aprovada e publicada", "dup"), hist("aprovada", "dup"), hist("aprovada", "t1")]);
  assert.equal(result.find((c) => c.id === "aprovadas")?.tarefas.length, 1);
  assert.equal(result.find((c) => c.id === "aprovacao")?.tarefas[0].id, "t1");
});

test("montarKanban corta pedidos acima de 80 caracteres", () => {
  const result = montarKanban([], [task({ pedido: "x".repeat(120) }), task({ id: "t2", pedido: "y".repeat(80) })], []);
  const cards = result.find((c) => c.id === "aprovacao")!.tarefas;
  assert.equal(cards[0].pedido, `${"x".repeat(80)}…`);
  assert.equal(cards[1].pedido, "y".repeat(80));
});

test("statusAgente respeita precedência e estados das sessões", () => {
  assert.equal(statusAgente("codex", [], [task({ dev: "codex" })], []), "Precisa de você");
  assert.equal(statusAgente("claude", [rodando([fase])], [], [{ state: "waiting" }]), "Precisa de você");
  assert.equal(statusAgente("claude", [rodando([fase])], [], []), "Trabalhando");
  assert.equal(statusAgente("gemini", [rodando([{ fornecedor: "gemini", fim: null }])], [], []), "Trabalhando");
  assert.equal(statusAgente("claude", [], [], [{ state: "busy" }]), "Esperando");
  assert.deepEqual(["claude", "codex", "gemini"].map((n) => statusAgente(n as "claude" | "codex" | "gemini", [], [], [])), ["Parado", "Parado", "Parado"]);
});
