import assert from "node:assert/strict";
import { test } from "node:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { lerLicoes, regrasDoAgente, registrarLicaoGate, selecionarLicoes } from "./regras.ts";

test("REGRAS explicita Karpathy e fornece só as lições pertinentes ao pedido", () => {
  const css = "- 2026-10-14: app/globals.css exige reiniciar o dev do Tailwind.";
  const licoes = `${css}\n- 2026-10-23: reserva durável antes do efeito no assistente de voz.\n`;
  const regras = regrasDoAgente("/flow", "Ajustar app/globals.css e Tailwind", licoes);
  for (const principio of ["Pensar antes de codar", "Simplicidade", "Mudanças cirúrgicas", "Critério de sucesso verificável"]) {
    assert.ok(regras.includes(principio));
  }
  assert.ok(regras.includes(css));
  assert.ok(!regras.includes("reserva durável"));
  assert.ok(regras.includes("/flow/skills/<nome>/SKILL.md"));
  assert.ok(regras.includes("não carregue LICOES.md inteiro"));
  assert.ok(regras.includes("o gate roda depois"));
  assert.ok(regrasDoAgente("/flow", "Editar receitas culinárias", licoes).includes("Nenhuma lição relevante"));
});

test("seleção normaliza acentos, caixa e plurais, preservando a ordem em empates", () => {
  const voz = "- 2026-10-23: VOZ exige reserva durável.\n  Falha ambígua nunca repete.";
  const reserva = "- 2026-10-24: reservas precisam ser duráveis.";
  const licoes = `# Lições\r\n\r\n${voz}\r\n${reserva}\r\n${voz}\r\n- 2026-10-25: Tailwind requer reinício.\r\n`;
  assert.deepEqual(selecionarLicoes("Melhorar voz com reserva duravel", licoes), [voz, reserva]);
  assert.deepEqual(selecionarLicoes("Adicionar uma tarefa, não alterar arquivos", licoes), []);
  assert.deepEqual(selecionarLicoes("", licoes), []);
  assert.deepEqual(selecionarLicoes("voz", "# Lições\n"), []);
});

test("seleção prioriza maior relevância, limita a cinco e ignora palavras parciais", () => {
  const licoes = Array.from({ length: 7 }, (_, i) => `- voz: orientação ${i}.`);
  const melhor = "- voz microfone: conferir a captura.";
  assert.deepEqual(selecionarLicoes("voz microfone", [...licoes, melhor].join("\n")), [melhor, ...licoes.slice(0, 4)]);
  assert.deepEqual(selecionarLicoes("microfone", "- microfonex: assunto diferente."), []);
});

test("reprovação gera lição durável e verificável, sem copiar logs ou duplicar o mesmo gate", () => {
  const dir = mkdtempSync(join(tmpdir(), "flow-licoes-"));
  const arquivo = join(dir, "licoes", "jarvis.md");
  const repo = join(dir, "repo");
  const resultado = { id: "t123", sha: "a".repeat(40), pedido: "Ajustar captura do microfone", ok: false,
    saida: "FALHA tipos (1.0s)\nFALHA testes (2.0s)\nFALHA segredos\ncredencial-privada-no-log\nGATE FALHOU: tipos, testes, segredos" };
  try {
    mkdirSync(repo);
    writeFileSync(join(repo, "LICOES.md"), "# Lições\n- Tailwind exige reinício.\n");
    const antes = readFileSync(join(repo, "LICOES.md"), "utf8");
    assert.equal(registrarLicaoGate(arquivo, { ...resultado, ok: true }), false);
    assert.equal(existsSync(arquivo), false);
    assert.equal(registrarLicaoGate(arquivo, resultado), true);
    const registrado = readFileSync(arquivo, "utf8");
    assert.match(registrado, /conferir os tipos/);
    assert.match(registrado, /sem enfraquecer as asserções/);
    assert.match(registrado, /remover credenciais/);
    assert.match(registrado, /flow-gate:t123:aaaaaaaa/);
    assert.ok(!registrado.includes("credencial-privada-no-log"));
    assert.equal(registrarLicaoGate(arquivo, resultado), false);
    assert.equal(readFileSync(arquivo, "utf8"), registrado);
    assert.equal(readFileSync(join(repo, "LICOES.md"), "utf8"), antes);

    // A lição continua disponível mesmo com a tarefa original já descartada.
    const regras = regrasDoAgente("/flow", "Corrigir captura do microfone", lerLicoes(repo, arquivo));
    assert.match(regras, /conferir os tipos/);
    assert.ok(!regras.includes("Tailwind exige reinício"));
    assert.equal(registrarLicaoGate(arquivo, { ...resultado, sha: "b".repeat(40) }), true);
    assert.equal((readFileSync(arquivo, "utf8").match(/<!-- flow-gate:/g) ?? []).length, 2);
    assert.equal(selecionarLicoes("microfone", lerLicoes(repo, arquivo)).length, 1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("saída vazia gera orientação conservadora e projeto não herda lições automáticas de outro", () => {
  const dir = mkdtempSync(join(tmpdir(), "flow-licoes-projetos-"));
  try {
    const jarvis = join(dir, "jarvis.md"), webapp = join(dir, "webapp.md");
    assert.equal(registrarLicaoGate(jarvis, { id: "t456", sha: "c".repeat(40), pedido: "Captura de áudio", ok: false, saida: "" }), true);
    assert.match(lerLicoes(dir, jarvis), /saída vazia não é aprovação/);
    assert.deepEqual(selecionarLicoes("áudio", lerLicoes(dir, webapp)), []);
    assert.equal(lerLicoes(dir, webapp), "\n");
    assert.equal(registrarLicaoGate(jarvis, { id: "t789", sha: "d".repeat(40), pedido: "Captura de áudio", ok: true, saida: "GATE OK" }), false);
    assert.ok(!readFileSync(jarvis, "utf8").includes("t789"));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
