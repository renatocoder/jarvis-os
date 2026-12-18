import { test } from "node:test";
import assert from "node:assert/strict";
import { codexEmLimite } from "./saida-codex.ts";

const saida = (...eventos: unknown[]) => eventos.map((e) => JSON.stringify(e)).join("\n");
const mensagem = (text: string) => ({ type: "item.completed", item: { type: "agent_message", text } });

test("Codex em limite depois de mensagem de andamento continua sendo limite", () => {
  for (const erro of [
    { type: "error", message: "429 Too Many Requests" },
    { type: "turn.failed", error: { message: "Rate limit exceeded" } },
    { error: { message: "Usage limit reached" } },
  ]) {
    assert.equal(codexEmLimite(saida(mensagem("Vou ler os arquivos."), erro), ""), true);
  }
});

test("Codex sem mensagem com 429 no stderr continua sendo limite", () => {
  assert.equal(codexEmLimite("", "request failed: HTTP 429"), true);
});

test("mensagem concluída citando rate limit ou 429 não é diagnóstico de limite", () => {
  assert.equal(codexEmLimite(saida(
    mensagem("Corrigido o diagnóstico de rate limit e 429."),
    { type: "turn.completed", usage: { input_tokens: 10, output_tokens: 5 } },
  ), ""), false);
  assert.equal(codexEmLimite(saida({ type: "turn.failed", error: { message: "Connection closed" } }), ""), false);
});
