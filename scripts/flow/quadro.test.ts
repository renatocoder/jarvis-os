import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { areasEmUso, outras, registrar, remover, vivas } from "./quadro.ts";

const com = (fn: (raiz: string) => void) => {
  const raiz = mkdtempSync(join(tmpdir(), "quadro-"));
  try { fn(raiz); } finally { rmSync(raiz, { recursive: true, force: true }); }
};

test("pid morto é limpo do quadro", () => com((raiz) => {
  const filho = spawnSync(process.execPath, ["-e", "0"]); // já encerrado: o pid não existe mais
  registrar({ id: "morta", dev: "codex", area: "voz", pid: filho.pid }, raiz);
  registrar({ id: "viva", dev: "claude", area: "", pid: process.pid }, raiz);
  assert.deepEqual(vivas(raiz).map((e) => e.id), ["viva"]);
}));

test("outras() exclui a própria tarefa e lista os arquivos", () => com((raiz) => {
  registrar({ id: "a", dev: "codex", area: "", pid: process.pid, arquivos: ["lib/x.ts", "app/y.tsx"] }, raiz);
  registrar({ id: "b", dev: "claude", area: "", pid: process.pid }, raiz);
  const texto = outras("b", raiz);
  assert.match(texto, /OUTRAS TAREFAS EM ANDAMENTO/);
  assert.match(texto, /a \(codex\)/);
  assert.match(texto, /lib\/x\.ts, app\/y\.tsx/);
  assert.doesNotMatch(texto, /\bb \(claude\)/);
  remover("a", raiz);
  assert.equal(outras("b", raiz), "");
}));

test("área ocupada aparece em areasEmUso()", () => com((raiz) => {
  registrar({ id: "a", dev: "codex", area: "voz", pid: process.pid }, raiz);
  assert.deepEqual([...areasEmUso(raiz)], ["voz"]);
}));
