import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { EntradaCerebro, SaidaCerebro, Tool } from "./cerebro.ts";
import { CerebroErro, criarProvedorFalso, pensarCom, validarEntrada, validarSaida } from "./cerebro.ts";

// Catálogo recebido do chamador: nenhum teste importa as integrações reais.
const TOOLS: Tool[] = [{
  type: "function",
  function: {
    name: "criar_tarefa",
    description: "Criar uma tarefa",
    parameters: {
      type: "object",
      properties: { titulo: { type: "string", description: "Título" } },
      required: ["titulo"],
    },
  },
}];
const entrada = (): EntradaCerebro => ({ pedido: "O que tenho hoje?", historico: [], tools: TOOLS });
const ferramenta = TOOLS[0].function.name;
const fallback: SaidaCerebro = {
  tipo: "esclarecer", pergunta: "Não consegui entender a resposta. Pode reformular o pedido?",
};

test("resultados: até quatro retornos, cada texto com até 500 caracteres e filtro de resumo", async () => {
  const resultado = { nome: ferramenta, texto: "Tarefa criada." };
  for (const resultados of [[], [resultado], Array.from({ length: 4 }, () => ({ ...resultado, texto: "x".repeat(500) }))]) {
    assert.deepEqual(validarEntrada({ ...entrada(), resultados }).resultados, resultados);
  }
  assert.equal(Object.hasOwn(validarEntrada(entrada()), "resultados"), false);
  const provedor = criarProvedorFalso([]);
  for (const resultados of [
    null, {}, Array(1), Array(5).fill(resultado), [null],
    [{ ...resultado, texto: "x".repeat(501) }], [{ ...resultado, texto: "" }],
    [{ ...resultado, texto: "SEGREDO_PESSOAL /data/jarvis.db" }],
    [{ ...resultado, texto: "ia/nota.md" }], [{ ...resultado, texto: "privado/nota.md" }],
    [{ ...resultado, texto: 'SEGREDO_PESSOAL {"amount": 10}' }],
    [{ ...resultado, texto: "2026-10-01 SEGREDO_PESSOAL -100.00\n2026-10-02 Café -20.00\n2026-10-03 Loja -30.00" }],
    [{ ...resultado, nome: "ia/nota.md" }], [{ ...resultado, nome: "" }],
    [{ ...resultado, extra: "SEGREDO_PESSOAL" }],
    [{ nome: ferramenta }], [{ ...resultado, texto: 12 }],
  ]) {
    await assert.rejects(pensarCom(provedor, { ...entrada(), resultados }), CerebroErro);
  }
  await assert.rejects(pensarCom(provedor, { ...entrada(), historico: [{ role: "tool", content: "retorno" }] }), CerebroErro);
  assert.deepEqual(provedor.entradas, []);
});

test("privacidade: qualquer campo extra é recusado antes de chamar o provedor", async () => {
  const provedor = criarProvedorFalso([{ tipo: "responder", texto: "Olá" }]);
  for (const chave of ["extrato", "transacoes", "vault", "data", "ia", "privado", "contexto", "arquivos", "caminho", "inocente"]) {
    await assert.rejects(pensarCom(provedor, { ...entrada(), [chave]: "PRIVADO" }), CerebroErro);
  }
  assert.deepEqual(provedor.entradas, []);
});

test("privacidade: resumos aceitam só texto limitado sem referências proibidas", async () => {
  const provedor = criarProvedorFalso([]);
  for (const campo of ["summaryForAI", "lifeSummary"] as const) {
    for (const resumo of [{ saldo: 10 }, [], null, 42, "privado/nota.md", "data/jarvis.db",
      "jarvis.db", "ia/segredo.md", "/DATA/arquivo", "x".repeat(16001), "á".repeat(8001)]) {
      assert.throws(() => validarEntrada({ ...entrada(), [campo]: resumo }), CerebroErro);
      await assert.rejects(pensarCom(provedor, { ...entrada(), [campo]: resumo }), CerebroErro);
    }
    for (const resumo of ["", "Saldo agregado: R$ 10,00", "x".repeat(16000), "á".repeat(8000)]) {
      assert.equal(validarEntrada({ ...entrada(), [campo]: resumo })[campo], resumo);
    }
    assert.equal(Object.hasOwn(validarEntrada(entrada()), campo), false);
    assert.equal(Object.hasOwn(validarEntrada({ ...entrada(), [campo]: undefined }), campo), false);
  }
  assert.deepEqual(provedor.entradas, []);
});

test("privacidade: os quatro casos de recusa não chegam ao provedor", async () => {
  const provedor = criarProvedorFalso([]);
  const proibidas: EntradaCerebro[] = [
    { ...entrada(), pedido: "Leia data/jarvis.db" },
    { ...entrada(), historico: [{ role: "user", content: "Obsidian Vault/privado/x.md" }] },
    { ...entrada(), lifeSummary: "ia/" },
    { ...entrada(), summaryForAI: JSON.stringify({ transactions: [{ amount: -20 }] }) },
  ];
  for (const proibida of proibidas) {
    await assert.rejects(pensarCom(provedor, proibida), CerebroErro);
    assert.equal(provedor.entradas.length, 0);
  }
});

test("privacidade: extratos serializados, linhas de transações e caminhos alternativos são recusados", async () => {
  const provedor = criarProvedorFalso([]);
  const resumos = [
    JSON.stringify({ amount: -10 }),
    JSON.stringify({ agregado: { transactions: ["PRIVADO"] } }),
    'Resumo: {"transactions": ["PRIVADO"]}',
    "2026-10-01 Mercado -100.00\n2026-10-02 Café -20.00\n2026-10-03 Loja -30.00",
    "01/10/2026 Mercado R$ 100,00\n02/10/2026 Café R$ 20,00\n03/10/2026 Loja R$ 30,00",
    "C:\\data\\arquivo", "C:\\privado\\nota.md", "ia\\segredo.md",
    "/vault/ia/segredo.md", "/vault/privado/nota.md", "Conteúdo de Obsidian Vault",
  ];
  for (const campo of ["summaryForAI", "lifeSummary"]) {
    for (const resumo of resumos) {
      await assert.rejects(pensarCom(provedor, { ...entrada(), [campo]: resumo }), CerebroErro);
    }
  }
  assert.deepEqual(provedor.entradas, []);
});

test("privacidade: recusa referências também antes dos cortes do histórico", async () => {
  const provedor = criarProvedorFalso([]);
  const historico: EntradaCerebro["historico"] = Array.from({ length: 10 }, () => ({ role: "user", content: "Olá" }));
  historico[0].content = "./data/arquivo";
  await assert.rejects(pensarCom(provedor, { ...entrada(), historico }), CerebroErro);
  await assert.rejects(pensarCom(provedor, {
    ...entrada(), historico: [{ role: "user", content: "x".repeat(2000) + "/vault/privado/x.md" }],
  }), CerebroErro);
  assert.deepEqual(provedor.entradas, []);
});

test("perguntas sobre gastos e extrato com resumos legítimos são permitidas", async () => {
  const resposta: SaidaCerebro = { tipo: "responder", texto: "Você gastou R$ 120,00." };
  const provedor = criarProvedorFalso(() => resposta);
  for (const pedido of ["quanto gastei esse mês", "Quanto gastei no extrato?"]) {
    const e = {
      ...entrada(), pedido, summaryForAI: "Gastos no mês: R$ 120,00",
      lifeSummary: "Estudar IA e revisar agenda. Data: amanhã.",
    };
    assert.deepEqual(await pensarCom(provedor, e), resposta);
    assert.deepEqual(provedor.entradas.at(-1), e);
  }
  assert.equal(provedor.entradas.length, 2);
});

test("data/hora e barras na linguagem comum não são caminhos privados", async () => {
  const resposta = { tipo: "responder", texto: "Certo." } as const;
  const provedor = criarProvedorFalso(() => resposta);
  for (const pedido of ["Mudar data/hora da reunião", "data/hora: 10/11 às 15h", "leia/escreva"]) {
    assert.deepEqual(await pensarCom(provedor, { ...entrada(), pedido }), resposta);
    assert.equal(validarEntrada({ ...entrada(), summaryForAI: pedido }).summaryForAI, pedido);
    assert.equal(validarEntrada({ ...entrada(), historico: [{ role: "user", content: pedido }] }).historico[0].content, pedido);
  }
});

test("caminhos privados continuam recusados com prefixos e no começo do texto", async () => {
  const provedor = criarProvedorFalso([]);
  for (const pedido of ["./data/x", "/home/r/jarvis/data/x", "C:\\data\\arquivo", "data/jarvis.db",
    "data/execucoes.json", "data/outro.json", "ia/", "ia/segredo.md", "/vault/ia/x", "privado/nota.md"]) {
    await assert.rejects(pensarCom(provedor, { ...entrada(), pedido }), CerebroErro);
  }
  assert.deepEqual(provedor.entradas, []);
});

test("privacidade: campos ocultos, símbolos e getters são recusados sem ler o valor", async () => {
  let leituras = 0;
  const provedor = criarProvedorFalso([]);
  const invalidas = [
    Object.defineProperty(entrada(), "extrato", { value: "PRIVADO" }),
    { ...entrada(), [Symbol("extrato")]: "PRIVADO" },
    Object.defineProperty(entrada(), "pedido", { get() { leituras++; return "PRIVADO"; } }),
    { ...entrada(), historico: [Object.defineProperty({ role: "user", content: "Olá" }, "vault", { value: "PRIVADO" })] },
  ];
  for (const invalida of invalidas) await assert.rejects(pensarCom(provedor, invalida), CerebroErro);
  assert.equal(leituras, 0);
  assert.deepEqual(provedor.entradas, []);
});

test("privacidade: histórico fechado e protótipos indevidos são recusados", async () => {
  class EntradaDeClasse {
    pedido = "Olá";
    historico = [];
    tools = TOOLS;
  }
  const invalidas = [
    { ...entrada(), historico: [{ role: "user", content: "Olá", extrato: "PRIVADO" }] },
    { ...entrada(), __proto__: { extrato: "PRIVADO" } },
    JSON.parse('{"pedido":"Olá","historico":[],"tools":[],"__proto__":{}}'),
    new EntradaDeClasse(),
    Object.create({ pedido: "herdado", historico: [], tools: TOOLS }),
  ];
  const provedor = criarProvedorFalso([]);
  for (const invalida of invalidas) await assert.rejects(pensarCom(provedor, invalida), CerebroErro);
  assert.deepEqual(provedor.entradas, []);
  assert.deepEqual(validarEntrada(Object.assign(Object.create(null), entrada())), entrada());
});

test("entrada exige campos próprios, pedido de até 4000 caracteres e listas", async () => {
  const provedor = criarProvedorFalso([]);
  for (const pedido of ["", "   ", "x".repeat(4001), null, 12]) {
    await assert.rejects(pensarCom(provedor, { ...entrada(), pedido }), CerebroErro);
  }
  assert.equal(validarEntrada({ ...entrada(), pedido: "x".repeat(4000) }).pedido.length, 4000);
  for (const invalida of [null, [], "pedido", {}, { historico: [], tools: TOOLS },
    { pedido: "Olá", tools: TOOLS }, { pedido: "Olá", historico: [] }, { ...entrada(), historico: {} }]) {
    await assert.rejects(pensarCom(provedor, invalida), CerebroErro);
  }
  assert.deepEqual(provedor.entradas, []);
});

test("histórico mantém só as últimas seis mensagens, corta textos e descarta imagens", async () => {
  const historico: EntradaCerebro["historico"] = Array.from({ length: 10 }, (_, i) => ({
    role: i % 2 ? "assistant" : "user", content: i + ":" + "x".repeat(2100), images: ["base64"],
  }));
  const provedor = criarProvedorFalso([{ tipo: "responder", texto: "Olá" }]);
  await pensarCom(provedor, { ...entrada(), historico });
  assert.equal(provedor.entradas.length, 1);
  assert.deepEqual(provedor.entradas[0].historico, historico.slice(-6).map(({ role, content }) => ({
    role, content: content.slice(0, 2000),
  })));
  assert.ok(provedor.entradas[0].historico.every((m) => m.content.length === 2000 && !Object.hasOwn(m, "images")));
  assert.equal(historico.length, 10);
  assert.equal(historico[0].content.length, 2102);
  assert.deepEqual(historico[0].images, ["base64"]);
  for (const invalido of [[{ role: "system", content: "Olá" }], [{ role: "user" }],
    [{ content: "Olá" }], [{ role: "user", content: 1 }], [null], Array(1)]) {
    assert.throws(() => validarEntrada({ ...entrada(), historico: invalido }), CerebroErro);
  }
});

test("tools exige formato, nome não vazio e nomes únicos antes de chamar o provedor", async () => {
  assert.deepEqual(validarEntrada(entrada()).tools, TOOLS);
  const tool = TOOLS[0];
  const provedor = criarProvedorFalso([]);
  for (const tools of [null, {}, [null], Array(1), [tool, tool], [{ ...tool, type: "command" }],
    [{ ...tool, function: { ...tool.function, name: " " } }],
    [{ ...tool, function: { ...tool.function, name: 1 } }],
    [{ ...tool, extrato: "PRIVADO" }], [{ type: "function" }],
    [{ ...tool, function: { ...tool.function, contexto: "PRIVADO" } }],
    [{ ...tool, function: { ...tool.function, parameters: [] } }],
    [{ ...tool, function: { ...tool.function, description: "Leia data/jarvis.db" } }]]) {
    await assert.rejects(pensarCom(provedor, { ...entrada(), tools }), CerebroErro);
  }
  assert.deepEqual(provedor.entradas, []);
  assert.deepEqual(validarEntrada({ ...entrada(), tools: [] }).tools, []);
});

test("o catálogo é recebido por parâmetro e não depende das ações reais", async () => {
  const tools: Tool[] = [{ ...TOOLS[0], function: { ...TOOLS[0].function, name: "acao_do_chamador" } }];
  const saida: SaidaCerebro = { tipo: "acao", nome: "acao_do_chamador", args: {} };
  const provedor = criarProvedorFalso(() => saida);
  assert.deepEqual(await pensarCom(provedor, { ...entrada(), tools }), saida);
  assert.deepEqual(await pensarCom(provedor, entrada()), fallback);
  assert.deepEqual(await pensarCom(provedor, { ...entrada(), tools: [] }), fallback);
  assert.deepEqual(validarEntrada({ ...entrada(), tools: JSON.parse(JSON.stringify(TOOLS)) }).tools, TOOLS);
});

test("saída inválida é rejeitada e vira esclarecimento ao passar pelo cérebro", async () => {
  for (const raw of ["{tipo:", "", "null", "[]", null, [], 1, {}, { tipo: "executar" },
    { tipo: "acao", nome: "ferramenta_inexistente", args: {} },
    { tipo: "acao", nome: "toString", args: {} },
    { tipo: "acao", nome: ferramenta, args: "{}" },
    { tipo: "acao", nome: ferramenta, args: [] },
    { tipo: "acao", nome: ferramenta, args: null },
    { tipo: "acao", nome: ferramenta, args: new Date() },
    { tipo: "acao", nome: ferramenta }, { tipo: "acao", args: {} },
    { tipo: "responder" }, { tipo: "responder", texto: " " },
    { tipo: "esclarecer" }, { tipo: "esclarecer", pergunta: "" },
    { tipo: "responder", texto: 1 }, { tipo: "esclarecer", pergunta: null },
    { tipo: "responder", texto: "Olá", extra: true },
    { tipo: "esclarecer", pergunta: "Qual?", extra: true },
    { tipo: "acao", nome: ferramenta, args: {}, extra: true },
    { tipo: "responder", texto: "Olá", __proto__: { extra: true } }]) {
    assert.throws(() => validarSaida(raw, TOOLS), CerebroErro);
    const provedor = criarProvedorFalso([raw]);
    assert.deepEqual(await pensarCom(provedor, entrada()), fallback);
    assert.equal(provedor.entradas.length, 1);
  }
  const acao = { tipo: "acao", nome: ferramenta, args: {} };
  assert.throws(() => validarSaida(acao, []), CerebroErro);
  assert.deepEqual(await pensarCom(criarProvedorFalso([acao]), { ...entrada(), tools: [] }), fallback);
});

test("os três tipos de saída passam como JSON ou objeto com os campos exatos", async () => {
  const saidas: SaidaCerebro[] = [
    { tipo: "responder", texto: "Olá" },
    { tipo: "acao", nome: ferramenta, args: { titulo: "Estudar" } },
    { tipo: "esclarecer", pergunta: "Qual horário?" },
  ];
  for (const saida of saidas) {
    for (const raw of [saida, JSON.stringify(saida)]) {
      assert.deepEqual(validarSaida(raw, TOOLS), saida);
      const recebida = await pensarCom(criarProvedorFalso([raw]), entrada());
      assert.equal(recebida.tipo, saida.tipo);
      assert.deepEqual(recebida, saida);
      assert.notEqual(recebida, raw);
    }
  }
});

test("provedor falso preserva ordem, registra entradas e trata falta de respostas", async () => {
  const saidas: SaidaCerebro[] = [
    { tipo: "responder", texto: "Olá" },
    { tipo: "acao", nome: ferramenta, args: {} },
    { tipo: "esclarecer", pergunta: "Qual?" },
  ];
  const provedor = criarProvedorFalso([JSON.stringify(saidas[0]), saidas[1], saidas[2]]);
  for (const saida of saidas) assert.deepEqual(await pensarCom(provedor, entrada()), saida);
  assert.deepEqual(provedor.entradas, [entrada(), entrada(), entrada()]);
  assert.deepEqual(Object.keys(provedor.entradas[0]).sort(), ["historico", "pedido", "tools"]);
  assert.deepEqual(await pensarCom(provedor, entrada()), fallback);
});

test("exceções do provedor são tratadas sem vazar mensagem nem stack", async () => {
  const erro = new Error("SEGREDO_DO_PROVEDOR");
  erro.stack = "STACK_PRIVADA";
  for (const provedor of [criarProvedorFalso([erro]), criarProvedorFalso(() => { throw erro; })]) {
    const saida = await pensarCom(provedor, entrada());
    assert.deepEqual(saida, fallback);
    assert.doesNotMatch(JSON.stringify(saida), /SEGREDO_DO_PROVEDOR|STACK_PRIVADA/);
    assert.equal(provedor.entradas.length, 1);
  }
});

test("o provedor não pode ampliar nem renomear a lista de ações permitidas", async () => {
  const novoNome = "acao_nao_autorizada";
  const provedor = criarProvedorFalso((e) => {
    e.tools.push({ ...TOOLS[0], function: { ...TOOLS[0].function, name: novoNome } });
    return { tipo: "acao", nome: novoNome, args: {} };
  });
  assert.deepEqual(await pensarCom(provedor, { ...entrada(), tools: [] }), fallback);
  assert.deepEqual(provedor.entradas[0].tools, []);
  const renomear = criarProvedorFalso((e) => {
    e.tools[0].function.name = novoNome;
    return { tipo: "acao", nome: novoNome, args: {} };
  });
  assert.deepEqual(await pensarCom(renomear, entrada()), fallback);
  assert.equal(TOOLS[0].function.name, ferramenta);
});

test("cérebro não importa valores de ações nem dos módulos de dados e integrações", () => {
  const codigo = readFileSync(new URL("./cerebro.ts", import.meta.url), "utf8");
  assert.doesNotMatch(codigo,
    /^\s*import\s+(?!type\b)(?:[^;]*?\sfrom\s*)?["']\.\/(?:acoes|data|vault|life|roteador)(?:\.ts)?["']/m);
  assert.doesNotMatch(codigo, /\b(?:import\s*\(|require\s*\()\s*["']\.\/acoes(?:\.ts)?["']/);
  assert.match(codigo, /import type \{ ChatMsg \} from "\.\/chat-limits\.ts"/);
});
