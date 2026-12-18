import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile, readdir } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { applyOperations, applyAndAdvance } from "./apply.mjs";

async function fixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), "chat-sync-apply-"));
  await mkdir(path.join(root, "modelos"), { recursive: true });
  await mkdir(path.join(root, "diario"), { recursive: true });
  await mkdir(path.join(root, "tarefas", "pessoal"), { recursive: true });
  await writeFile(path.join(root, "modelos", "Diário.md"), "# {{date}}\n\n## Hoje\n\n## Como estou\n- seguro\n");
  await writeFile(path.join(root, "modelos", "Tarefa.md"), "---\nstatus: aberta\n---\n\n# {{nome}}\n");
  await writeFile(path.join(root, "Jarvis.md"), "# Jarvis\n");
  return { root, clean: () => rm(root, { recursive: true, force: true }) };
}

test("grava diário em Hoje e tarefa no destino, converte links ausentes em texto", async () => {
  const f = await fixture();
  try {
    await applyOperations([
      { op: "append_diario", arquivo: "diario/2026-10-18.md", texto: "Avancei em [[Jarvis]] e [[Cidade Fantasma]]." },
      { op: "criar_tarefa", pasta: "facul", texto: "Revisar prova" },
    ], { vaultPath: f.root, apply: true });
    const diary = await readFile(path.join(f.root, "diario", "2026-10-18.md"), "utf8");
    assert.match(diary, /## Hoje[\s\S]*\[\[Jarvis\]\] e Cidade Fantasma/);
    assert.doesNotMatch(diary.split("## Como estou")[1], /Avancei/);
    assert.match(diary, /Cidade Fantasma\.\n\n## Como estou/);
    assert.match(await readFile(path.join(f.root, "tarefas", "facul", "Revisar prova.md"), "utf8"), /status: aberta/);
  } finally { await f.clean(); }
});

test("substitui title no modelo de tarefa mantendo os marcadores antigos", async () => {
  const f = await fixture();
  try {
    await writeFile(path.join(f.root, "modelos", "Tarefa.md"), "---\nstatus: aberta\n---\n# {{title}}\n{{nome}}\n{{titulo}}\n");
    await applyOperations([{ op: "criar_tarefa", texto: "Comprar pão" }], { vaultPath: f.root, apply: true });
    const content = await readFile(path.join(f.root, "tarefas", "pessoal", "Comprar pão.md"), "utf8");
    assert.equal(content, "---\nstatus: aberta\n---\n# Comprar pão\nComprar pão\nComprar pão\n");
    assert.doesNotMatch(content, /\{\{title\}\}/);
  } finally { await f.clean(); }
});

test("normaliza o slug de tarefa removendo crases, barras e pontuação final", async () => {
  const f = await fixture();
  try {
    await applyOperations([
      { op: "criar_tarefa", texto: "Aprovar a tarefa na aba `/ia` do Jarvis." },
      { op: "criar_tarefa", texto: "Tarefa sem pontuação" },
    ], { vaultPath: f.root, apply: true });
    assert.ok((await readdir(path.join(f.root, "tarefas", "pessoal"))).includes("Aprovar a tarefa na aba ia do Jarvis.md"));
    assert.ok((await readdir(path.join(f.root, "tarefas", "pessoal"))).includes("Tarefa sem pontuação.md"));
    assert.ok(!(await readdir(path.join(f.root, "tarefas", "pessoal"))).some((name) => name.includes("..")));
  } finally { await f.clean(); }
});

test("descarta caminhos ia e privado, mas recusa raiz nessas pastas", async () => {
  const f = await fixture();
  try {
    for (const blocked of ["ia/nota.md", "privado/nota.md"]) {
      const result = await applyOperations([{ op: "concluir_tarefa", arquivo: blocked, texto: "Tarefa" }], { vaultPath: f.root, apply: true });
      assert.deepEqual(result.results, []);
      assert.match(result.plan.descartados[0], /# descartado: Tarefa \(caminho proibido:/i);
    }
    for (const folder of ["ia", "privado"]) {
      await assert.rejects(applyOperations([], { vaultPath: path.join(f.root, folder), apply: true }), /proibido/i);
    }
  } finally { await f.clean(); }
});

test("ignora tarefa duplicada normalizada e reaplicar operações é idempotente", async () => {
  const f = await fixture();
  try {
    await mkdir(path.join(f.root, "tarefas", "facul"), { recursive: true });
    await writeFile(path.join(f.root, "tarefas", "facul", "Revisão.md"), "# Revisão da prova\n");
    const ops = [
      { op: "criar_tarefa", texto: "  revisao   da prova ", pasta: "pessoal" },
      { op: "append_diario", arquivo: "diario/2026-10-18.md", texto: "Fato novo" },
      { op: "atualizar_sobre_mim", texto: "Prefiro manhãs" },
    ];
    await applyOperations(ops, { vaultPath: f.root, apply: true });
    const before = await Promise.all(["diario/2026-10-18.md", "sobre-mim.md"].map((p) => readFile(path.join(f.root, p), "utf8")));
    await applyOperations(ops, { vaultPath: f.root, apply: true });
    const after = await Promise.all(["diario/2026-10-18.md", "sobre-mim.md"].map((p) => readFile(path.join(f.root, p), "utf8")));
    assert.deepEqual(after, before);
    assert.deepEqual(await readdir(path.join(f.root, "tarefas", "pessoal")), []);
  } finally { await f.clean(); }
});

test("cursor só avança depois de todas as gravações", async () => {
  const f = await fixture();
  try {
    let advanced = false;
    await assert.rejects(applyAndAdvance([
      { op: "append_diario", arquivo: "diario/2026-10-18.md", texto: "Primeiro" },
      { op: "concluir_tarefa", arquivo: "tarefas/pessoal/inexistente.md", texto: "Inexistente" },
    ], () => { advanced = true; }, { vaultPath: f.root }));
    assert.equal(advanced, false);
    const diary = await readFile(path.join(f.root, "diario", "2026-10-18.md"), "utf8");
    assert.match(diary, /Primeiro/);
  } finally { await f.clean(); }
});

test("defaults de diário e sobre mim são os mesmos na prévia e na gravação", async () => {
  const f = await fixture();
  try {
    const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
    const ops = [{ op: "append_diario", texto: "Avancei hoje" }, { op: "atualizar_sobre_mim", texto: "Prefiro manhãs" }];
    const preview = await applyOperations(ops, { vaultPath: f.root });
    assert.deepEqual(preview.plan.map((op) => op.arquivo), [`diario/${today}.md`, "sobre-mim.md"]);
    const applied = await applyOperations(ops, { vaultPath: f.root, apply: true });
    assert.deepEqual(applied.plan, preview.plan);
    assert.match(await readFile(path.join(f.root, `diario/${today}.md`), "utf8"), /Avancei hoje/);
    assert.match(await readFile(path.join(f.root, "sobre-mim.md"), "utf8"), /Prefiro manhãs/);
  } finally { await f.clean(); }
});

test("op inválida vira descarte e não impede a válida nem cria pastas proibidas", async () => {
  const f = await fixture();
  try {
    const ops = [
      { op: "criar_tarefa", texto: "Comprar café", pasta: "pessoal" },
      { op: "criar_tarefa", texto: "Consulta", pasta: "privado" },
      { op: "append_diario", texto: "Nota", arquivo: "ia/x.md" },
      { op: "append_diario", texto: "  " },
    ];
    const preview = await applyOperations(ops, { vaultPath: f.root });
    const applied = await applyOperations(ops, { vaultPath: f.root, apply: true });
    assert.equal(applied.plan.length, 1);
    assert.equal(applied.results[0].changed, true);
    assert.equal(applied.plan.descartados.length, 3);
    assert.deepEqual(applied.plan.descartados, preview.plan.descartados);
    assert.match(applied.plan.descartados[0], /pasta de tarefa inválida/);
    assert.match(applied.plan.descartados[1], /caminho proibido/);
    assert.match(applied.plan.descartados[2], /texto inválido/);
    assert.deepEqual(JSON.parse(JSON.stringify(applied)).descartados, applied.plan.descartados);
    const dirs = await readdir(f.root);
    assert.ok(!dirs.includes("ia") && !dirs.includes("privado"));
    assert.match(await readFile(path.join(f.root, "tarefas/pessoal/Comprar café.md"), "utf8"), /# Comprar café/);
    assert.equal((await applyOperations(ops, { vaultPath: f.root, apply: true })).results[0].changed, false);
  } finally { await f.clean(); }
});

test("valida texto, diário e título antes de aplicar qualquer operação", async () => {
  const f = await fixture();
  try {
    const ops = [
      ...["", " ", "..."].flatMap((texto) => ["append_diario", "atualizar_sobre_mim", "criar_tarefa", "concluir_tarefa"].map((op) => ({ op, texto, arquivo: op === "concluir_tarefa" ? "tarefas/pessoal/X.md" : undefined }))),
      { op: "append_diario", texto: "Fato", arquivo: "sobre-mim.md" },
      ...["x".repeat(81), "A:B", "A?B", "A\\B", 'A"B', "A*B", "A<B", "A>B", "A|B", "A\nB", "A`B", "A/B"].map((title) => ({ op: "criar_tarefa", texto: "Tarefa válida", arquivo: `tarefas/pessoal/${title}.md` })),
    ];
    const result = await applyOperations(ops, { vaultPath: f.root, apply: true });
    assert.equal(result.plan.length, 0);
    assert.equal(result.plan.descartados.length, ops.length);
    assert.deepEqual(result.results, []);
    assert.deepEqual(await readdir(path.join(f.root, "tarefas/pessoal")), []);
  } finally { await f.clean(); }
});

test("duplicatas incluem feitas, checklist e título fora do frontmatter", async () => {
  const f = await fixture();
  try {
    await mkdir(path.join(f.root, "tarefas/facul/feitas"), { recursive: true });
    await writeFile(path.join(f.root, "tarefas/facul/feitas/Estudar algebra.md"), "# Estudar álgebra\n");
    await writeFile(path.join(f.root, "tarefas/facul/feitas/Conferir notas.md"), "Sem H1 no corpo\n");
    await writeFile(path.join(f.root, "tarefas/pessoal/Lista.md"), '---\ntitle: "# falso"\ncomentario: |\n# falso\n---\n# Real\n- [ ] Comprar [[pão]]\n');
    const ops = ["ESTUDAR álgebra", " COMPRAR   pão ", "REAL", "CONFERIR NOTAS", "falso"].map((texto) => ({ op: "criar_tarefa", texto }));
    const first = await applyOperations(ops, { vaultPath: f.root, apply: true });
    assert.deepEqual(first.results.map((op) => op.changed), [false, false, false, false, true]);
    const second = await applyOperations(ops, { vaultPath: f.root, apply: true });
    assert.deepEqual(second.results.map((op) => op.changed), [false, false, false, false, false]);
    assert.match(await readFile(path.join(f.root, "tarefas/pessoal/falso.md"), "utf8"), /# falso/);
  } finally { await f.clean(); }
});

test("apply calcula caminho curto e corpo para tarefa longa sem arquivo", async () => {
  const f = await fixture();
  try {
    const texto = "Revisar: exercícios? " + "de cálculo e álgebra ".repeat(12);
    const ops = [{ op: "criar_tarefa", pasta: "facul", texto }];
    const first = await applyOperations(ops, { vaultPath: f.root, apply: true });
    assert.deepEqual(first.plan.descartados, []);
    assert.equal(first.results[0].changed, true);
    const arquivo = first.plan[0].arquivo;
    const title = path.basename(arquivo, ".md");
    assert.ok(title.length <= 80);
    assert.doesNotMatch(title, /[\\/:*?"<>|`\r\n]/);
    const content = await readFile(path.join(f.root, arquivo), "utf8");
    assert.ok(content.includes(`# ${title}\n`));
    assert.ok(content.includes(texto));
    assert.equal((await applyOperations(ops, { vaultPath: f.root, apply: true })).results[0].changed, false);
  } finally { await f.clean(); }
});

test("links internos existentes em subpastas e com seção são preservados; links bloqueados viram texto", async () => {
  const f = await fixture();
  try {
    await mkdir(path.join(f.root, "projetos"), { recursive: true });
    await writeFile(path.join(f.root, "projetos", "Jarvis.md"), "# Jarvis\n");
    await mkdir(path.join(f.root, "ia"), { recursive: true });
    await writeFile(path.join(f.root, "ia", "nota.md"), "privado");
    await applyOperations([{ op: "append_diario", arquivo: "diario/2026-10-18.md", texto: "[[Jarvis#Plano]] [[ia/nota]]" }], { vaultPath: f.root, apply: true });
    const diary = await readFile(path.join(f.root, "diario", "2026-10-18.md"), "utf8");
    assert.match(diary, /\[\[Jarvis#Plano\]\] ia\/nota/);
  } finally { await f.clean(); }
});
