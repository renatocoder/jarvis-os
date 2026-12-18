// Inclui os testes do escritor no gate padrão (node --test lib/*.test.ts).
import "../scripts/flow/log-vivo.test.ts";
import "../scripts/flow/autonomo-vivo.test.ts";
import "../scripts/flow/processo-vivo.test.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { claudeEmLimite, resultadoClaude } from "../scripts/flow/saida-claude.ts";

test("stream do Claude preserva resultado, uso, custo e erro do payload final", () => {
  const resultado = { type: "result", result: "Resposta final", is_error: false, total_cost_usd: 0.02, usage: { input_tokens: 10, output_tokens: 20 } };
  const final = JSON.stringify(resultado);
  const stream = [JSON.stringify({ type: "system" }), JSON.stringify({ type: "assistant", message: "trabalhando" }), final, ""].join("\n");
  assert.equal(resultadoClaude(stream), final);
  assert.deepEqual(JSON.parse(resultadoClaude(stream)), resultado);
  assert.throws(() => resultadoClaude('{"type":"assistant","message":"429 rate limit"}\n'), /sem evento result/);
  assert.throws(() => resultadoClaude(""), /sem evento result/);
  const erro = { ...resultado, is_error: true };
  assert.deepEqual(JSON.parse(resultadoClaude(JSON.stringify(erro))), erro);
});

test("429 em ferramentas ou texto do agente não é limite do Claude, mesmo sem result", () => {
  const eventos = [
    { type: "user", message: { content: [{ type: "tool_result", content: "diff: 429 rate limit usage limit" }] } },
    { type: "assistant", message: { content: [{ type: "text", text: "vou corrigir o detector de 429" }] } },
    { type: "result", is_error: false, result: "Corrigido o caso de rate limit" },
  ];
  for (const evento of eventos) assert.equal(claudeEmLimite(JSON.stringify(evento), ""), false);
  assert.equal(claudeEmLimite(eventos.map((e) => JSON.stringify(e)).join("\n"), ""), false);
  assert.equal(claudeEmLimite("", "API respondeu HTTP 429"), true);
  assert.equal(claudeEmLimite(JSON.stringify({ type: "error", error: { type: "rate_limit_error" } }), ""), true);
  assert.equal(claudeEmLimite(JSON.stringify({ type: "result", is_error: true, errors: ["usage limit atingido"] }), ""), true);
  assert.equal(claudeEmLimite(JSON.stringify({ type: "result", is_error: true, result: "HTTP 429" }), ""), true);
  assert.equal(claudeEmLimite(JSON.stringify({ type: "result", is_error: true, result: "Erro de conexão" }), ""), false);
});
