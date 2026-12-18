import test from "node:test";
import assert from "node:assert/strict";
import { COMANDOS_RESERVADOS, validarPedidoFlow } from "./flow-inicio.ts";

test("pedido igual a comando reservado é recusado, em qualquer caixa e com espaços", () => {
  for (const c of COMANDOS_RESERVADOS) {
    for (const p of [c, c.toUpperCase(), `  ${c}\n`]) {
      assert.throws(() => validarPedidoFlow(p, "auto", "auto", "jarvis", ["jarvis"]), /comando reservado/);
    }
  }
});

test("pedido de tarefa que apenas começa com a palavra segue válido", () => {
  assert.equal(validarPedidoFlow("  limpar o cache da /ia  ", "auto", "auto", "jarvis", ["jarvis"]), "limpar o cache da /ia");
});
