import test from "node:test";
import assert from "node:assert/strict";
import { blocks } from "./md.ts";

test("lista com - e *", () => {
  const b = blocks("- um\n* dois");
  assert.deepEqual(b, [{ kind: "ul", items: [[{ kind: "text", text: "um" }], [{ kind: "text", text: "dois" }]] }]);
});

test("lista numerada", () => {
  const b = blocks("1. a\n2. b");
  assert.equal(b[0].kind, "ol");
  assert.equal((b[0] as { items: unknown[] }).items.length, 2);
});

test("negrito e código", () => {
  const b = blocks("Total **R$ 10,00** em `x`");
  assert.deepEqual(b, [{ kind: "p", inline: [
    { kind: "text", text: "Total " }, { kind: "bold", text: "R$ 10,00" },
    { kind: "text", text: " em " }, { kind: "code", text: "x" },
  ] }]);
});

test("mistura parágrafo e lista", () => {
  const b = blocks("Veja:\n- **a**\n- b\n\nFim");
  assert.deepEqual(b.map((x) => x.kind), ["p", "ul", "p"]);
});

test("linha incompleta não vira item (streaming)", () => {
  assert.deepEqual(blocks("- "), []);
  assert.deepEqual(blocks("1. "), []);
  assert.deepEqual(blocks("- um\n-"), [{ kind: "ul", items: [[{ kind: "text", text: "um" }]] }]);
});

test("<script> sai como texto", () => {
  const b = blocks("<script>alert(1)</script>");
  assert.deepEqual(b, [{ kind: "p", inline: [{ kind: "text", text: "<script>alert(1)</script>" }] }]);
});
