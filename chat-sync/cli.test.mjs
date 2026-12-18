import test from "node:test";
import assert from "node:assert/strict";
import { resolveVault } from "./cli.mjs";

test("resolve um único vault com prioridade para argumento, ambiente e padrão", () => {
  assert.equal(resolveVault([], { JARVIS_VAULT: "/a" }, "/h"), "/a");
  assert.equal(resolveVault(["--vault", "/b"], { JARVIS_VAULT: "/a" }, "/h"), "/b");
  assert.equal(resolveVault([], {}, "/h"), "/h/Documentos/Obsidian Vault");
});

test("mantém o erro de --vault sem diretório", () => {
  for (const args of [["--vault"], ["--vault", "--apply"]]) {
    assert.throws(() => resolveVault(args, {}, "/h"), { message: "--vault exige um diretório" });
  }
});
