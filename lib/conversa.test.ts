import assert from "node:assert/strict";
import { test } from "node:test";
import { CONVERSA, encerraConversa, fimDeFala, paraFala, type Amostra } from "./conversa.ts";

function amostras(ate: number, nivel: (t: number) => number): Amostra[] {
  return Array.from({ length: Math.floor(ate / 50) + 1 }, (_, i) => ({ t: i * 50, nivel: nivel(i * 50) }));
}

test("silêncio só encerra vazio aos oito segundos", () => {
  assert.deepEqual(fimDeFala([]), { parar: false, motivo: null, ouviuFala: false });
  assert.deepEqual(fimDeFala(amostras(2000, () => 0)), { parar: false, motivo: null, ouviuFala: false });
  assert.equal(fimDeFala(amostras(7950, () => 0)).parar, false);
  assert.deepEqual(fimDeFala(amostras(CONVERSA.semFalaMs, () => 0)), { parar: true, motivo: "sem-fala", ouviuFala: false });
});

test("fala curta espera 1,2 segundo desde a última fala", () => {
  const nivel = (t: number) => t >= 350 && t <= 850 ? 0.3 : 0.005;
  assert.deepEqual(fimDeFala(amostras(1950, nivel)), { parar: false, motivo: null, ouviuFala: true });
  assert.deepEqual(fimDeFala(amostras(2050, nivel)), { parar: true, motivo: "silencio", ouviuFala: true });
});

test("fala longa com pausas de 0,8 segundo continua até o silêncio final", () => {
  const nivel = (t: number) => t >= 300 && t <= 20000 && t % 2000 <= 1150 ? 0.4 : 0.005;
  const serie = amostras(20000, nivel);
  for (let i = 1; i <= serie.length; i++) assert.equal(fimDeFala(serie.slice(0, i)).parar, false);
  assert.deepEqual(fimDeFala(amostras(21200, nivel)), { parar: true, motivo: "silencio", ouviuFala: true });
});

test("teto de trinta segundos interrompe inclusive fala contínua", () => {
  const nivel = (t: number) => t < 300 ? 0.005 : 0.4;
  assert.equal(fimDeFala(amostras(29950, nivel)).parar, false);
  assert.deepEqual(fimDeFala(amostras(CONVERSA.tetoMs, nivel)), { parar: true, motivo: "teto", ouviuFala: true });
});

test("ruído constante é absorvido pela calibração e não é enviado", () => {
  assert.deepEqual(fimDeFala(amostras(8000, () => 0.15)), { parar: true, motivo: "sem-fala", ouviuFala: false });
});

test("fala acima do ruído calibrado e do mínimo absoluto é detectada", () => {
  assert.equal(fimDeFala(amostras(1000, (t) => t < 500 ? 0.1 : 0.4)).ouviuFala, true);
  assert.equal(fimDeFala(amostras(1000, () => 0.01)).ouviuFala, false);
  const serie = amostras(2050, (t) => t >= 350 && t <= 850 ? 0.3 : 0.005);
  assert.deepEqual(fimDeFala(serie.map((a) => ({ ...a, t: a.t + 100000 }))), fimDeFala(serie));
});

test("paraFala remove código e markdown, mantendo texto dos links e listas", () => {
  assert.equal(paraFala('# **Olá**, _Usuário_!\n- Veja [a tarefa](https://exemplo.com).\n1. Use `hoje`.\n```ts\nsegredo();\n```\n> Pronto.'),
    "Olá! Veja a tarefa. Use hoje. Pronto.");
  assert.equal(paraFala("Antes\n~~~js\ncodigo();\n~~~\n- [x] Feito\n![foto](foto.jpg)"), "Antes Feito");
  assert.equal(paraFala("```ts\nbloco sem fechamento"), "");
});

test("paraFala preserva caracteres literais em nomes, números e código em linha", () => {
  const literal = "minha_tarefa, #1, a_b_c, x__y__z e 2 * 3.";
  assert.equal(paraFala(literal), literal);
  assert.equal(paraFala("Use `minha_tarefa`, `#1` e `*literal*`."), "Use minha_tarefa, #1 e *literal*.");
  assert.equal(paraFala("## Fila #1\n**minha_tarefa** e _#1_."), "Fila #1 minha_tarefa e #1.");
  assert.equal(paraFala("**Minha** _tarefa_ __pronta__ ***agora***."), "Minha tarefa pronta agora.");
});

test("despedidas independem de acentos, pontuação e maiúsculas", () => {
  for (const texto of ["Tchau!", "obrigado, Jarvis", "OBRIGADA!", "Fíca quieto.", "Jarvis, fica quieto!"]) {
    assert.equal(encerraConversa(texto), true, texto);
  }
  for (const texto of ["obrigado pela tarefa, agora marca X", "não fica quieto", "vou dizer tchau amanhã", "", "tchauzinho"]) {
    assert.equal(encerraConversa(texto), false, texto);
  }
});
