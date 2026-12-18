import { test } from "node:test";
import type { TestContext } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
import { CerebroErro, pensarCom, validarSaida } from "./cerebro.ts";
import type { EntradaSanitizada, SaidaCerebro } from "./cerebro.ts";
import { criarProvedorCli } from "./llm-cli.ts";

const resposta: SaidaCerebro = { tipo: "responder", texto: "Olá!" };
const entrada = (pedido = "Olá"): EntradaSanitizada => ({
  pedido, historico: [], tools: [{
    type: "function", function: { name: "criar_tarefa", description: "Criar tarefa", parameters: { type: "object" } },
  }],
});
const fallback = { tipo: "esclarecer", pergunta: "Não consegui entender a resposta. Pode reformular o pedido?" };

type Registro = { argv: string[]; cwd: string; arquivos: string[]; env: Record<string, string>;
  stdin: string; pid: number };

function falso(t: TestContext, corpo = `emitir(${JSON.stringify(resposta)});`) {
  const raiz = mkdtempSync("/tmp/jarvis-cli-teste-");
  const bin = join(raiz, "cli.mjs");
  const registros = (): Registro[] => readdirSync(raiz).filter((nome) => nome.startsWith("registro-") && nome.endsWith(".json"))
    .map((nome) => JSON.parse(readFileSync(join(raiz, nome), "utf8")));
  // O caminho absoluto do Node funciona mesmo com o PATH mínimo (sem nvm).
  writeFileSync(bin, `#!${process.execPath}
import { appendFileSync, existsSync, readdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as esperar } from "node:timers/promises";
const raiz = ${JSON.stringify(raiz)};
let stdin = "";
for await (const parte of process.stdin) stdin += parte;
const entrada = JSON.parse(stdin.trimEnd().split("\\n").at(-1));
const registro = join(raiz, "registro-" + process.pid);
writeFileSync(registro + ".tmp", JSON.stringify({
  argv: process.argv.slice(2), cwd: process.cwd(), arquivos: readdirSync(process.cwd()),
  env: process.env, stdin, pid: process.pid,
}));
renameSync(registro + ".tmp", registro + ".json");
function emitir(valor) {
  const texto = JSON.stringify(valor);
  if (process.argv[2] === "-p") console.log(JSON.stringify({ result: texto }));
  else {
    console.log(JSON.stringify({ type: "thread.started", thread_id: "falso" }));
    console.log(JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: "resposta anterior" } }));
    console.log(JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: texto } }));
    console.log(JSON.stringify({ type: "turn.completed", usage: {} }));
  }
}
${corpo}
`, { mode: 0o700 });
  t.after(() => {
    for (const registro of registros()) {
      try { process.kill(-registro.pid, "SIGKILL"); } catch { /* teste já encerrou o grupo */ }
    }
    rmSync(raiz, { recursive: true, force: true });
  });
  return { bin, raiz, registros };
}

async function ate(condicao: () => boolean) {
  const limite = Date.now() + 5000;
  while (!condicao()) {
    assert.ok(Date.now() < limite, "condição não atendida em cinco segundos");
    await esperar(10);
  }
}

function vivo(pid: number) {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

for (const tipo of ["claude", "codex"] as const) {
  test(`${tipo}: contrato, stdin, argumentos, ambiente e cwd isolados`, async (t) => {
    const f = falso(t, "emitir(JSON.parse(entrada.pedido));");
    const provedor = criarProvedorCli({ tipo, bin: f.bin });
    const anteriores = [process.env.PLUGGY_CLIENT_SECRET, process.env.JARVIS_PIN_HASH];
    process.env.PLUGGY_CLIENT_SECRET = "x";
    process.env.JARVIS_PIN_HASH = "segredo";
    try {
      for (const saida of [resposta, { tipo: "acao", nome: "criar_tarefa", args: { titulo: "Estudar" } },
        { tipo: "esclarecer", pergunta: "Qual horário?" }] satisfies SaidaCerebro[]) {
        const e = entrada(JSON.stringify(saida));
        assert.deepEqual(await pensarCom(provedor, e), saida);
        const registro = f.registros().find((r) => r.stdin.endsWith(JSON.stringify(e)))!;
        assert.ok(registro);
        assert.deepEqual(JSON.parse(registro.stdin.split("\n").at(-1)!), e);
        assert.match(registro.stdin, /SaidaCerebro/);
        assert.ok(registro.argv.every((arg) => !arg.includes(e.pedido)));
        assert.deepEqual(registro.env, {
          PATH: "/usr/local/bin:/usr/bin:/bin", HOME: homedir(), LANG: "C.UTF-8",
        });
        assert.deepEqual(registro.arquivos, []);
        assert.match(registro.cwd, /^\/tmp\/jarvis-cerebro-/);
        assert.equal(existsSync(registro.cwd), false);
        if (tipo === "claude") {
          assert.deepEqual(registro.argv, ["-p", "--output-format", "json", "--no-session-persistence",
            "--safe-mode", "--restricted", "--strict-mcp-config", "--mcp-config", '{"mcpServers":{}}',
            "--tools", "", "--setting-sources", ""]);
        } else {
          assert.deepEqual(registro.argv, ["exec", "-s", "read-only", "--skip-git-repo-check", "-C", registro.cwd,
            "--json", "--ignore-user-config", "--ignore-rules", "--ephemeral", "-c", "project_doc_max_bytes=0",
            "-c", "features.plugins=false", "-c", "features.apps=false", "-"]);
        }
      }
    } finally {
      for (const [indice, nome] of ["PLUGGY_CLIENT_SECRET", "JARVIS_PIN_HASH"].entries()) {
        if (anteriores[indice] === undefined) delete process.env[nome];
        else process.env[nome] = anteriores[indice];
      }
    }
  });

  test(`${tipo}: metacaracteres chegam literais, sem executar shell`, async (t) => {
    const f = falso(t);
    const alvo = join(f.raiz, "pwn");
    const e = entrada(`$(touch ${alvo}); \`touch ${alvo}\``);
    assert.deepEqual(await pensarCom(criarProvedorCli({ tipo, bin: f.bin }), e), resposta);
    assert.ok(f.registros()[0].stdin.endsWith(JSON.stringify(e)));
    assert.equal(existsSync(alvo), false);
  });

  test(`${tipo}: transporte ruim dá CerebroErro e pensarCom esclarece sem stderr`, async (t) => {
    const cenarios = [
      'console.log("não é JSON");',
      tipo === "claude" ? 'console.log("{}");'
        : 'console.log(JSON.stringify({type:"item.completed",item:{type:"reasoning",text:"{}"}}));',
      tipo === "claude" ? 'console.log(JSON.stringify({result:"não é JSON"}));'
        : 'console.log(JSON.stringify({type:"item.completed",item:{type:"agent_message",text:"não é JSON"}}));',
      `emitir(${JSON.stringify(resposta)}); process.exitCode = 1;`,
      'console.log("á".repeat(600));',
      tipo === "claude" ? 'console.log(JSON.stringify({is_error:true,result:"{}"}));'
        : 'console.log(JSON.stringify({type:"turn.failed",error:{message:"segredo"}}));',
    ];
    for (const cenario of cenarios) {
      const f = falso(t, 'process.stderr.write("segredo");\n' + cenario);
      const provedor = criarProvedorCli({ tipo, bin: f.bin, maxSaidaBytes: 1000 });
      await assert.rejects(provedor.completar(entrada()), (erro: unknown) => {
        assert.ok(erro instanceof CerebroErro);
        assert.doesNotMatch(erro.message, /segredo/);
        return true;
      });
      assert.deepEqual(await pensarCom(provedor, entrada()), fallback);
      assert.ok(f.registros().every((r) => !existsSync(r.cwd)));
    }
  });

  test(`${tipo}: validação das tools permanece no cérebro`, async (t) => {
    const acao = { tipo: "acao", nome: "fora_das_tools", args: {} };
    const f = falso(t, `emitir(${JSON.stringify(acao)});`);
    const provedor = criarProvedorCli({ tipo, bin: f.bin });
    assert.deepEqual(await provedor.completar(entrada()), acao);
    assert.throws(() => validarSaida(acao, entrada().tools), CerebroErro);
    assert.deepEqual(await pensarCom(provedor, entrada()), fallback);
  });
}

test("timeout rejeita em menos de um segundo e remove o cwd ao encerrar", async (t) => {
  const f = falso(t, "await esperar(10_000);");
  const provedor = criarProvedorCli({ tipo: "claude", bin: f.bin, timeoutMs: 200 });
  const inicio = Date.now();
  await assert.rejects(provedor.completar(entrada()), { name: "CerebroErro", message: "tempo esgotado" });
  assert.ok(Date.now() - inicio < 1000);
  await ate(() => f.registros().length === 1 && !vivo(f.registros()[0].pid) && !existsSync(f.registros()[0].cwd));
});

test("Claude é resolvido uma vez como caminho absoluto, sem herdar o PATH na execução", async (t) => {
  const f = falso(t);
  symlinkSync(f.bin, join(f.raiz, "claude"));
  const anterior = process.env.PATH;
  let provedor;
  try {
    process.env.PATH = f.raiz;
    provedor = criarProvedorCli({ tipo: "claude" });
  } finally {
    if (anterior === undefined) delete process.env.PATH;
    else process.env.PATH = anterior;
  }
  assert.deepEqual(await provedor.completar(entrada()), resposta);
  assert.equal(f.registros()[0].env.PATH, "/usr/local/bin:/usr/bin:/bin");
});

test("SIGKILL encerra quem ignora SIGTERM", async (t) => {
  const f = falso(t, `
if (entrada.pedido === "ignorar") {
  process.on("SIGTERM", () => {});
  writeFileSync(join(raiz, "pronto"), "");
  await esperar(10_000);
} else emitir(${JSON.stringify(resposta)});`);
  const controle = new AbortController();
  const provedor = criarProvedorCli({ tipo: "codex", bin: f.bin, signal: controle.signal });
  const falhou = assert.rejects(provedor.completar(entrada("ignorar")), { name: "CerebroErro", message: "cancelado" });
  await ate(() => existsSync(join(f.raiz, "pronto")));
  const registro = f.registros()[0];
  const inicio = Date.now();
  controle.abort();
  await falhou;
  assert.ok(Date.now() - inicio < 1000);
  assert.equal(vivo(registro.pid), true);
  await ate(() => !vivo(registro.pid) && !existsSync(registro.cwd));
});

test("cancelamento durante execução e antes de começar não deixa processos", async (t) => {
  const f = falso(t, "await esperar(10_000);");
  const controle = new AbortController();
  const provedor = criarProvedorCli({ tipo: "claude", bin: f.bin, signal: controle.signal });
  const falhou = assert.rejects(provedor.completar(entrada()), { name: "CerebroErro", message: "cancelado" });
  await ate(() => f.registros().length === 1);
  controle.abort();
  await falhou;
  await ate(() => !vivo(f.registros()[0].pid) && !existsSync(f.registros()[0].cwd));
  await assert.rejects(provedor.completar(entrada()), { name: "CerebroErro", message: "cancelado" });
  assert.equal(f.registros().length, 1);
});

test("aborto na fila não faz spawn; timeout também conta a espera", async (t) => {
  const f = falso(t, "await esperar(10_000);");
  const controle = new AbortController();
  const provedor = criarProvedorCli({ tipo: "claude", bin: f.bin, signal: controle.signal, maxConcorrencia: 1 });
  const primeira = assert.rejects(provedor.completar(entrada("primeira")), /cancelado/);
  await ate(() => f.registros().length === 1);
  const segunda = assert.rejects(provedor.completar(entrada("na fila")), /cancelado/);
  controle.abort();
  await Promise.all([primeira, segunda]);
  await ate(() => !vivo(f.registros()[0].pid) && !existsSync(f.registros()[0].cwd));
  assert.equal(f.registros().length, 1);

  const ignora = falso(t, 'process.on("SIGTERM", () => {}); await esperar(10_000);');
  const curto = criarProvedorCli({ tipo: "codex", bin: ignora.bin, maxConcorrencia: 1, timeoutMs: 200 });
  const um = assert.rejects(curto.completar(entrada("um")), /tempo esgotado/);
  await ate(() => ignora.registros().length === 1);
  const dois = assert.rejects(curto.completar(entrada("dois")), /tempo esgotado/);
  await Promise.all([um, dois]);
  await ate(() => !vivo(ignora.registros()[0].pid) && !existsSync(ignora.registros()[0].cwd));
  assert.equal(ignora.registros().length, 1);
});

test("semáforo FIFO: pico de dois em cinco chamadas, falha libera a sexta", async (t) => {
  const f = falso(t, `
appendFileSync(join(raiz, "eventos"), JSON.stringify({ tipo: "inicio", id: entrada.pedido }) + "\\n");
while (!existsSync(join(raiz, "liberar-" + entrada.pedido))) await esperar(10);
appendFileSync(join(raiz, "eventos"), JSON.stringify({ tipo: "fim", id: entrada.pedido }) + "\\n");
if (entrada.pedido === "0") process.exitCode = 1;
else emitir(${JSON.stringify(resposta)});`);
  const provedor = criarProvedorCli({ tipo: "claude", bin: f.bin, maxConcorrencia: 2 });
  const eventos = (): { tipo: string; id: string }[] => existsSync(join(f.raiz, "eventos"))
    ? readFileSync(join(f.raiz, "eventos"), "utf8").trim().split("\n").map((l) => JSON.parse(l)) : [];
  const inicios = () => eventos().filter((e) => e.tipo === "inicio").map((e) => e.id);
  const chamadas: Promise<unknown>[] = [assert.rejects(provedor.completar(entrada("0")), CerebroErro)];
  await ate(() => inicios().length === 1);
  chamadas.push(provedor.completar(entrada("1")));
  await ate(() => inicios().length === 2);
  for (let i = 2; i < 5; i++) chamadas.push(provedor.completar(entrada(String(i))));
  await esperar(30);
  assert.deepEqual(inicios(), ["0", "1"]);
  writeFileSync(join(f.raiz, "liberar-0"), "");
  await chamadas[0];
  chamadas.push(provedor.completar(entrada("5")));
  await ate(() => inicios().length === 3);
  for (let i = 1; i < 4; i++) {
    writeFileSync(join(f.raiz, "liberar-" + i), "");
    await ate(() => inicios().length === i + 3);
  }
  writeFileSync(join(f.raiz, "liberar-4"), "");
  writeFileSync(join(f.raiz, "liberar-5"), "");
  await Promise.all(chamadas);
  assert.deepEqual(inicios(), ["0", "1", "2", "3", "4", "5"]);
  let ativas = 0;
  let pico = 0;
  for (const evento of eventos()) {
    ativas += evento.tipo === "inicio" ? 1 : -1;
    pico = Math.max(pico, ativas);
  }
  assert.equal(pico, 2);
  assert.equal(ativas, 0);
  assert.ok(f.registros().every((r) => !existsSync(r.cwd)));
});

test("opções inválidas e falha de spawn usam CerebroErro sem dados do sistema", async (t) => {
  const f = falso(t);
  for (const opcoes of [{ maxConcorrencia: 0 }, { maxConcorrencia: 1.5 }, { timeoutMs: -1 },
    { timeoutMs: 2 ** 32 }, { maxSaidaBytes: 0 }, { bin: "relativo" }]) {
    assert.throws(() => criarProvedorCli({ tipo: "claude", bin: f.bin, ...opcoes }), CerebroErro);
  }
  const provedor = criarProvedorCli({ tipo: "codex", bin: join(f.raiz, "segredo-inexistente"), timeoutMs: 1000 });
  await assert.rejects(provedor.completar(entrada()), (erro: unknown) => {
    assert.ok(erro instanceof CerebroErro);
    assert.doesNotMatch(erro.message, /segredo-inexistente/);
    return true;
  });
  assert.deepEqual(await pensarCom(provedor, entrada()), fallback);
});
