import { test } from "node:test";
import assert from "node:assert/strict";
import { ehPesquisa, rotear, validarDecisao, type MensagemRota } from "./roteador.ts";
import { criarProvedorFalso } from "./cerebro.ts";
const projetos = ["jarvis", "webapp"];
const modelo = (objeto: unknown): typeof fetch => async () => Response.json({ message: { content: JSON.stringify(objeto) } });

test("pesquisa e conhecimento com ou sem interrogação dispensam Jev e Ollama, mesmo após pergunta", async () => {
  let chamadas = 0;
  const buscar: typeof fetch = async () => { chamadas++; throw new Error("nenhuma rede permitida"); };
  const perguntas = ["quem ganhou a copa de 2022", "o que é fotossíntese", "pesquisa preço do Civic 2014",
    "procura na internet Civic", "buscar fotossíntese", "quem foi Machado de Assis", "quem inventou o rádio",
    "quem descobriu o Brasil", "o que são células", "o que foi a revolução francesa", "o que significa DNA",
    "quando foi a independência", "quando nasceu Machado", "quando morreu Machado", "onde fica Recife",
    "qual é a capital da França", "qual foi a capital do Brasil", "quantos planetas existem", "quantos habitantes tem Recife",
    "quanto mede o Everest", "quantos lados têm os triângulos", "quem é Machado de Assis", "o que é a luz", "quem inventou a lâmpada",
    "qual é a cotação do dólar", "como está o clima hoje", "placar do jogo do Sport", "de onde veio o ditado a cobra vai fumar"];
  for (const pergunta of perguntas) {
    for (const pedido of [pergunta, `${pergunta}?`]) {
      for (const historico of [[], [{ role: "user", content: "DADO_PRIVADO" }, { role: "assistant", content: "Qual botão?" }]] as MensagemRota[][]) {
        assert.equal(ehPesquisa(pedido), true, pedido);
        assert.deepEqual(await rotear(pedido, historico, projetos, buscar), { rota: "chat" });
      }
    }
  }
  assert.equal(chamadas, 0);
});

test("conhecimento não vira esclarecer, e pedidos pessoais ou técnicos preservam o fluxo atual", () => {
  assert.deepEqual(validarDecisao({ rota: "esclarecer", pergunta: "O que você quer?" }, "o que é X", projetos), { rota: "chat" });
  for (const pedido of ["liga a luz", "adiciona botão no Jarvis", "o que tenho hoje", "quanto gastei",
    "pesquisa meus gastos", "pesquisa meus dados", "busca no extrato", "o que é minha tarefa", "pesquisa código do Jarvis",
    "pesquisa X e liga a luz", "pesquisa como implementar botão no Jarvis"]) {
    assert.equal(ehPesquisa(pedido), false, pedido);
  }
});
test("dispositivos são chat e código usa o projeto explícito", async () => {
  assert.deepEqual(await rotear("liga a tomada", [], projetos, modelo({ rota: "chat" })), { rota: "chat" });
  assert.deepEqual(await rotear("adiciona botão X no Jarvis", [], projetos, modelo({ rota: "flow", pedidoTecnico: "Adicionar botão X" })), { rota: "flow", projeto: "jarvis", pedidoTecnico: "Adicionar botão X" });
  assert.equal((await rotear("corrige o WebApp", [], projetos, modelo({ rota: "flow", projeto: "webapp", pedidoTecnico: "Corrigir WebApp" }))).rota, "flow");
  assert.equal(validarDecisao({ rota: "flow", projeto: "webapp", pedidoTecnico: "Adicionar X" }, "adiciona botão", projetos).rota, "esclarecer");
  assert.equal(validarDecisao({ rota: "flow", projeto: "webapp", pedidoTecnico: "Corrigir WebApp" }, "corrige WebApp", ["jarvis"]).rota, "esclarecer");
});
test("erro, JSON inválido e pedido misto nunca disparam Flow", async () => {
  for (const buscar of [async () => { throw new Error("offline"); }, async () => Response.json({ message: { content: "{lixo" } }), async () => new Response("erro", { status: 500 })]) {
    assert.equal((await rotear("implemente algo", [], projetos, buscar)).rota, "esclarecer");
  }
  assert.equal((await rotear("liga a tomada e adiciona um botão no Jarvis", [], projetos, modelo({ rota: "flow", pedidoTecnico: "Adicionar botão" }))).rota, "esclarecer");
});
test("seguimento contém o requisito anterior e só as seis mensagens vão ao Ollama", async () => {
  const historico: MensagemRota[] = [
    ...Array.from({ length: 7 }, (): MensagemRota => ({ role: "user", content: "mensagem antiga descartada" })),
    { role: "user", content: "adicione um botão no Jarvis" }, { role: "assistant", content: "Qual é o texto do botão?" },
  ];
  const buscar: typeof fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    assert.equal(body.messages.length, 8); // sistema + seis anteriores + pedido
    assert.match(JSON.stringify(body), /Qual é o texto do botão/);
    assert.doesNotMatch(JSON.stringify(body), /summaryForAI|contextForAI|FINANCEIRO/);
    return modelo({ rota: "flow", pedidoTecnico: "Adicionar no Jarvis um botão com texto Abrir" })(_url, init);
  };
  const r = await rotear("Abrir", historico, projetos, buscar);
  assert.deepEqual(r, { rota: "flow", projeto: "jarvis", pedidoTecnico: "Adicionar no Jarvis um botão com texto Abrir" });
});
test("Jev confiante em chat atalha o Ollama; sem confiança ou com pedido misto cai no fluxo normal", async () => {
  const jev = (choice: string, confidence: number): typeof fetch => async (url) => String(url).includes("11434")
    ? assert.fail("não devia chamar o Ollama") : Response.json({ answers: { rota: { type: "choice", choice, confidence } } });
  assert.deepEqual(await rotear("acende a luz da sala", [], projetos, jev("chat", 0.97)), { rota: "chat" });
  assert.equal((await rotear("liga a tomada e adiciona um botão no Jarvis", [], projetos, jev("chat", 0.99))).rota, "esclarecer");
  const fraco: typeof fetch = async (url) => String(url).includes("11434")
    ? Response.json({ message: { content: JSON.stringify({ rota: "esclarecer", pergunta: "Qual?" }) } })
    : Response.json({ answers: { rota: { choice: "chat", confidence: 0.5 } } });
  assert.equal((await rotear("faz aquilo", [], projetos, fraco)).rota, "esclarecer");
});
const respostaJev = Response.json({ answers: { rota: { choice: "chat", confidence: 0.97 } } });
test("Jev externo recebe só o pedido atual, sem histórico", async () => {
  const chamadas: { url: string; body: Record<string, unknown> }[] = [];
  const buscar: typeof fetch = async (url, init) => { chamadas.push({ url: String(url), body: JSON.parse(String(init?.body)) }); return respostaJev.clone(); };
  assert.deepEqual(await rotear("acende a luz da sala", [], projetos, buscar), { rota: "chat" });
  assert.equal(chamadas.length, 1);
  assert.deepEqual(Object.keys(chamadas[0].body).sort(), ["model", "questions", "state"]);
  assert.equal(chamadas[0].body.state, "Usuário: acende a luz da sala");
});
test("com histórico sensível nada vai ao Jev externo e o histórico não muda", async () => {
  const historico: MensagemRota[] = [
    { role: "user", content: "Gastei R$ 1.234,56 no Mercado Pão de Açúcar com o João Silva" },
    { role: "assistant", content: "Seu saldo é R$ 8.900,00 na conta do Usuário Exemplo" },
  ];
  const antes = JSON.stringify(historico);
  const externas: string[] = []; let ollama = 0;
  const buscar: typeof fetch = async (url, init) => {
    if (String(url).includes("11434")) { ollama++; assert.match(String(init?.body), /8\.900/); return modelo({ rota: "chat" })(url, init); }
    externas.push(String(init?.body)); return respostaJev.clone();
  };
  assert.deepEqual(await rotear("acende a luz da sala", historico, projetos, buscar), { rota: "chat" });
  assert.equal(ollama, 1);
  assert.deepEqual(externas, []);
  assert.doesNotMatch(externas.join(), /R\$|1\.234|8\.900|Exemplo|Pão de Açúcar|Jarvis:|assistant/);
  assert.equal(JSON.stringify(historico), antes);
});
test("seguimento não chama o Jev externo e vai ao Ollama com as mensagens anteriores", async () => {
  const historico: MensagemRota[] = [{ role: "user", content: "adicione um botão no Jarvis" }, { role: "assistant", content: "Qual é o texto do botão?" }];
  let jevChamadas = 0, ollama = 0;
  const buscar: typeof fetch = async (url, init) => {
    if (!String(url).includes("11434")) { jevChamadas++; return respostaJev.clone(); }
    ollama++; assert.match(String(init?.body), /Qual é o texto do botão/);
    return modelo({ rota: "flow", pedidoTecnico: "Adicionar no Jarvis um botão com texto Abrir" })(url, init);
  };
  assert.deepEqual(await rotear("Abrir", historico, projetos, buscar), { rota: "flow", projeto: "jarvis", pedidoTecnico: "Adicionar no Jarvis um botão com texto Abrir" });
  assert.equal(jevChamadas, 0);
  assert.equal(ollama, 1);
});
test("Jev confiante em flow, sem histórico, vira pedido técnico sem Ollama; pedido misto continua pedindo esclarecimento", async () => {
  const jev: typeof fetch = async (url) => String(url).includes("11434")
    ? assert.fail("não devia chamar o Ollama") : Response.json({ answers: { rota: { choice: "flow", confidence: 0.95 } } });
  assert.deepEqual(await rotear("adiciona um botão de exportar no Jarvis", [], projetos, jev), { rota: "flow", projeto: "jarvis", pedidoTecnico: "adiciona um botão de exportar no Jarvis" });
  assert.equal((await rotear("liga a tomada e adiciona um botão no Jarvis", [], projetos, jev)).rota, "esclarecer");
});

test("P1: ação pessoal com app ou projeto nunca vira Flow, nos dois modos e classificadores", async (t) => {
  const anterior = process.env.JARVIS_CEREBRO;
  t.after(() => { if (anterior === undefined) delete process.env.JARVIS_CEREBRO; else process.env.JARVIS_CEREBRO = anterior; });
  for (const config of [undefined, "cli"]) {
    if (config === undefined) delete process.env.JARVIS_CEREBRO; else process.env.JARVIS_CEREBRO = config;
    for (const classificador of ["jev", "ollama"]) {
      const buscar: typeof fetch = async (url) => String(url).includes("11434")
        ? Response.json({ message: { content: JSON.stringify({ rota: "flow", projeto: "jarvis", pedidoTecnico: "Alterar o app Jarvis" }) } })
        : Response.json({ answers: { rota: { choice: "flow", confidence: classificador === "jev" ? 0.99 : 0.1 } } });
      for (const pedido of ["cria uma tarefa no app", "adiciona uma tarefa no projeto da faculdade", "cria uma tarefa de projeto", "cria um lembrete no aplicativo"]) {
        const provedor = criarProvedorFalso([new Error("CLI indisponível")]);
        assert.deepEqual(await rotear(pedido, [], projetos, buscar, { provedor: () => provedor }), { rota: "chat" }, `${config}/${classificador}: ${pedido}`);
      }
      assert.equal((await rotear("crie um endpoint no app Jarvis", [], projetos, buscar)).rota, "flow");
      for (const pedido of ["liga a lâmpada e corrige o bug do chat", "cria tarefa corrige código", "cria uma tarefa e implementa um endpoint"]) {
        assert.equal((await rotear(pedido, [], projetos, buscar)).rota, "esclarecer", pedido);
      }
    }
  }
});

test("cérebro do roteador: decisão pessoal, privacidade, esclarecimento e fallback local", async (t) => {
  const anterior = process.env.JARVIS_CEREBRO;
  process.env.JARVIS_CEREBRO = "cli";
  t.after(() => { if (anterior === undefined) delete process.env.JARVIS_CEREBRO; else process.env.JARVIS_CEREBRO = anterior; });
  const historico: MensagemRota[] = [
    { role: "user", content: "SEGREDO_ANTIGO" },
    ...Array.from({ length: 6 }, (_, i): MensagemRota => ({ role: "assistant", content: `mensagem ${i}` })),
  ];
  const semRede: typeof fetch = async () => assert.fail("A decisão do cérebro dispensa classificadores");
  const provedor = criarProvedorFalso([{ tipo: "responder", texto: "Vamos criar a tarefa." }, { tipo: "esclarecer", pergunta: "Para quando?" }]);
  assert.deepEqual(await rotear("cria uma tarefa no app", historico, projetos, semRede, { provedor: () => provedor }), { rota: "chat" });
  assert.deepEqual(provedor.entradas[0], { pedido: "cria uma tarefa no app", historico: historico.slice(-6), summaryForAI: "", lifeSummary: "", tools: [] });
  assert.doesNotMatch(JSON.stringify(provedor.entradas), /SEGREDO_ANTIGO|contextForAI|FINANCEIRO/);
  assert.deepEqual(await rotear("faz uma coisa", [], projetos, semRede, { provedor: () => provedor }), { rota: "esclarecer", pergunta: "Para quando?" });
  let ollama = 0;
  const local: typeof fetch = async (url, init) => {
    assert.match(String(url), /127\.0\.0\.1:11434/);
    assert.doesNotMatch(String(init?.body), /summaryForAI|contextForAI|SEGREDO_ANTIGO/);
    ollama++;
    return modelo({ rota: "chat" })(url, init);
  };
  for (const falha of [new Error("offline"), null, { tipo: "acao", nome: "criar_tarefa", args: {} }]) {
    const indisponivel = criarProvedorFalso([falha]);
    assert.deepEqual(await rotear("cria uma tarefa no app", historico, projetos, local, { provedor: () => indisponivel }), { rota: "chat" });
  }
  assert.equal(ollama, 3);
  assert.equal((await rotear("faz uma coisa", [], projetos, async () => Response.json({ answers: { rota: { choice: "flow", confidence: 0.99 } } }))).rota, "esclarecer");
});

test("Jev que passa de 0,3 s é largada: pedido pessoal vai ao chat sem esperar nem chamar o Ollama", async () => {
  const lenta: typeof fetch = (url, init) => String(url).includes("11434") ? assert.fail("não devia chamar o Ollama")
    : new Promise((_, rejeita) => init?.signal?.addEventListener("abort", () => rejeita(new Error("timeout"))));
  const t = Date.now();
  assert.deepEqual(await rotear("acende a luz da sala", [], projetos, lenta), { rota: "chat" });
  assert.ok(Date.now() - t < 800, "esperou demais pela Jev");
});
