import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { criarProvedorFalso, pensarOuNada, type EntradaCerebro, type Tool } from "./cerebro.ts";
import { agirComCerebro, responderComCerebro } from "./cerebro-chat.ts";
import { criarExecucoes } from "./execucoes.ts";
import { chaveChamada, executarChamadas } from "./chat-execucao.ts";

const resumos = () => ({ summaryForAI: "Gastos no mês: R$ 120,00", lifeSummary: "Estudar hoje." });
const entrada = (): EntradaCerebro => ({ pedido: "Olá", historico: [], tools: [] });

test("cérebro do chat: responder usa o texto e esclarecer usa a pergunta", async () => {
  const provedor = criarProvedorFalso([
    { tipo: "responder", texto: "oi" }, { tipo: "esclarecer", pergunta: "Qual dia?" },
  ]);
  for (const texto of ["oi", "Qual dia?"]) {
    assert.deepEqual(await responderComCerebro({
      config: "cli", provedor: () => provedor, pedido: "Olá", historico: [], resumos,
    }), { texto });
  }
  assert.equal(provedor.entradas.length, 2);
  assert.deepEqual(provedor.entradas[0], { ...entrada(), ...resumos() });
});

test("cérebro do chat: falhas e saídas inválidas usam a reserva sem expor dados nos logs", async (t) => {
  const logs: unknown[][] = [];
  t.mock.method(console, "warn", (...args: unknown[]) => { logs.push(args); });
  const falhas = [
    new Error("SEGREDO_PESSOAL"), "texto não-JSON",
    { tipo: "acao", nome: "criar_tarefa", args: { titulo: "Comprar pão" } },
    { tipo: "responder", texto: "oi", extra: "SEGREDO_PESSOAL" },
    { tipo: "responder", texto: "" },
  ];
  for (const falha of falhas) {
    const provedor = criarProvedorFalso([falha]);
    assert.equal(await responderComCerebro({
      config: "cli", provedor: () => provedor, pedido: "Olá", historico: [], resumos,
    }), null);
    assert.equal(provedor.entradas.length, 1);
  }
  assert.deepEqual(logs, falhas.map(() => ["[cerebro] fallback: resposta indisponível"]));
});

test("cérebro do chat: timeout de provedor pendente devolve null antes de 200 ms", async () => {
  const provedor = criarProvedorFalso(() => new Promise<never>(() => {}));
  const inicio = performance.now();
  assert.equal(await responderComCerebro({
    config: "cli", provedor: () => provedor, pedido: "Olá", historico: [], resumos, timeoutMs: 50,
  }), null);
  assert.ok(performance.now() - inicio < 200);
  assert.equal(provedor.entradas.length, 1);
});

test("cérebro do chat: config desligada não cria provedor nem monta resumos", async () => {
  let criacoes = 0, leituras = 0;
  for (const config of [undefined, "", "ollama", "CLI"]) {
    assert.equal(await responderComCerebro({
      config,
      provedor: () => { criacoes++; throw new Error("Não deve criar"); },
      pedido: "Olá", historico: [],
      resumos: () => { leituras++; throw new Error("Não deve ler"); },
    }), null);
  }
  assert.equal(criacoes, 0);
  assert.equal(leituras, 0);
});

test("cérebro do chat: falhas ao montar resumos ou criar provedor também devolvem null", async () => {
  const provedor = criarProvedorFalso([]);
  assert.equal(await responderComCerebro({
    config: "cli", provedor: () => { throw new Error("SEGREDO_PESSOAL"); },
    pedido: "Olá", historico: [], resumos,
  }), null);
  assert.equal(await responderComCerebro({
    config: "cli", provedor: () => provedor, pedido: "Olá", historico: [],
    resumos: () => { throw new Error("SEGREDO_PESSOAL"); },
  }), null);
  assert.deepEqual(provedor.entradas, []);
});

test("cérebro do chat: só resumo e seis mensagens em texto chegam ao provedor", async (t) => {
  const vault = mkdtempSync(join(tmpdir(), "cerebro-chat-vault-"));
  t.after(() => rmSync(vault, { recursive: true, force: true }));
  const nota = join(vault, "estudo.md");
  writeFileSync(nota, "# Estudar hoje\nSEGREDO_PESSOAL: corpo privado fora do resumo.");
  assert.match(readFileSync(nota, "utf8"), /SEGREDO_PESSOAL/);
  const provedor = criarProvedorFalso([{ tipo: "responder", texto: "oi" }]);
  const historico: EntradaCerebro["historico"] = [
    { role: "user", content: "SEGREDO_PESSOAL: mensagem antiga" },
    ...Array.from({ length: 6 }, (_, i) => ({
      role: "user" as const, content: `mensagem ${i}`, images: ["SEGREDO_PESSOAL: imagem"],
    })),
  ];
  assert.deepEqual(await responderComCerebro({
    config: "cli", provedor: () => provedor, pedido: "Olá", historico,
    // Resumo falso: expõe só o título, nunca o corpo da nota.
    resumos: () => ({ summaryForAI: resumos().summaryForAI, lifeSummary: readFileSync(nota, "utf8").split("\n")[0] }),
  }), { texto: "oi" });
  assert.doesNotMatch(JSON.stringify(provedor.entradas), /SEGREDO_PESSOAL|images/);
  assert.deepEqual(provedor.entradas[0].historico, historico.slice(-6).map(({ role, content }) => ({ role, content })));
  assert.equal(provedor.entradas[0].lifeSummary, "# Estudar hoje");
  assert.deepEqual(provedor.entradas[0].tools, []);
});

test("cérebro do chat: referências privadas, extratos e resumos acima do limite são recusados", async () => {
  const provedor = criarProvedorFalso([]);
  for (const campo of ["summaryForAI", "lifeSummary"] as const) {
    for (const resumo of [
      "privado/nota.md", "ia/nota.md", "á".repeat(8001),
      "2026-10-01 Mercado -100.00\n2026-10-02 Café -20.00\n2026-10-03 Loja -30.00",
    ]) {
      assert.equal(await responderComCerebro({
        config: "cli", provedor: () => provedor, pedido: "Olá", historico: [],
        resumos: () => ({ ...resumos(), [campo]: resumo }),
      }), null);
    }
  }
  assert.deepEqual(provedor.entradas, []);
});

test("pensarOuNada: entrada inválida e cancelamento não viram esclarecimento genérico", async () => {
  const provedor = criarProvedorFalso([]);
  assert.equal(await pensarOuNada(provedor, { ...entrada(), extrato: "SEGREDO_PESSOAL" }), null);
  assert.equal(await pensarOuNada(provedor, entrada(), { signal: AbortSignal.abort() }), null);
  assert.deepEqual(provedor.entradas, []);

  const controle = new AbortController();
  const pendente = criarProvedorFalso(() => new Promise<never>(() => {}));
  const resultado = pensarOuNada(pendente, entrada(), { signal: controle.signal });
  controle.abort();
  assert.equal(await resultado, null);
  assert.equal(pendente.entradas.length, 1);
});

const tools: Tool[] = [{ type: "function", function: {
  name: "criar_tarefa", description: "Criar tarefa", parameters: { type: "object" },
} }];
const acao = { tipo: "acao", nome: "criar_tarefa", args: { titulo: "Comprar pão" } };
const respostaFinal = { tipo: "responder", texto: "Pronto, tarefa criada." };
const chamada = { name: acao.nome, args: acao.args };

function cenario(t: TestContext, respostas: Parameters<typeof criarProvedorFalso>[0]) {
  const dir = mkdtempSync(join(tmpdir(), "cerebro-acoes-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const provedor = criarProvedorFalso(respostas);
  const contagem = { prepares: 0, execucoes: 0 };
  const deps = {
    config: "cli", provedor: () => provedor, pedido: "Crie uma tarefa para comprar pão",
    historico: [] as EntradaCerebro["historico"], resumos, tools,
    reqId: "pedido", registros: criarExecucoes(join(dir, "execucoes.json")),
    prepare(nome: string, args: unknown) {
      contagem.prepares++;
      assert.equal(nome, "criar_tarefa");
      assert.equal(typeof (args as { titulo?: unknown })?.titulo, "string");
    },
    async execute() { contagem.execucoes++; return "Tarefa criada."; },
  };
  return { deps, provedor, contagem, dir };
}

test("ações do cérebro: valida, executa uma vez e devolve o retorno filtrado no segundo passo", async (t) => {
  const { deps, provedor, contagem } = cenario(t, [acao, respostaFinal]);
  const resultado = await agirComCerebro(deps);
  assert.ok("texto" in resultado);
  assert.equal(resultado.texto, respostaFinal.texto);
  assert.deepEqual(contagem, { prepares: 1, execucoes: 1 });
  assert.deepEqual([...resultado.executadas], [[chaveChamada(chamada), "Tarefa criada."]]);
  assert.deepEqual(provedor.entradas[1].resultados, [{ nome: acao.nome, texto: "Tarefa criada." }]);
  assert.equal(deps.registros.reservar("pedido:c0", "acao").registro.status, "succeeded");
  assert.deepEqual(provedor.entradas[0].tools, tools);
});

test("voz: cérebro não lê resumos e envia só seis mensagens de texto", async (t) => {
  const { deps, provedor, contagem } = cenario(t, [acao, respostaFinal]);
  const historico: EntradaCerebro["historico"] = [
    { role: "user", content: "SEGREDO_ANTIGO" },
    ...Array.from({ length: 6 }, (_, i) => ({ role: "assistant" as const, content: `mensagem ${i}`, images: ["IMAGEM_PRIVADA"] })),
  ];
  const resultado = await agirComCerebro({ ...deps, voz: true, historico,
    resumos: () => assert.fail("Voz externa não deve consultar contexto nem financeiro"),
  });
  assert.ok("texto" in resultado);
  assert.equal(contagem.execucoes, 1);
  for (const entrada of provedor.entradas) {
    assert.equal(entrada.summaryForAI, "");
    assert.equal(entrada.lifeSummary, "");
    assert.equal(entrada.historico.length, 6);
    assert.match(entrada.pedido, /duas frases curtas/);
    assert.doesNotMatch(JSON.stringify(entrada), /SEGREDO_ANTIGO|IMAGEM_PRIVADA|images|contextForAI/);
  }
});

test("ações do cérebro: retorno já autorizado pelos resumos mantém o texto", async (t) => {
  const { deps, provedor } = cenario(t, [acao, { tipo: "esclarecer", pergunta: "Mais alguma tarefa?" }]);
  deps.execute = async () => "Estudar hoje.";
  const resultado = await agirComCerebro(deps);
  assert.ok("texto" in resultado);
  assert.equal(resultado.texto, "Mais alguma tarefa?");
  assert.deepEqual(provedor.entradas[1].resultados, [{ nome: acao.nome, texto: "Estudar hoje." }]);
});

test("ações do cérebro: nome inventado é recusado antes de prepare e execute", async (t) => {
  const { deps, contagem } = cenario(t, [{ ...acao, nome: "apagar_tudo" }]);
  const resultado = await agirComCerebro(deps);
  assert.ok("fallback" in resultado);
  assert.equal(resultado.executadas.size, 0);
  assert.deepEqual(contagem, { prepares: 0, execucoes: 0 });
});

test("ações do cérebro: limite duro de quatro passos mesmo com maxPassos maior", async (t) => {
  let numero = 0;
  const { deps, provedor, contagem } = cenario(t, () => ({ ...acao, args: { titulo: `Tarefa ${numero++}` } }));
  const resultado = await agirComCerebro({ ...deps, maxPassos: 100 });
  assert.ok("fallback" in resultado);
  assert.equal(provedor.entradas.length, 4);
  assert.equal(contagem.execucoes, 4);
  assert.equal(resultado.executadas.size, 4);
  assert.deepEqual(provedor.entradas.map((e) => e.resultados?.length ?? 0), [0, 1, 2, 3]);
});

test("ações do cérebro: repetir a mesma chamada no loop não repete seu efeito", async (t) => {
  const { deps, contagem, provedor } = cenario(t, [acao, acao, respostaFinal]);
  assert.ok("texto" in await agirComCerebro(deps));
  assert.deepEqual(contagem, { prepares: 1, execucoes: 1 });
  assert.equal(provedor.entradas.length, 3);
});

test("ações do cérebro: todos os passos compartilham o prazo total", async (t) => {
  let agora = 0;
  t.mock.method(performance, "now", () => agora);
  const { deps, contagem, provedor } = cenario(t, () => {
    agora += 60;
    return { ...acao, args: { titulo: `Tarefa ${agora}` } };
  });
  assert.ok("fallback" in await agirComCerebro({ ...deps, timeoutTotalMs: 100 }));
  assert.equal(provedor.entradas.length, 2);
  assert.equal(contagem.execucoes, 1);
});

test("ações do cérebro: provedor pendente termina no prazo total", async (t) => {
  const { deps, contagem, provedor } = cenario(t, () => new Promise<never>(() => {}));
  const inicio = performance.now();
  assert.ok("fallback" in await agirComCerebro({ ...deps, timeoutTotalMs: 30 }));
  assert.ok(performance.now() - inicio < 200);
  assert.equal(provedor.entradas.length, 1);
  assert.equal(contagem.execucoes, 0);
});

test("ações do cérebro: falha do provedor após ação preserva resultado e Ollama não reexecuta", async (t) => {
  const { deps, contagem } = cenario(t, [acao, new Error("SEGREDO_PESSOAL")]);
  const resultado = await agirComCerebro(deps);
  assert.ok("fallback" in resultado);
  assert.equal(resultado.executadas.get(chaveChamada(chamada)), "Tarefa criada.");
  const mensagens = await executarChamadas(deps.reqId, [chamada], { ...deps, jaFeitas: resultado.executadas });
  assert.deepEqual(mensagens, ["Tarefa criada."]);
  assert.deepEqual(contagem, { prepares: 1, execucoes: 1 });
});

test("ações do cérebro: ids do Ollama não colidem com ids do cérebro", async (t) => {
  const { deps, contagem } = cenario(t, [acao, new Error("falha")]);
  const resultado = await agirComCerebro(deps);
  const outra = { name: acao.nome, args: { titulo: "Outra tarefa" } };
  assert.deepEqual(await executarChamadas(deps.reqId, [chamada, outra], { ...deps, jaFeitas: resultado.executadas }), ["Tarefa criada.", "Tarefa criada."]);
  assert.equal(contagem.execucoes, 2);
  assert.equal(deps.registros.reservar("pedido:c0", "acao").registro.status, "succeeded");
  assert.equal(deps.registros.reservar("pedido:1", "acao").registro.status, "succeeded");
});

test("ações do cérebro: config desligada não cria provedor nem lê resumos", async (t) => {
  const { deps, provedor } = cenario(t, []);
  for (const config of [undefined, "ollama"]) {
    const resultado = await agirComCerebro({ ...deps, config,
      provedor: () => { assert.fail("Não deve criar provedor"); },
      resumos: () => { assert.fail("Não deve montar contexto"); },
    });
    assert.ok("fallback" in resultado);
    assert.equal(resultado.executadas.size, 0);
  }
  assert.deepEqual(provedor.entradas, []);
});

test("ações do cérebro: retornos privados, extrato, histórico antigo e vault ficam fora do provedor", async (t) => {
  for (const msg of [
    "SEGREDO_PESSOAL /data/jarvis.db",
    "2026-10-01 SEGREDO_PESSOAL -100.00\n2026-10-02 Café -20.00\n2026-10-03 Loja -30.00",
    "SEGREDO_PESSOAL sem caminho ou data",
    "x".repeat(500) + "SEGREDO_PESSOAL /data/jarvis.db",
  ]) {
    const { deps, provedor, dir } = cenario(t, [acao, respostaFinal]);
    const nota = join(dir, "nota.md");
    writeFileSync(nota, "Estudar hoje.\nSEGREDO_PESSOAL: corpo privado.");
    deps.historico = [
      { role: "user", content: "SEGREDO_PESSOAL /data/jarvis.db" },
      ...Array.from({ length: 6 }, (_, i) => ({ role: "assistant" as const, content: `mensagem ${i}` })),
    ];
    deps.resumos = () => ({ ...resumos(), lifeSummary: readFileSync(nota, "utf8").split("\n")[0] });
    deps.execute = async () => msg;
    const resultado = await agirComCerebro(deps);
    assert.ok("texto" in resultado);
    assert.equal(resultado.executadas.get(chaveChamada(chamada)), msg);
    assert.equal(provedor.entradas.length, 2);
    assert.deepEqual(provedor.entradas[1].resultados, [{ nome: acao.nome, texto: "Ação concluída." }]);
    assert.doesNotMatch(JSON.stringify(provedor.entradas), /SEGREDO_PESSOAL|jarvis\.db/);
    assert.deepEqual(provedor.entradas[0].historico, deps.historico.slice(-6));
  }
});

test("ações do cérebro: prepare recusa args, não executa nem registra sucesso", async (t) => {
  const { deps, contagem } = cenario(t, [acao]);
  deps.prepare = () => { throw new Error("Argumentos inválidos SEGREDO_PESSOAL"); };
  const resultado = await agirComCerebro(deps);
  assert.ok("fallback" in resultado);
  assert.equal(contagem.execucoes, 0);
  assert.equal(resultado.executadas.size, 0);
  assert.equal(deps.registros.reservar("pedido:c0", "acao").registro.status, "failed");
});

test("ações do cérebro: mesmo reqId recupera mensagem durável sem repetir", async (t) => {
  const { deps, contagem } = cenario(t, [acao, respostaFinal]);
  const primeira = await agirComCerebro(deps);
  const provedor = criarProvedorFalso([acao, respostaFinal]);
  const segunda = await agirComCerebro({ ...deps, provedor: () => provedor });
  assert.deepEqual(segunda, primeira);
  assert.deepEqual(contagem, { prepares: 1, execucoes: 1 });
  assert.deepEqual(provedor.entradas[1].resultados, [{ nome: acao.nome, texto: "Tarefa criada." }]);
});

test("ações do cérebro: execute que falha após possível efeito não repete no fallback", async (t) => {
  const { deps, contagem } = cenario(t, [acao]);
  deps.execute = async () => { contagem.execucoes++; throw new Error("SEGREDO_PESSOAL"); };
  const resultado = await agirComCerebro(deps);
  assert.ok("fallback" in resultado);
  assert.equal(resultado.executadas.size, 1);
  await executarChamadas(deps.reqId, [chamada], { ...deps, jaFeitas: resultado.executadas });
  assert.equal(contagem.execucoes, 1);
  assert.equal(deps.registros.reservar("pedido:c0", "acao").registro.status, "failed");
  assert.doesNotMatch([...resultado.executadas.values()].join(""), /SEGREDO_PESSOAL/);
});

test("ações do cérebro: ação pendente tem prazo e reserva que também bloqueia o fallback", async (t) => {
  const { deps, contagem } = cenario(t, [acao, respostaFinal]);
  let concluir!: (msg: string) => void;
  deps.execute = () => {
    contagem.execucoes++;
    return new Promise<string>((resolve) => { concluir = resolve; });
  };
  const inicio = performance.now();
  const resultado = await agirComCerebro({ ...deps, timeoutTotalMs: 30 });
  assert.ok("fallback" in resultado);
  assert.ok(performance.now() - inicio < 200);
  assert.equal(resultado.executadas.size, 1);
  assert.equal(deps.registros.reservar("pedido:c0", "acao").registro.status, "running");
  await executarChamadas(deps.reqId, [chamada], { ...deps, jaFeitas: resultado.executadas });
  assert.equal(contagem.execucoes, 1);
  concluir("Tarefa criada.");
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(deps.registros.reservar("pedido:c0", "acao").registro.status, "succeeded");
});

test("ações do cérebro: cancelamento impede novas ações e preserva a concluída", async (t) => {
  const controle = new AbortController();
  const { deps, contagem, provedor } = cenario(t, [acao, respostaFinal]);
  const execute = deps.execute;
  deps.execute = async () => {
    const msg = await execute();
    controle.abort();
    return msg;
  };
  const resultado = await agirComCerebro({ ...deps, signal: controle.signal });
  assert.ok("fallback" in resultado);
  assert.equal(contagem.execucoes, 1);
  assert.equal(provedor.entradas.length, 1);
  assert.equal(resultado.executadas.get(chaveChamada(chamada)), "Tarefa criada.");
  const nunca = cenario(t, [acao]);
  assert.ok("fallback" in await agirComCerebro({ ...nunca.deps, signal: AbortSignal.abort() }));
  assert.equal(nunca.provedor.entradas.length, 0);
});
