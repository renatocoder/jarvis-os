import { test } from "node:test";
import assert from "node:assert/strict";
import { integrarAutomatico, saidaGateValida, saidaRevisaoValida, type EstadoAutonomo, type DependenciasAutonomo } from "./autonomo.ts";
import { iniciarFlow } from "../../lib/flow-inicio.ts";
import { spawn, type ChildProcess, type SpawnOptions } from "node:child_process";
import { closeSync, mkdtempSync, mkdirSync, openSync, readFileSync, rmSync, writeSync } from "node:fs";
import { EventEmitter } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";
const A = "a".repeat(40), B = "b".repeat(40), C = "c".repeat(40), D = "d".repeat(40);
function preparar(mudou = false) {
  const t: EstadoAutonomo = { base: A, ramoBase: "refs/heads/main", gateOk: true, revisaoOk: true, gateSha: B, revisaoSha: B };
  let sha = B, merges = 0, rebases = 0, validacoes = 0;
  const d: DependenciasAutonomo = {
    head: () => sha, principal: () => mudou ? C : A, ramo: () => "refs/heads/main", limpo: () => true, ancestral: () => true,
    rebase: () => { rebases++; sha = D; return true; },
    validar: () => { validacoes++; return { gateOk: true, gateSha: sha, revisaoOk: true, revisaoSha: sha }; },
    merge: (v) => { assert.equal(v, sha); merges++; return true; }, salvar: () => {},
  };
  return { t, d, contagem: () => ({ merges, rebases, validacoes }) };
}
test("gate ou revisão falhos/antigos e saída vazia impedem integração", () => {
  for (const patch of [{ gateOk: false }, { revisaoOk: false }, { gateSha: A }, { revisaoSha: A }, { revisaoSha: undefined }]) {
    const { t, d, contagem } = preparar(); Object.assign(t, patch);
    assert.equal(integrarAutomatico(t, d).integrado, false); assert.equal(contagem().merges, 0);
  }
  assert.equal(saidaGateValida(0, ""), false);
  assert.equal(saidaGateValida(1, "GATE OK"), false);
  assert.equal(saidaGateValida(null, "GATE OK"), false);
  assert.equal(saidaGateValida(0, "ok tipos\nGATE OK\n"), true);
  assert.equal(saidaRevisaoValida(""), false);
  assert.equal(saidaRevisaoValida("PROBLEMAS\nOK depois"), false);
  assert.equal(saidaRevisaoValida("OK\nRevisei os casos"), true);
});
test("merge precisa de checkout limpo, base e branch certas", () => {
  for (const patch of [{ limpo: () => false }, { ramo: () => "refs/heads/outra" }, { ancestral: () => false }, { head: () => "" }]) {
    const { t, d, contagem } = preparar(); Object.assign(d, patch);
    assert.equal(integrarAutomatico(t, d).integrado, false); assert.equal(contagem().merges, 0);
  }
});
test("rebase único exige gate e revisão novos e nunca repete a tentativa", () => {
  for (const validarNovo of [true, false]) {
    const { t, d, contagem } = preparar(true);
    if (!validarNovo) d.validar = () => ({ gateOk: true, gateSha: B, revisaoOk: true, revisaoSha: B });
    assert.equal(integrarAutomatico(t, d).integrado, validarNovo);
    assert.equal(contagem().rebases, 1); assert.equal(contagem().merges, validarNovo ? 1 : 0);
    assert.equal(integrarAutomatico(t, d).integrado, false);
    assert.equal(contagem().rebases, 1); assert.equal(contagem().merges, validarNovo ? 1 : 0);
  }
});
test("conflito sem correção e falha do gate após rebase param", () => {
  for (const caso of ["conflito", "gate"]) {
    const { t, d, contagem } = preparar(true);
    if (caso === "conflito") d.rebase = () => false;
    if (caso === "gate") d.validar = () => ({ gateOk: false, revisaoOk: true, revisaoSha: D });
    assert.equal(integrarAutomatico(t, d).integrado, false); assert.equal(contagem().merges, 0);
    assert.ok(t.bloqueio);
  }
});
// principal que anda durante a validação: cada validação "move" a main para um SHA novo (até `vezes` vezes)
function comMovimentos(vezes: number) {
  const { t, d } = preparar(true);
  const principais = [C, "1".repeat(40), "2".repeat(40), "3".repeat(40)];
  let i = 0, sha = B, rebases = 0;
  d.head = () => sha; d.principal = () => principais[i];
  d.rebase = () => { rebases++; sha = String(rebases + 3).repeat(40); return true; };
  d.validar = () => {
    if (i < vezes) i++;
    return { gateOk: true, gateSha: sha, revisaoOk: true, revisaoSha: sha };
  };
  d.merge = () => true;
  return { t, d, rebases: () => rebases };
}
test("principal que muda durante a validação volta ao rebase, até 2 vezes", () => {
  const um = comMovimentos(1);
  assert.equal(integrarAutomatico(um.t, um.d).integrado, true); assert.equal(um.rebases(), 2);
  const tres = comMovimentos(3);
  assert.equal(integrarAutomatico(tres.t, tres.d).integrado, false); assert.equal(tres.rebases(), 3);
  assert.match(tres.t.bloqueio ?? "", /3 vezes/);
});
test("conflito de rebase vai para a correção (validar com conflito=true) e depois integra", () => {
  const { t, d } = preparar(true);
  let sha = B; const vistos: (boolean | undefined)[] = [];
  d.head = () => sha; d.rebase = () => false;
  d.validar = (_b, _s, conflito) => { vistos.push(conflito); sha = D; return { gateOk: true, gateSha: D, revisaoOk: true, revisaoSha: D }; };
  d.merge = (v) => { assert.equal(v, D); return true; };
  assert.equal(integrarAutomatico(t, d).integrado, true); assert.deepEqual(vistos, [true]);
});
test("sem rebase integra uma vez com provas atuais", () => {
  const { t, d, contagem } = preparar();
  assert.equal(integrarAutomatico(t, d).integrado, true);
  assert.equal(integrarAutomatico(t, d).integrado, false);
  assert.deepEqual(contagem(), { merges: 1, rebases: 0, validacoes: 0 });
});
test("startFlow trata erro de spawn, fecha log e isola pedidos concorrentes", async () => {
  const root = mkdtempSync(join(tmpdir(), "flow-inicio-"));
  const fechados: number[] = [];
  const ids = ["00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002"];
  let falhar = false;
  const falso = ((cmd: string, args: string[], op: SpawnOptions) => {
    assert.equal(cmd, process.execPath); assert.equal(op.shell, false);
    assert.deepEqual(op.env, { NODE_ENV: "production", PATH: "/bin" });
    assert.ok(args.includes("--automatico"));
    const i = args.indexOf("--req-id"), fd = Array.isArray(op.stdio) ? op.stdio[1] : undefined;
    assert.equal(typeof fd, "number"); writeSync(fd as number, args[i + 1]);
    const p = new EventEmitter(); Object.assign(p, { unref() {} });
    queueMicrotask(() => p.emit(falhar ? "error" : "spawn", ...(falhar ? [new Error("ENOENT")] : [])));
    return p as unknown as ChildProcess;
  }) as typeof spawn;
  const deps = { spawn: falso, mkdirSync, openSync, closeSync: (fd: number) => { fechados.push(fd); closeSync(fd); } };
  const op = { root, cli: "flow.ts", env: { NODE_ENV: "production" as const, PATH: "/bin" }, projetos: ["jarvis"], automatico: true };
  try {
    const rs = await Promise.all(ids.map((reqId) => iniciarFlow("Adicionar botão", "auto", "auto", "jarvis", { ...op, reqId }, deps)));
    assert.ok(rs.every((r) => r.encaminhado)); assert.equal(fechados.length, 2);
    for (const id of ids) assert.equal(readFileSync(join(root, "logs", `${id}.log`), "utf8"), id);
    falhar = true;
    assert.equal((await iniciarFlow("Adicionar botão", "auto", "auto", "jarvis", { ...op, reqId: ids[0] }, deps)).encaminhado, false);
    assert.equal(fechados.length, 3);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
