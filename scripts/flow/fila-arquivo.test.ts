import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { acrescentar, areaDaLinhaEnviada, gravarAreas, lerAreas, limparChaves, marcarEnviado, trocarChaveAreas, umaLinha } from "./fila-arquivo.ts";

test("umaLinha preserva o pedido byte a byte, só as quebras de linha viram espaço", () => {
  assert.equal(umaLinha('ajuste {item.nome} e {"a":1}'), 'ajuste {item.nome} e {"a":1}');
  assert.equal(umaLinha('ajuste {item.nome}\ne {"a":1}\r\n"aspas"'), 'ajuste {item.nome} e {"a":1} "aspas"');
});

test("achados continuam sem chaves", () => {
  assert.equal(limparChaves("falha em {x}\nlinha 2 {\"a\":1}"), 'falha em x linha 2 "a":1');
});

test("marcarEnviado guarda a etiqueta para o reenfileiramento", () => {
  const { arq, limpar } = pasta();
  try {
    writeFileSync(arq, "- [ ] [webapp] ajuste\n");
    assert.equal(marcarEnviado(arq, "- [ ] [webapp] ajuste", "t1-aaaaaaaa"), true);
    assert.equal(readFileSync(arq, "utf8"), "- [x] t1-aaaaaaaa [webapp] ajuste\n");
    assert.equal(areaDaLinhaEnviada("- [x] t1-aaaaaaaa [webapp] ajuste", "t1-aaaaaaaa"), "webapp");
    assert.equal(areaDaLinhaEnviada("- [x] t1-aaaaaaaa ajuste", "t1-aaaaaaaa"), "");
  } finally { limpar(); }
});

function pasta() {
  const dir = mkdtempSync(join(tmpdir(), "fila-"));
  return { dir, arq: join(dir, "fila.md"), limpar: () => rmSync(dir, { recursive: true, force: true }) };
}

test("linha acrescentada depois da leitura continua no arquivo ao marcar o enviado", () => {
  const { dir, arq, limpar } = pasta();
  try {
    writeFileSync(arq, "- [ ] primeiro\n");
    const original = readFileSync(arq, "utf8").split("\n")[0]; // a fila.ts leu aqui…
    acrescentar(arq, "- [ ] [voz] chegou durante a espera"); // …e alguém acrescentou durante os 20 s
    assert.equal(marcarEnviado(arq, original, "t1"), true);
    assert.equal(readFileSync(arq, "utf8"), "- [x] t1 primeiro\n- [ ] [voz] chegou durante a espera\n");
    assert.deepEqual(readdirSync(dir), ["fila.md"]); // sem .tmp nem .lock
  } finally { limpar(); }
});

test("duas chamadas de acrescentar em paralelo não perdem linhas", async () => {
  const { arq, limpar } = pasta();
  try {
    await Promise.all(Array.from({ length: 20 }, (_, i) => Promise.resolve().then(() => acrescentar(arq, `- [ ] item ${i}`))));
    assert.equal(readFileSync(arq, "utf8").split("\n").filter(Boolean).length, 20);
  } finally { limpar(); }
});

test("linha que sumiu vira no-op", () => {
  const { arq, limpar } = pasta();
  try {
    writeFileSync(arq, "- [ ] outro\n");
    assert.equal(marcarEnviado(arq, "- [ ] sumiu", "t2"), false);
    assert.equal(readFileSync(arq, "utf8"), "- [ ] outro\n");
  } finally { limpar(); }
});

test("áreas: grava, troca a chave e remove", () => {
  const { dir, arq, limpar } = pasta();
  const areas = join(dir, "fila-areas.json");
  try {
    gravarAreas(areas, "pendente-1", "voz");
    trocarChaveAreas(areas, "pendente-1", "t9");
    assert.deepEqual(lerAreas(areas), { t9: "voz" });
    gravarAreas(areas, "t9", null);
    assert.deepEqual(lerAreas(areas), {});
    assert.equal(readdirSync(dir).filter((f) => /tmp|lock/.test(f)).length, 0);
    void arq;
  } finally { limpar(); }
});
