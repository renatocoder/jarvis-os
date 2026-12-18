// npm test — vault temporário.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import fs, { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { registerHooks, syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";

const root = mkdtempSync(path.join(tmpdir(), "vault-"));
const cwd = process.cwd();
process.chdir(root); // Google e quaisquer arquivos auxiliares também ficam isolados.
after(() => { process.chdir(cwd); rmSync(root, { recursive: true, force: true }); });
process.env.JARVIS_VAULT = root;
mkdirSync(path.join(root, "modelos"));
writeFileSync(path.join(root, "modelos/Tarefa.md"), "---\ntipo: tarefa\nstatus: aberta\nprazo:\nhora:\narea:\n---\n# {{title}}\n");
writeFileSync(path.join(root, "modelos/Saúde.md"), "---\ntipo: saude\ndata:\n---\n# Saúde\n");

// O modo de contato usa as funções reais, mas nunca as pastas de demos/leads reais.
const distUltron = path.join(root, "dist-ultron"), dadosUltron = path.join(root, "data");
const ferramentaUltronUrl = new URL("./ferramentas/ultron.ts", import.meta.url).href;
const demosUltronUrl = new URL("./ultron-demos.ts", import.meta.url).href;
const hooksUltron = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (context.parentURL === ferramentaUltronUrl && specifier === "../ultron-demos.ts") {
      const codigo = `import { registrarEventoLead as registrar } from ${JSON.stringify(demosUltronUrl)};
        export const registrarEventoLead = (slug, evento, _dist, _dados, reqId) => registrar(slug, evento, ${JSON.stringify(distUltron)}, ${JSON.stringify(dadosUltron)}, reqId);`;
      return { url: `data:text/javascript,${encodeURIComponent(codigo)}`, shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});
const { prepare, execute, TOOLS, toolsPara } = await import("./acoes.ts");
hooksUltron.deregister();
const { notes } = await import("./vault.ts");
const { acaoDispositivo } = await import("./acoes.ts");
const { criarExecucoes } = await import("./execucoes.ts");
const { executarChamadas } = await import("./chat-execucao.ts");

test("hora_em valida o lugar na tabela e ignora fusos fornecidos pelo modelo", () => {
  assert.ok(TOOLS.some((t) => t.function.name === "hora_em"));
  assert.throws(() => prepare("hora_em", { lugar: "Narnia" }), /não sei o fuso de Narnia, diga o nome de uma cidade grande/);
  for (const lugar of [null, {}, 123, "", "toString", "constructor"]) {
    assert.throws(() => prepare("hora_em", { lugar }), /fuso/);
  }
  assert.deepEqual(prepare("hora_em", { lugar: "Tóquio", tz: "America/Sao_Paulo" }).args,
    { lugar: "toquio", nome: "Tóquio", tz: "Asia/Tokyo" });
});

test("pesquisa soma ferramentas sem remover as atuais e valida só a consulta", () => {
  assert.ok(toolsPara("o que é fotossíntese").some((t) => t.function.name === "pesquisar_web"));
  assert.deepEqual(toolsPara("o que é fotossíntese"), TOOLS.filter((t) => !t.function.name.startsWith("ultron_")));
  assert.deepEqual(toolsPara("liga a luz"), TOOLS.filter((t) => t.function.name !== "pesquisar_web" && !t.function.name.startsWith("ultron_")));
  for (const consulta of ["", "  \n ", null, {}]) assert.throws(() => prepare("pesquisar_web", { consulta }), /consulta/);
  assert.deepEqual(prepare("pesquisar_web", { consulta: "  o que\n é   fotossíntese ", historico: "PRIVADO" }).args, { consulta: "o que é fotossíntese" });
  assert.equal(String(prepare("pesquisar_web", { consulta: "a".repeat(220) }).args.consulta).length, 200);
});

test("ações Ultron usam só contagens do vault temporário, sem rede", async (t) => {
  const rede = t.mock.method(globalThis, "fetch", () => { throw new Error("Teste Ultron não pode acessar a rede."); });
  const { lerUltron, ErroUltron } = await import("./ultron.ts");
  const { agirComCerebro } = await import("./cerebro-chat.ts");
  const { criarProvedorFalso } = await import("./cerebro.ts");
  const arquivo = path.join(root, "trabalho/ultron/funil.md");
  const ler = () => readFileSync(arquivo, "utf8");
  t.beforeEach(() => {
    rmSync(path.dirname(arquivo), { recursive: true, force: true });
    rmSync(distUltron, { recursive: true, force: true });
    rmSync(dadosUltron, { recursive: true, force: true });
    lerUltron("2026-11-02");
  });

  await t.test("TOOLS inclui as duas ações e toolsPara só as oferece nos pedidos previstos", () => {
    const nomes = ["ultron_registrar", "ultron_status"];
    assert.deepEqual(TOOLS.filter((tool) => tool.function.name.startsWith("ultron_")).map((tool) => tool.function.name), nomes);
    for (const pedido of ["quantos leads tenho no ultron", "lead", "demo", "demos", "barbearia", "barbearias", "venda", "vendas", "vendi", "funil", "ULTRÓN"]) {
      assert.deepEqual(toolsPara(pedido).filter((tool) => tool.function.name.startsWith("ultron_")).map((tool) => tool.function.name), nomes);
    }
    for (const pedido of ["liga a luz", "liderança", "revendas", "democracia"]) {
      assert.ok(toolsPara(pedido).every((tool) => !tool.function.name.startsWith("ultron_")));
    }
    assert.deepEqual(prepare("ultron_status", { telefone: "ignorar" }).args, {});
  });

  await t.test("mesmo reqId conta só uma vez e o identificador vem do servidor", async () => {
    const args = { campo: "contatados", delta: 3, reqId: "do-modelo" };
    const primeiro = await execute("ultron_registrar", args, { reqId: "r1:0" });
    const antes = ler();
    assert.equal(await execute("ultron_registrar", args, { reqId: "r1:0" }), `Já registrado. ${primeiro}`);
    assert.equal(lerUltron().funil.contatados, 3);
    assert.equal(ler(), antes);
    assert.match(ler(), /^req_ids: r1-0$/m);
  });

  await t.test("modo evento grava só em data e não retorna nota nem histórico", async () => {
    mkdirSync(path.join(distUltron, "demo-ficticia"), { recursive: true });
    const antes = ler();
    const args = { slug: "demo-ficticia", evento: "enviada", nota: "NOTA_PRIVADA_FICTICIA", reqId: "evento-modelo" };
    assert.equal(prepare("ultron_registrar", args).preview, "Registrar enviada em demo-ficticia");
    const primeiro = await execute("ultron_registrar", args, { reqId: "evento:servidor" });
    assert.equal(primeiro, "Evento registrado.");
    assert.doesNotMatch(primeiro, /NOTA_PRIVADA|demo-ficticia|eventos|enviada/);
    const caminho = path.join(dadosUltron, "ultron-leads.json");
    const conteudo = readFileSync(caminho, "utf8");
    const [lead] = JSON.parse(conteudo);
    assert.equal(lead.eventos.length, 1);
    assert.equal(lead.eventos[0].nota, args.nota);
    assert.deepEqual(lead.reqIds, ["evento-servidor"]);
    assert.equal(await execute("ultron_registrar", args, { reqId: "evento:servidor" }), "Já registrado.");
    assert.equal(readFileSync(caminho, "utf8"), conteudo);
    assert.equal(ler(), antes);
    assert.equal(await execute("ultron_registrar", { ...args, evento: "respondeu" }), "Evento registrado.");
    assert.equal(await execute("ultron_registrar", { ...args, evento: "respondeu" }), "Já registrado.");
    assert.equal(JSON.parse(readFileSync(caminho, "utf8"))[0].eventos.length, 2);
    assert.doesNotMatch(await execute("ultron_status", {}), /NOTA_PRIVADA|demo-ficticia/);
  });

  await t.test("modo evento recusa mistura com campo/delta/receita e valida entradas", async () => {
    const base = { slug: "demo-ficticia", evento: "enviada" };
    for (const args of [
      { ...base, campo: "leads", delta: 1 }, { ...base, delta: 1 }, { ...base, receita: 100 },
      { ...base, slug: "../demo" }, { ...base, evento: "outro" }, { ...base, nota: "\nnota" },
      { ...base, nota: "x".repeat(281) }, { ...base, reqId: "id inválido" }, { slug: "demo-ficticia" }, { evento: "enviada" },
    ]) assert.throws(() => prepare("ultron_registrar", args), ErroUltron);
    await assert.rejects(execute("ultron_registrar", base), /Demo não encontrada/);
  });

  await t.test("recusa campos e valores inválidos sem mudar a nota", () => {
    const antes = ler();
    for (const delta of [-1, 1.5, "abc", NaN, Infinity, "", " ", null, true, {}, 0, Number.MAX_SAFE_INTEGER + 1]) {
      assert.throws(() => prepare("ultron_registrar", { campo: "leads", delta }));
      assert.equal(ler(), antes);
    }
    for (const campo of ["receita", "req_ids", "nome", "constructor", null]) {
      assert.throws(() => prepare("ultron_registrar", { campo, delta: 1 }));
      assert.equal(ler(), antes);
    }
    for (const receita of [-1, 1.501, "abc", NaN, Infinity, "", null, true, "1.234,56"]) {
      assert.throws(() => prepare("ultron_registrar", { campo: "vendas", delta: 1, receita }));
      assert.equal(ler(), antes);
    }
    assert.throws(() => prepare("ultron_registrar", { campo: "leads", delta: 1, receita: 150 }));
    assert.equal(ler(), antes);
  });

  await t.test("venda com receita brasileira é um lote idempotente e aceita delta em texto", async (s) => {
    const escrita = s.mock.method(fs, "renameSync");
    syncBuiltinESMExports();
    s.after(() => { escrita.mock.restore(); syncBuiltinESMExports(); });
    const args = { campo: " VENDAS ", delta: 1, receita: "150,50" };
    assert.match(prepare("ultron_registrar", args).preview, /^Registrar \+1 vendas no Ultron \(R\$\s150,50\)$/);
    await execute("ultron_registrar", args, { reqId: "venda:0" });
    assert.equal(escrita.mock.calls.filter((c) => String(c.arguments[1]) === arquivo).length, 1);
    assert.equal(lerUltron().funil.vendas, 1);
    assert.equal(lerUltron().funil.receita, 150.5);
    assert.match(ler(), /^receita: 150\.50$/m);
    const antes = ler();
    assert.match(await execute("ultron_registrar", args, { reqId: "venda:0" }), /^Já registrado\./);
    assert.equal(escrita.mock.calls.filter((c) => String(c.arguments[1]) === arquivo).length, 1);
    assert.equal(ler(), antes);
    await execute("ultron_registrar", { campo: "leads", delta: "2" });
    assert.equal(lerUltron().funil.leads, 2);
    await execute("ultron_registrar", { campo: "vendas", delta: 0, receita: "150" });
    await execute("ultron_registrar", { campo: "vendas", delta: 0, receita: 150.5 });
    assert.equal(lerUltron().funil.vendas, 1);
    assert.equal(lerUltron().funil.receita, 451);
  });

  await t.test("normaliza reqId, recusa mais de 64 caracteres e preserva ErroUltron", async () => {
    await execute("ultron_registrar", { campo: "demos", delta: 1 }, { reqId: "pedido:c0/ação!" });
    assert.match(ler(), /^req_ids: pedido-c0-a--o-$/m);
    await execute("ultron_registrar", { campo: "demos", delta: 1 }, { reqId: "a".repeat(64) });
    const antes = ler();
    await assert.rejects(execute("ultron_registrar", { campo: "demos", delta: 1 }, { reqId: "a".repeat(65) }), /Identificador/);
    assert.equal(ler(), antes);
    writeFileSync(arquivo, antes.replace("demos: 2", `demos: ${Number.MAX_SAFE_INTEGER}`));
    await assert.rejects(execute("ultron_registrar", { campo: "demos", delta: 1 }), (erro) => erro instanceof ErroUltron && erro.message === "Informe um inteiro não negativo.");
  });

  await t.test("status exato usa Brasília, singular só no dia 14 e estado parado após o prazo", async (s) => {
    s.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-11-05T15:00:00Z") });
    writeFileSync(arquivo, ler().replace("receita: 0.00", "receita: 1234.56"));
    const antes = ler();
    const base = "0 leads, 0 demos, 0 contatados, 0 respostas, 0 vendas, receita R$\u00a01.234,56";
    assert.equal(await execute("ultron_status", {}), `Dia 4 de 14, ${base}; faltam 11 dias para a parada (2026-11-16).`);
    assert.equal(ler(), antes);
    s.mock.timers.setTime(Date.parse("2026-11-16T02:59:59Z"));
    assert.equal(await execute("ultron_status", {}), `Dia 14 de 14, ${base}; falta 1 dia para a parada (2026-11-16).`);
    s.mock.timers.setTime(Date.parse("2026-11-16T03:00:00Z"));
    assert.equal(await execute("ultron_status", {}), `Dia 15 de 14, ${base}; faltam 0 dias para a parada (2026-11-16); estado: parado.`);
  });

  await t.test("retornos não incluem corpo da nota nem nomes ou telefones de leads", async () => {
    writeFileSync(path.join(path.dirname(arquivo), "leads.md"), "# Pessoa privada\ntelefone: 61999999999\n");
    writeFileSync(arquivo, `${ler()}\n# SEGREDO_PESSOAL\n`);
    for (const texto of [await execute("ultron_status", {}), await execute("ultron_registrar", { campo: "respostas", delta: 1 })]) {
      assert.doesNotMatch(texto, /Pessoa privada|telefone|61999999999|SEGREDO_PESSOAL|inicio|prazo_dias|meta_demos|req_ids/);
    }
  });

  await t.test("executarChamadas combina registro durável com req_ids do vault", async () => {
    const arquivoExecucoes = path.join(root, "ultron-execucoes.json");
    const chamadas = [{ name: "ultron_registrar", args: { campo: "contatados", delta: 3 } }];
    let execucoes = 0;
    const deps = { registros: criarExecucoes(arquivoExecucoes), prepare, execute: async (...args: Parameters<typeof execute>) => { execucoes++; return execute(...args); } };
    const primeiro = await executarChamadas("ultron-req", chamadas, deps);
    assert.deepEqual(await executarChamadas("ultron-req", [...chamadas, ...chamadas], deps), primeiro);
    assert.equal(execucoes, 1);
    assert.equal(lerUltron().funil.contatados, 3);
    assert.match(ler(), /^req_ids: ultron-req-0$/m);
    // Mesmo sem o registro de execuções, a nota protege o efeito já concluído.
    rmSync(arquivoExecucoes);
    assert.match((await executarChamadas("ultron-req", chamadas, deps))[0], /^Já registrado\./);
    assert.equal(lerUltron().funil.contatados, 3);
  });

  await t.test("cérebro recebe o status e passa seu reqId reservado até a nota", async () => {
    const acao = { tipo: "acao", nome: "ultron_registrar", args: { campo: "demos", delta: 2 } };
    const resposta = { tipo: "responder", texto: "Registrado." };
    const provedor = criarProvedorFalso([acao, resposta]);
    const deps = {
      config: "cli", provedor: () => provedor, pedido: "registrar 2 demos no ultron", historico: [],
      resumos: () => ({ summaryForAI: "", lifeSummary: "" }), reqId: "ultron-cerebro",
      tools: toolsPara("ultron").map((tool) => ({ ...tool, type: "function" as const })),
      registros: criarExecucoes(path.join(root, "ultron-cerebro.json")), prepare, execute,
    };
    assert.ok("texto" in await agirComCerebro(deps));
    assert.equal(lerUltron().funil.demos, 2);
    assert.match(ler(), /^req_ids: ultron-cerebro-c0$/m);
    assert.deepEqual(provedor.entradas[1].resultados, [{ nome: "ultron_registrar", texto: await execute("ultron_status", {}) }]);
    const repetido = criarProvedorFalso([acao, resposta]);
    await agirComCerebro({ ...deps, provedor: () => repetido });
    assert.equal(lerUltron().funil.demos, 2);

    const status = await execute("ultron_status", {});
    for (const msg of [status, `Já registrado. ${status}`, `${status} Pessoa privada 61999999999`, "telefone: 61999999999"]) {
      const consulta = criarProvedorFalso([{ tipo: "acao", nome: "ultron_status", args: {} }, resposta]);
      await agirComCerebro({
        ...deps, reqId: `consulta-${msg.length}`, provedor: () => consulta,
        registros: criarExecucoes(path.join(root, `consulta-${msg.length}.json`)), execute: async () => msg,
      });
      assert.deepEqual(consulta.entradas[1].resultados, [{ nome: "ultron_status", texto: msg === status || msg === `Já registrado. ${status}` ? msg : "Ação concluída." }]);
    }
  });
  assert.equal(rede.mock.callCount(), 0);
});

test("dispositivo exige booleano estrito e confirma o estado devolvido, sem toggle", async () => {
  assert.throws(() => prepare("tomada_ligar", { ligar: "true" }), /booleano true/);
  assert.throws(() => prepare("luz_ligar", { ligar: false }), /booleano true/);
  assert.throws(() => prepare("ferramenta_inexistente", {}), /desconhecida/);
  assert.throws(() => prepare("toString", {}), /desconhecida/);
  for (const estado of [null, { on: false }]) {
    const a = acaoDispositivo("lâmpada", true, async (cmd) => { assert.equal(cmd, "on"); return estado; });
    await assert.rejects(async () => a.run(a.check({ ligar: true })), /Não consegui confirmar/);
  }
  const a = acaoDispositivo("tomada", false, async (cmd) => { assert.equal(cmd, "off"); return { on: false }; });
  assert.equal(await a.run(a.check({ ligar: false })), "Tomada desligada.");
});
test("check normaliza argumentos conhecidos e ignora campos extras do modelo", () => {
  assert.deepEqual(prepare("registrar_estudo", { minutos: "30", assunto: " SQL ", data: "2026-10-14", extra: "ignorar" }).args,
    { minutos: 30, assunto: "SQL", data: "2026-10-14" });
  assert.throws(() => prepare("registrar_estudo", { minutos: "inválido", assunto: "SQL" }), /minutos/);
  assert.equal(prepare("marcar_habito", { habito: "MEDITAR", feito: "false" }).args.feito, false);
  assert.equal(prepare("adicionar_mercado", { item: "Leite", secao: "desconhecida", extra: true }).args.secao, "Outros");
  assert.deepEqual(prepare("tomada_ligar", { ligar: true, extra: false }).args, { ligar: true });
});
test("servidor executa sem confirmação e repetir reqId não executa de novo", async () => {
  let n = 0;
  const deps = { registros: criarExecucoes(path.join(root, "execucoes.json")), prepare: () => ({}), execute: async () => { n++; return "Executado no servidor."; } };
  const c = [{ name: "teste", args: {} }];
  assert.deepEqual(await executarChamadas("req", c, deps), ["Executado no servidor."]);
  assert.deepEqual(await executarChamadas("req", [...c, ...c], deps), ["Executado no servidor."]);
  assert.equal(n, 1);
  deps.execute = async () => { n++; throw new Error("dispositivo não confirmou"); };
  assert.match((await executarChamadas("falha", c, deps))[0], /não confirmou/);
  await executarChamadas("falha", c, deps); assert.equal(n, 2);
});

test("tarefa com hora exige data e valida HH:MM", () => {
  assert.throws(() => prepare("criar_tarefa", { titulo: "Dentista", hora: "15:00" }), /precisa de data/);
  assert.throws(() => prepare("criar_tarefa", { titulo: "Dentista", prazo: "2026-10-15", hora: "25:00" }), /HH:MM/);
  assert.throws(() => prepare("criar_tarefa", { titulo: "X", prazo: "lixo" }), /data/);
  assert.match(prepare("criar_tarefa", { titulo: "Dentista", prazo: "2026-10-15", hora: "15:00" }).preview, /15\/10 15:00/);
});

test("criar e concluir tarefa grava no vault", async () => {
  await execute("criar_tarefa", { titulo: "Ligar pro dentista", prazo: "2026-10-15", hora: "15:00" });
  const t = notes("tarefas").find((n) => n.name === "Ligar pro dentista")!;
  assert.equal(t.data.prazo, "2026-10-15");
  assert.equal(t.data.hora, "15:00");
  assert.throws(() => prepare("concluir_tarefa", { titulo: "inexistente" }), /não achei/);
  await execute("concluir_tarefa", { titulo: "dentista" });
  assert.equal(notes("tarefas").find((n) => n.name === "Ligar pro dentista")!.data.status, "feita");
});

test("alterar prazo de tarefa da faculdade", async () => {
  await execute("criar_tarefa", { titulo: "Prova de Redes", prazo: "2026-10-15" });
  const { setField } = await import("./vault.ts");
  const prova = notes("tarefas").find((n) => n.name === "Prova de Redes")!;
  setField(prova.file, "materia", "[[Redes]]");
  assert.match(prepare("alterar_prazo", { titulo: "Prova de Redes", prazo: "2026-10-30" }).preview, /30\/10/);
  await execute("alterar_prazo", { titulo: "Prova de Redes", prazo: "2026-10-30" });
  const updated = notes("tarefas").find((n) => n.name === "Prova de Redes")!;
  assert.equal(updated.data.prazo, "2026-10-30");
  assert.equal(updated.data.prazo_manual, "true");
  await execute("criar_tarefa", { titulo: "Dentista", prazo: "2026-10-15" });
  assert.throws(() => prepare("alterar_prazo", { titulo: "Dentista", prazo: "sexta" }), /só posso alterar prazo/);
});

test("mercado, estudo e hábito", async () => {
  assert.equal(await execute("adicionar_mercado", { item: "Leite", secao: "Laticínios" }), "Item na lista.");
  assert.equal(await execute("adicionar_mercado", { item: "leite", secao: "Laticínios" }), "Esse item já está na lista.");
  assert.throws(() => prepare("registrar_estudo", { minutos: 2, assunto: "SQL" }), /minutos/);
  await execute("registrar_estudo", { minutos: 30, assunto: "SQL JOINs", data: "2026-10-14" });
  assert.match(readFileSync(path.join(root, "estudos/2026-10.md"), "utf8"), /2026-10-14 · 30 min · SQL JOINs/);
  assert.match(readFileSync(path.join(root, "saude/2026-10-14.md"), "utf8"), /estudos: true/);
  assert.throws(() => prepare("marcar_habito", { habito: "xyz" }), /desconhecido/);
});

test("evento: valida fim > início e esquema de tools", () => {
  assert.throws(() => prepare("criar_evento", { titulo: "Jantar", data: "2026-10-16", inicio: "19:00", fim: "18:00" }), /depois do começo/);
  assert.equal(prepare("criar_evento", { titulo: "Jantar", data: "2026-10-16", inicio: "19:00" }).args.fim, "20:00");
  assert.ok(TOOLS.every((t) => t.function.parameters.required.every((r) => r in t.function.parameters.properties)));
});

test("resolveDate: palavras, dia da semana e dd/mm (quarta 2026-10-14)", async () => {
  const { resolveDate: r } = await import("./acoes.ts");
  const now = "2026-10-14";
  assert.deepEqual(["hoje", "Amanhã", "sexta", "Sexta-feira", "quarta", "segunda", "15/10", "1/10", "lixo", "2026-12-01"].map((x) => r(x, now)),
    ["2026-10-14", "2026-10-15", "2026-10-16", "2026-10-16", "2026-10-14", "2026-10-19", "2026-10-15", "2027-10-01", "", "2026-12-01"]);
});

test("resolveTime: relativo vira dia + HH:MM de Brasília; 14h vira 14:00", async () => {
  const { resolveTime: r } = await import("./acoes.ts");
  const ms = Date.parse("2026-10-14T02:58:00Z"); // 23:58 de 13/10 em Brasília
  assert.deepEqual(r("daqui a 3 minutos", ms), { hora: "00:01", dia: "2026-10-14" });
  assert.deepEqual(r("em 2 horas", ms), { hora: "01:58", dia: "2026-10-14" });
  assert.deepEqual([r("14h").hora, r("14h30").hora, r("9:05").hora, r("15:00").hora], ["14:00", "14:30", "09:05", "15:00"]);
});

test("abrir_app só aceita app da lista", () => {
  assert.match(prepare("abrir_app", { app: "Código" }).preview, /VS Code/);
  assert.throws(() => prepare("abrir_app", { app: "rm -rf /" }), /desconhecido/);
});

test("briefingDados e briefingVoz saem dos mesmos fatos", async () => {
  const { briefingDados, briefingVoz } = await import("./context.ts");
  const d = briefingDados();
  assert.match(d.agora, /^\d{2}:\d{2}$/);
  assert.ok(Array.isArray(d.proximos) && Array.isArray(d.agenda) && Array.isArray(d.atencao));
  assert.match(briefingVoz(), /^Senhor, são /);
});

test("música e volume validam o que o modelo manda", () => {
  assert.match(prepare("musica", { acao: "Próxima" }).preview, /proxima/);
  assert.throws(() => prepare("musica", { acao: "apagar tudo" }), /desconhecida/);
  assert.throws(() => prepare("tocar_musica", { busca: "  " }), /falta/);
  assert.equal(prepare("volume", { acao: "definir", nivel: 40 }).args.nivel, 40);
  assert.throws(() => prepare("volume", { acao: "definir", nivel: 300 }), /0 a 100/);
  assert.throws(() => prepare("volume", { acao: "estourar" }), /desconhecida/);
  assert.equal(prepare("volume", { acao: "aumentar" }).args.nivel, 10);
});
