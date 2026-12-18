// Todas as leituras e escritas usam um vault temporário, inclusive as rotas.
import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const root = mkdtempSync(path.join(tmpdir(), "carro-"));
const cwd = process.cwd();
process.env.JARVIS_VAULT = root;
// Isola também o estado do Google: nenhum token real ou acesso à rede nos testes.
process.chdir(root);
const v = await import("./vault.ts");
const c = await import("./carro.ts");
const { today } = await import("./life.ts");
const { reminderOps } = await import("./google.ts");
const { GET, POST } = await import("../app/api/carro/route.ts");
const hoje = "2026-10-29";
const file = "vida/carros/VEICULO.md";
const original = `---
placa: TESTE00
km_atual: 100000
km_atualizado_em: 2026-10-28
ipva_venc: 2026-10-29
seguro_venc: 2026-10-30
seguro_seguradora: Fictícia
licenciamento_venc: 2026-11-29
revisao_prox_km: 105000
revisao_prox_data: 2026-11-28
---
# Nota de teste

## Manutenções
| data | km | item | custo | oficina | quem paga |
| --- | ---: | --- | ---: | --- | --- |
| 2026-10-01 | 99000 | Óleo | R$ 1.234,56 | Oficina \\| Centro | Usuário |
| 2026-10-02 | 99500 | Óleo | 1234.56 |  | Usuário |
| 2026-10-03 | 99600 | Pneus |  | Outra | Família |

## Próximas trocas
| item | a cada km/meses | última vez | próxima |
| --- | --- | --- | --- |
| Óleo do motor | 10000 km / 12 meses | 90999 km / 2025-10-30 | 100999 km / 2026-10-30 |
| Pneus | 40000 km | 61001 km | 101001 km |
| Pastilhas de freio | | | 99000 km |

## Pendências
| item | oficina | quem paga |
| --- | --- | --- |
| Alinhar | Oficina \\| Centro | |

## Anotações
Texto que deve ficar igual.
`;
const escrever = (text = original) => writeFileSync(path.join(root, file), text);
const ler = () => readFileSync(path.join(root, file), "utf8");
const post = (json: unknown) => POST(new Request("http://localhost/api/carro", { method: "POST", body: JSON.stringify(json) }));

beforeEach(() => {
  process.chdir(cwd);
  rmSync(root, { recursive: true, force: true });
  for (const dir of ["vida/carros", "tarefas", "modelos"]) mkdirSync(path.join(root, dir), { recursive: true });
  process.chdir(root);
  writeFileSync(path.join(root, "modelos/Tarefa.md"), "---\ntipo: tarefa\nstatus: aberta\n---\n# {{title}}\n");
  escrever();
});
after(() => { process.chdir(cwd); rmSync(root, { recursive: true, force: true }); });

test("lê todos os campos; ausentes e seus estados ficam sem dado", () => {
  const r = c.lerCarro(hoje)!;
  assert.deepEqual(r.campos, {
    placa: "TESTE00", km_atual: "100000", km_atualizado_em: "2026-10-28",
    ipva_venc: "2026-10-29", seguro_venc: "2026-10-30", seguro_seguradora: "Fictícia",
    licenciamento_venc: "2026-11-29", revisao_prox_km: "105000", revisao_prox_data: "2026-11-28",
  });
  escrever("---\nplaca:\n---\n");
  const vazio = c.lerCarro(hoje)!;
  assert.equal(vazio.campos.placa, "sem dado");
  assert.equal(vazio.campos.km_atual, "sem dado");
  assert.ok(vazio.vencimentos.every((v) => v.estado === "sem dado"));
  assert.ok(Object.values(vazio.componentes).every((e) => e === "sem dado"));
  assert.equal(vazio.custos.total, "sem dado");
});

test("tabelas ignoram separador, preservam vazios e pipe escapado", () => {
  const r = c.lerCarro(hoje)!;
  assert.equal(r.manutencoes.length, 3);
  assert.equal(r.manutencoes[0].oficina, "Oficina | Centro");
  assert.equal(r.manutencoes[0].quem_paga, "Usuário");
  assert.equal(r.manutencoes[1].oficina, "sem dado");
  assert.equal(r.manutencoes[2].custo, "sem dado");
  assert.deepEqual(r.pendencias, { colunas: ["item", "oficina", "quem paga"], linhas: [["Alinhar", "Oficina | Centro", "sem dado"]], itens: [{ i: 0, texto: "Alinhar · Oficina | Centro", feita: false, lista: false }], lista: [] });
  escrever(original.replace(/## Pendências[\s\S]*?## Anotações/, "## Pendências\n- [ ] Investigar ruído\n- [x] Orçamento recebido\n\n## Anotações"));
  assert.deepEqual(c.lerCarro(hoje)!.pendencias.lista, ["[ ] Investigar ruído", "[x] Orçamento recebido"]);
});

test("datas civis de Brasília: hoje vencido, amanhã atenção, 31 dias ok", () => {
  const r = c.lerCarro(hoje)!;
  assert.deepEqual(r.vencimentos.slice(0, 3).map((v) => [v.dias_restantes, v.estado]), [[0, "vencido"], [1, "atenção"], [31, "ok"]]);
  assert.equal(c.diasRestantes("2026-02-30", hoje), "sem dado");
  assert.equal(c.diasRestantes("2026-03-01", "2026-02-28"), 1);
  assert.equal(c.diasRestantes("2028-03-01", "2028-02-28"), 2);
});

test("km e dias calculam saldos e componentes recebem o pior estado", () => {
  let r = c.lerCarro(hoje)!;
  assert.deepEqual(r.trocas.map((t) => [t.km_restantes, t.dias_restantes, t.estado]), [[999, 1, "atenção"], [1001, "sem dado", "ok"], [-1000, "sem dado", "vencido"]]);
  assert.equal(r.componentes.motor, "atenção");
  assert.equal(r.componentes.oleo, "atenção");
  assert.equal(r.componentes.freios, "vencido");
  assert.equal(r.componentes.bateria, "sem dado");
  escrever(original.replace("km_atual: 100000", "km_atual:"));
  r = c.lerCarro(hoje)!;
  assert.equal(r.trocas[1].km_restantes, "sem dado");
  assert.equal(r.trocas[1].estado, "sem dado");
  assert.equal(r.trocas[0].estado, "atenção");
});

test("soma custos BR e decimais por item sem somar ausentes", () => {
  const r = c.lerCarro(hoje)!;
  assert.equal(r.manutencoes[0].custo, "1234.56");
  assert.equal(r.custos.total, "2469.12");
  assert.equal(r.custos.sem_custo, 1);
  assert.deepEqual(r.custos.por_item, [{ nome: "Óleo", total: "2469.12", sem_custo: 0 }, { nome: "Pneus", total: "sem dado", sem_custo: 1 }]);
});

test("custo total começa em custo_desde", () => {
  escrever(ler().replace(/^---\n/, "---\ncusto_desde: 2999-01-01\n"));
  const r = c.lerCarro(hoje)!;
  assert.equal(r.custos.total, "sem dado");
  assert.deepEqual(r.custos.por_item, []);
  escrever();
});

test("limites exatos e pior estado entre vários itens atualizam os sete componentes", () => {
  escrever(original.replace(/## Próximas trocas[\s\S]*?## Pendências/, `## Próximas trocas
| item | a cada km/meses | última vez | próxima |
| --- | --- | --- | --- |
| Óleo do motor | | | 101000 km |
| Correia do motor | | | 100000 km |
| Pneu dianteiro | | | 101001 km |
| Fluido de freio | | | 2026-11-28 |
| Bateria | | | 2026-11-29 |
| Suspensão | | | 2026-10-28 |
| Escapamento | | | |

## Pendências`));
  const r = c.lerCarro(hoje)!;
  assert.deepEqual(r.componentes, { motor: "vencido", pneus: "ok", freios: "atenção", bateria: "ok", oleo: "atenção", suspensao: "vencido", escapamento: "sem dado" });
  assert.equal(r.trocas[0].km_restantes, 1000);
  assert.equal(r.trocas[1].km_restantes, 0);
  assert.equal(r.trocas[3].dias_restantes, 30);
});

test("POST recusa km regressivo, negativo, texto, fração e teto sem escrever", async () => {
  for (const km of [99999, -1, "100001", 100000.5, 2000001, null]) {
    const r = await post({ acao: "km", km });
    assert.equal(r.status, 400);
    assert.equal(typeof (await r.json()).error, "string");
    assert.equal(ler(), original);
  }
});

test("POST de km grava só os dois campos previstos, inclusive km igual", async () => {
  for (const km of [100000, 100010]) {
    assert.equal((await post({ acao: "km", km })).status, 200);
    assert.equal(ler(), original.replace("km_atual: 100000", `km_atual: ${km}`).replace("km_atualizado_em: 2026-10-28", `km_atualizado_em: ${today()}`));
  }
});

test("POST de manutenção acrescenta só a linha na seção certa", async () => {
  const r = await post({ acao: "manutencao", data: hoje, km: 100000, item: "Bateria", custo: "R$ 250,10", oficina: "Centro", quem_paga: "Usuário" });
  assert.equal(r.status, 200);
  assert.equal(ler(), original.replace("\n\n## Próximas trocas", "\n| 2026-10-29 | 100000 | Bateria | 250.10 | Centro | Usuário |\n\n## Próximas trocas"));
});

test("POST de manutenção preserva CRLF e linhas vazias ao fim da nota", async () => {
  const antes = original.replaceAll("\n", "\r\n") + "\r\n\r\n";
  escrever(antes);
  assert.equal((await post({ acao: "manutencao", data: hoje, km: 100000, item: "Bateria", custo: 250.10 })).status, 200);
  assert.equal(ler(), antes.replace("\r\n\r\n## Próximas trocas", "\r\n| 2026-10-29 | 100000 | Bateria | 250.10 | sem dado | sem dado |\r\n\r\n## Próximas trocas"));
});

test("manutenção inválida não injeta linhas nem aceita data impossível ou custo inválido", async () => {
  const base = { acao: "manutencao", data: hoje, km: 99000, item: "Óleo", custo: 10.25, oficina: "", quem_paga: "" };
  for (const alteracao of [{ item: "a|b" }, { oficina: "a\nb" }, { quem_paga: "a\rb" }, { data: "2026-02-30" }, { km: "1" }, { custo: "abc" }, { custo: "10\n" }, { custo: -1 }, { item: "" }]) {
    assert.equal((await post({ ...base, ...alteracao })).status, 400);
    assert.equal(ler(), original);
  }
  assert.equal((await post(base)).status, 200);
  assert.match(ler(), /\| 2026-10-29 \| 99000 \| Óleo \| 10\.25 \| sem dado \| sem dado \|/);
});

test("manutenção respeita a ordem das colunas da tabela existente", async () => {
  escrever("---\nkm_atual: 100000\n---\n## Manutenções\n| item | custo | data | km | oficina | quem paga |\n| --- | --- | --- | --- | --- | --- |\n");
  assert.equal((await post({ acao: "manutencao", data: hoje, km: 99000, item: "Óleo", custo: "", oficina: "", quem_paga: "" })).status, 200);
  assert.match(ler(), /\| Óleo \| sem dado \| 2026-10-29 \| 99000 \| sem dado \| sem dado \|/);
  assert.equal(c.lerCarro(hoje)!.manutencoes[0].item, "Óleo");
});

test("manutenção cria a tabela quando a seção falta sem perder o resto", async () => {
  escrever("---\nkm_atual: 100000\n---\n## Anotações\nPreservar.\n");
  assert.equal((await post({ acao: "manutencao", data: hoje, km: 99000, item: "Bateria" })).status, 200);
  assert.match(ler(), /## Anotações\nPreservar\.\n\n## Manutenções\n\| data/);
  assert.equal(c.lerCarro(hoje)!.manutencoes[0].item, "Bateria");
  assert.equal(c.lerCarro(hoje)!.custos.sem_custo, 1);
});

test("criação de prazos é idempotente até em tarefas concluídas e exclui mais de 30 dias", () => {
  const r = c.lerCarro(hoje)!;
  assert.equal(c.criarTarefasCarro(r), 3);
  assert.equal(c.criarTarefasCarro(r), 0);
  const tarefas = v.notes("tarefas");
  assert.deepEqual(tarefas.map((t) => t.data.carro_id).sort(), ["carro:ipva:2026-10-29", "carro:revisao:2026-11-28", "carro:seguro:2026-10-30"]);
  assert.equal(reminderOps(tarefas).length, 3);
  for (const t of tarefas) {
    assert.equal(t.data.hora, "09:00");
    v.setFields(t.file, { status: "feita" });
  }
  assert.equal(c.criarTarefasCarro(r), 0);
  assert.equal(ler(), original);
});

test("GET duas vezes cria somente uma tarefa por vencimento sem alterar o carro", async () => {
  escrever(`---\nipva_venc: ${today()}\n---\n`);
  const antes = ler();
  assert.equal((await GET()).status, 200);
  assert.equal((await GET()).status, 200);
  assert.equal(v.notes("tarefas").length, 1);
  assert.equal(v.notes("tarefas")[0].data.carro_id, `carro:ipva:${today()}`);
  assert.equal(ler(), antes);
});

test("prazo vencido também cria tarefa; trocar a data produz uma nova identidade", () => {
  escrever("---\nipva_venc: 2026-09-01\nlicenciamento_venc: 2026-11-29\n---\n");
  assert.equal(c.criarTarefasCarro(c.lerCarro(hoje)!), 1);
  assert.equal(v.notes("tarefas")[0].data.carro_id, "carro:ipva:2026-09-01");
  escrever("---\nipva_venc: 2026-10-30\nlicenciamento_venc: 2026-11-29\n---\n");
  assert.equal(c.criarTarefasCarro(c.lerCarro(hoje)!), 1);
  assert.deepEqual(v.notes("tarefas").map((t) => t.data.carro_id).sort(), ["carro:ipva:2026-09-01", "carro:ipva:2026-10-30"]);
});

test("nota ausente devolve vazio e operações não criam nota; caminhos privados são recusados", async () => {
  rmSync(path.join(root, file));
  assert.deepEqual(await (await GET()).json(), { vazio: true });
  assert.equal((await post({ acao: "km", km: 10 })).status, 400);
  for (const p of ["ia/segredo.md", "privado/nota.md", "vida/carros/../../ia/segredo.md"]) assert.throws(() => v.read(p), /bloqueada/);
});

test("POST de dados edita só os campos pedidos, apaga vazio e recusa data/km inválidos", async () => {
  assert.equal((await post({ acao: "dados", placa: "ABC1D23", ipva_venc: "2027-01-20", seguro_seguradora: "" })).status, 200);
  const t = ler();
  assert.match(t, /placa: ABC1D23/); assert.match(t, /ipva_venc: 2027-01-20/);
  assert.doesNotMatch(t, /seguro_seguradora/); assert.match(t, /km_atual: 100000/);
  const antes = ler();
  for (const ruim of [{ ipva_venc: "20/01/2027" }, { revisao_prox_km: "abc" }, { placa: "A\nB" }, { km_atual: "1" }, {}])
    assert.equal((await post({ acao: "dados", ...ruim })).status, 400);
  assert.equal(ler(), antes);
});

test("POST de troca e pendência acrescentam nas seções e criam a tabela quando falta", async () => {
  assert.equal((await post({ acao: "troca", item: "Velas", intervalo: "40000 km", proxima: "145000 km" })).status, 200);
  assert.match(ler(), /\| Velas \| 40000 km \| sem dado \| 145000 km \|\n\n## Pendências/);
  assert.equal((await post({ acao: "pendencia", item: "Trocar palhetas" })).status, 200);
  assert.match(ler(), /- Trocar palhetas/);
  const i = c.lerCarro(hoje)!.pendencias.itens.findIndex((x) => x.texto === "Trocar palhetas");
  assert.equal((await post({ acao: "pendencia_feita", indice: i, feita: true })).status, 200);
  assert.match(ler(), /- \[x\] Trocar palhetas/);
  assert.equal((await post({ acao: "pendencia", indice: i, item: "Trocar palhetas dianteiras" })).status, 200);
  assert.match(ler(), /- \[x\] Trocar palhetas dianteiras/);
  assert.equal((await post({ acao: "pendencia_feita", indice: i, feita: false })).status, 200);
  assert.match(ler(), /- \[ \] Trocar palhetas dianteiras/);
  assert.equal((await post({ acao: "pendencia_feita", indice: 99, feita: true })).status, 400);
  const m0 = c.lerCarro(hoje)!.manutencoes;
  assert.equal(m0.every((m) => !m.pago), true);
  assert.equal((await post({ acao: "manutencao_paga", indice: 0, pago: true })).status, 200);
  const l = c.lerCarro(hoje)!;
  assert.equal(l.manutencoes[0].pago, true);
  assert.match(ler(), /\| pago \|/);
  assert.equal((await post({ acao: "manutencao_paga", indice: 99, pago: true })).status, 400);
  assert.equal((await post({ acao: "troca", item: "a|b" })).status, 400);
  assert.equal((await post({ acao: "pendencia", item: "" })).status, 400);
  escrever("---\nplaca: X\n---\n# Só isso\n");
  assert.equal((await post({ acao: "troca", item: "Óleo", proxima: "2027-01-01" })).status, 200);
  assert.match(ler(), /## Próximas trocas\n\| item \| a cada km\/meses \| última vez \| próxima \|\n\| --- \| --- \| --- \| --- \|\n\| Óleo \|/);
});

test("editar e remover registros por índice; índice ruim não grava", async () => {
  assert.equal((await post({ acao: "manutencao", indice: 1, data: hoje, km: 99501, item: "Óleo 2", custo: "10,00", oficina: "X", quem_paga: "Usuário" })).status, 200);
  assert.match(ler(), /\| 2026-10-29 \| 99501 \| Óleo 2 \| 10\.00 \| X \| Usuário \|/);
  assert.equal((await post({ acao: "remover", secao: "Manutenções", indice: 0 })).status, 200);
  assert.doesNotMatch(ler(), /1234,56/); assert.match(ler(), /## Próximas trocas/);
  assert.equal(c.lerCarro(hoje)!.manutencoes.length, 2);
  assert.equal((await post({ acao: "troca", indice: 0, item: "Óleo do motor", intervalo: "5000 km", proxima: "105000 km" })).status, 200);
  assert.match(ler(), /\| Óleo do motor \| 5000 km \| sem dado \| 105000 km \|/);
  assert.equal((await post({ acao: "remover", secao: "Pendências", indice: 0 })).status, 200);
  assert.equal(c.lerCarro(hoje)!.pendencias.itens.length, 0); assert.match(ler(), /## Anotações\nTexto que deve ficar igual\./);
  const antes = ler();
  for (const ruim of [{ secao: "Manutenções", indice: 9 }, { secao: "Manutenções", indice: -1 }, { secao: "Anotações", indice: 0 }, { secao: "Manutenções" }])
    assert.equal((await post({ acao: "remover", ...ruim })).status, 400);
  assert.equal((await post({ acao: "pendencia", indice: 5, item: "x" })).status, 400);
  assert.equal(ler(), antes);
});
