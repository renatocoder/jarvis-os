import { test } from "node:test";
import assert from "node:assert/strict";
import nextConfig from "../next.config.ts";
import { ORIGENS_DESKTOP, politicaEnquadramento } from "./enquadramento.ts";

const politica = "frame-ancestors 'self' http://127.0.0.1:3100 http://localhost:3100";

test("enquadramento permite somente a própria origem e as duas origens do desktop", () => {
  assert.deepEqual(ORIGENS_DESKTOP, ["http://127.0.0.1:3100", "http://localhost:3100"]);
  assert.equal(politicaEnquadramento(), politica);
  const fontes = politicaEnquadramento().split(" ").slice(1);
  assert.deepEqual(fontes, ["'self'", ...ORIGENS_DESKTOP]);
  for (const proibida of ["*", "http:", "http://127.0.0.1:3000", "http://localhost:3001", "http://pop-os:3100", "http://evil"]) {
    assert.ok(!fontes.includes(proibida), proibida);
  }
});

test("headers do Next cobrem todas as páginas, PIN e APIs, sem X-Frame-Options", async () => {
  assert.ok(nextConfig.headers);
  const regras = await nextConfig.headers();
  const global = regras.find((regra) => regra.source === "/:path*");
  assert.ok(global);
  assert.equal(global.has, undefined);
  assert.equal(global.missing, undefined);
  assert.deepEqual(global.headers, [{ key: "Content-Security-Policy", value: politica }]);
  for (const regra of regras) {
    assert.ok(!regra.headers.some((header) => header.key.toLowerCase() === "x-frame-options"));
  }
});

test("a regra específica de demos preserva o sandbox após a política global", async () => {
  assert.ok(nextConfig.headers);
  const regras = await nextConfig.headers();
  const indiceGlobal = regras.findIndex((regra) => regra.source === "/:path*");
  const indiceDemo = regras.findIndex((regra) => regra.source === "/api/ultron/demo/:slug");
  assert.ok(indiceGlobal >= 0 && indiceDemo > indiceGlobal);
  assert.deepEqual(regras[indiceDemo].headers, [{
    key: "Content-Security-Policy", value: `${politica}; sandbox allow-scripts`,
  }]);
  assert.equal(regras[indiceDemo].has, undefined);
  assert.equal(regras[indiceDemo].missing, undefined);
});
