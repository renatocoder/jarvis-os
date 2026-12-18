import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { reconcile } from "./reconcile.mjs";
import { applyOperations } from "./apply.mjs";

async function vaultFixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), "chat-sync-vault-"));
  await mkdir(path.join(root, "tarefas", "pessoal"), { recursive: true });
  await mkdir(path.join(root, "diario"), { recursive: true });
  await writeFile(path.join(root, "Início.md"), "# Início\n");
  await writeFile(path.join(root, "sobre-mim.md"), "# Sobre mim\n");
  await writeFile(path.join(root, "tarefas", "pessoal", "01.md"), "# Comprar pão\n");
  await writeFile(path.join(root, "Jarvis.md"), "# Jarvis\n");
  await writeFile(path.join(root, "diario", "2026-10-18.md"), "Hoje avancei no Jarvis.\n");
  return { root, clean: () => rm(root, { recursive: true, force: true }) };
}

test("reconcilia sem repetir tarefa ou diário, não cria link inexistente e ignora feita sem fonte explícita", async () => {
  const fixture = await vaultFixture();
  try {
    const result = await reconcile({
      vaultPath: fixture.root,
      today: "2026-10-18",
      extraction: {
        fatos: [{ texto: "Hoje avancei no Jarvis.", fonte: "t1" }],
        decisoes: [{ texto: "Mora em [[Cidade Fantasma]]", fonte: "t1" }],
        tarefas: [
          { texto: "  COMPRAR   pão ", estado: "nova", fonte: "t2" },
          { texto: "Revisar orçamento", estado: "feita", fonte: "t3" },
        ],
      },
      turns: [{ id: "t3", role: "assistant", text: "Revisar orçamento" }],
      decide: async (candidates) => candidates.map((candidate) => ({ ...candidate, destino: "diario" })),
    });
    assert.equal(result.operations.some((op) => op.op === "criar_tarefa" && op.texto.includes("COMPRAR")), false);
    assert.equal(result.operations.some((op) => op.op === "concluir_tarefa"), false);
    assert.equal(result.operations.filter((op) => op.op === "append_diario").length, 1);
    assert.match(result.patch, /Cidade Fantasma/);
    assert.doesNotMatch(result.patch, /\[\[Cidade Fantasma\]\]/);
    assert.match(result.patch, /Revisar orçamento/);
  } finally {
    await fixture.clean();
  }
});

test("patch lista cada item descartado com o motivo", async () => {
  const fixture = await vaultFixture();
  try {
    const result = await reconcile({
      vaultPath: fixture.root,
      today: "2026-10-18",
      extraction: {
        fatos: [
          { texto: "Hoje avancei no Jarvis.", fonte: "u1" },
          { texto: "Nota confidencial na pasta privada", fonte: "u1" },
          { texto: "Gosta de café forte", fonte: "u1" },
        ],
        decisoes: [],
        tarefas: [
          { texto: "Comprar pão", estado: "nova", fonte: "u1" },
          { texto: "Comprar pão", estado: "feita", fonte: "a1" },
          { texto: "Revisar orçamento", estado: "feita", fonte: "u1" },
        ],
      },
      turns: [{ id: "u1", role: "user", text: "oi" }, { id: "a1", role: "assistant", text: "Comprar pão" }],
      decide: async (candidates) => candidates.filter((c) => c.texto.includes("Revisar")),
    });
    const lines = result.patch.split("\n");
    assert.ok(lines.includes("# descartado: Hoje avancei no Jarvis. (duplicata)"), result.patch);
    assert.ok(lines.includes("# descartado: Comprar pão (duplicata)"), result.patch);
    assert.ok(lines.includes("# descartado: Nota confidencial na pasta privada (privado/ia)"), result.patch);
    assert.ok(lines.includes("# descartado: Comprar pão (estado feita sem fonte)"), result.patch);
    assert.ok(lines.includes("# descartado: Gosta de café forte (não selecionado pelo modelo)"), result.patch);
    assert.ok(lines.includes("# descartado: Revisar orçamento (nota inexistente)"), result.patch);
  } finally {
    await fixture.clean();
  }
});

test("cria tarefas abertas sem depender da seleção do modelo", async () => {
  const fixture = await vaultFixture();
  try {
    let decideCalls = 0;
    const result = await reconcile({
      vaultPath: fixture.root,
      extraction: { tarefas: ["Aprovar a tarefa na aba /ia", "Testar o apply numa cópia do vault", "Esperar a aprovação da F4"].map((texto) => ({ texto, estado: "nova" })) },
      decide: async () => { decideCalls++; return []; },
    });
    assert.equal(result.operations.filter((op) => op.op === "criar_tarefa").length, 3);
    assert.equal(decideCalls, 0);
  } finally { await fixture.clean(); }
});

test("descarta tarefas concluídas depois da extração apenas quando há marcador e correspondência suficiente", async () => {
  const fixture = await vaultFixture();
  try {
    const tarefas = ["Limpar a sessão", "Começar o reconciliador em dry-run", "Correções pequenas dentro de chat-sync/ podem ser mandadas direto", "Revisar políticas do cartão", "Concluir isso"].map((texto, i) => ({ texto, estado: "nova", fonte: `u${i}` }));
    const turns = [
      ...tarefas.map((t) => ({ id: t.fonte, role: "user", text: t.texto })),
      { id: "a1", role: "assistant", text: "Pronto, concluí a sessão de Limpar a sessão e Começar o reconciliador em dry-run." },
      { id: "a2", role: "assistant", text: "Correções pequenas dentro de chat-sync/ podem ser mandadas direto." },
      { id: "a3", role: "assistant", text: "O teste passou sobre outro tema." },
      { id: "a4", role: "assistant", text: "Concluí isso." },
    ];
    const result = await reconcile({ vaultPath: fixture.root, extraction: { tarefas }, turns, decide: async () => [] });
    assert.equal(result.operations.filter((op) => op.op === "criar_tarefa").length, 2); // Limpar, Começar e Concluir saem como já feitas
    assert.match(result.patch, /Limpar a sessão \(já feita na sessão\)/);
    assert.match(result.patch, /Começar o reconciliador em dry-run \(já feita na sessão\)/);
    assert.ok(result.operations.some((op) => op.op === "criar_tarefa" && op.texto.includes("Correções pequenas dentro de chat-sync/")));
    assert.doesNotMatch(result.patch, /Revisar políticas do cartão \(já feita na sessão\)/);
    assert.match(result.patch, /Concluir isso \(já feita na sessão\)/);
  } finally { await fixture.clean(); }
});

test("completionMarker reconhece as formas solicitadas sem descartar frases negadas", async () => {
  const fixture = await vaultFixture();
  try {
    const cases = [
      ["Concluir isso", "Concluí isso."],
      ["Revisar relatório", "Conclui relatório."],
      ["Revisar agenda", "Concluiu a agenda."],
      ["Revisar cartão", "Concluído o cartão."],
      ["Revisar recibo", "Terminei o recibo."],
      ["Revisar reunião", "Feita a reunião."],
      ["Revisar commit", "Commitei o commit."],
      ["Revisar prova", "Passou a prova."],
      ["Revisar plano", "Pronto, o plano."],
    ];
    const tarefas = cases.map(([texto], i) => ({ texto, estado: "nova", fonte: `u${i}` }));
    const turns = [
      ...tarefas.map((t) => ({ id: t.fonte, role: "user", text: t.texto })),
      ...cases.map(([, completion], i) => ({ id: `a${i}`, role: "assistant", text: completion })),
      { id: "u-negado", role: "user", text: "Revisar senha" },
      { id: "a-negado", role: "assistant", text: "Não concluí revisar senha." },
      { id: "u-futuro", role: "user", text: "Revisar backup" },
      { id: "a-futuro", role: "assistant", text: "Ainda falta revisar o backup." },
    ];
    tarefas.push({ texto: "Revisar senha", estado: "nova", fonte: "u-negado" }, { texto: "Revisar backup", estado: "nova", fonte: "u-futuro" });
    const result = await reconcile({ vaultPath: fixture.root, extraction: { tarefas }, turns, decide: async () => [] });
    assert.equal(result.operations.filter((op) => op.op === "criar_tarefa").length, 2);
    assert.equal((result.patch.match(/já feita na sessão/g) ?? []).length, cases.length);
  } finally { await fixture.clean(); }
});

test("frases reais da sessão f63ce4d6: só a tarefa legítima vira criar_tarefa", async () => {
  const fixture = await vaultFixture();
  try {
    const textos = ["Aprovar cada tarefa na aba `/ia`.", "Esperar a aprovação da F4 na aba /ia.", "Limpar a sessão.", "Testar o apply numa cópia do vault e ligar no real."];
    const tarefas = textos.map((texto, i) => ({ texto, estado: "nova", fonte: `a${i}` }));
    const turns = [
      ...tarefas.map((t) => ({ id: t.fonte, role: "assistant", text: t.texto })),
      { id: "a-f4", role: "assistant", text: "A F4 foi publicada." },
      { id: "a-fim", role: "assistant", text: "Limpei a sessão." },
    ];
    const result = await reconcile({ vaultPath: fixture.root, extraction: { tarefas }, turns, decide: async () => [] });
    const criadas = result.operations.filter((op) => op.op === "criar_tarefa");
    assert.equal(criadas.length, 1, result.patch);
    assert.match(criadas[0].texto, /Testar o apply/);
    assert.match(result.patch, /Aprovar cada tarefa.*\(regra, não tarefa\)/);
    assert.match(result.patch, /Esperar a aprovação da F4.*\(já feita na sessão\)/);
    assert.match(result.patch, /Limpar a sessão\. \(já feita na sessão\)/);
  } finally { await fixture.clean(); }
});

test("falha do modelo não impede tarefas e registra fatos como modelo indisponível", async () => {
  const fixture = await vaultFixture();
  try {
    const result = await reconcile({
      vaultPath: fixture.root,
      extraction: {
        fatos: [{ texto: "Tem um cachorro chamado Pingo" }],
        tarefas: ["Preparar apresentação", "Enviar relatório"].map((texto) => ({ texto, estado: "nova" })),
      },
      decide: async () => { throw new Error("Ollama indisponível"); },
    });
    assert.equal(result.operations.filter((op) => op.op === "criar_tarefa").length, 2);
    assert.match(result.patch, /# descartado: Tem um cachorro chamado Pingo \(modelo indisponível\)/);
  } finally { await fixture.clean(); }
});

test("ignora ids repetidos devolvidos pelo modelo", async () => {
  const fixture = await vaultFixture();
  try {
    const result = await reconcile({
      vaultPath: fixture.root,
      extraction: { fatos: [{ texto: "Tem um cachorro chamado Pingo" }] },
      decide: async (candidates) => [{ id: candidates[0].id, destino: "sobre_mim" }, { id: candidates[0].id, destino: "diario" }],
    });
    assert.equal(result.operations.length, 1);
  } finally { await fixture.clean(); }
});

test("resultado do modelo que não é array descarta fatos sem derrubar o reconcile", async () => {
  const fixture = await vaultFixture();
  try {
    const result = await reconcile({
      vaultPath: fixture.root,
      extraction: { fatos: [{ texto: "Tem um cachorro chamado Pingo" }] },
      decide: async () => ({ selecionados: "fato:0" }),
    });
    assert.equal(result.operations.length, 0);
    assert.match(result.patch, /# descartado: Tem um cachorro chamado Pingo \(não selecionado pelo modelo\)/);
  } finally { await fixture.clean(); }
});

test("destino inválido do modelo não vira diário por padrão", async () => {
  const fixture = await vaultFixture();
  try {
    const result = await reconcile({
      vaultPath: fixture.root,
      extraction: { fatos: [{ texto: "Tem um cachorro chamado Pingo" }] },
      decide: async (candidates) => [{ id: candidates[0].id, destino: "tarefa" }],
    });
    assert.equal(result.operations.length, 0);
    assert.match(result.patch, /# descartado: Tem um cachorro chamado Pingo \(não selecionado pelo modelo\)/);
  } finally { await fixture.clean(); }
});

test("tarefa repetida na extração é descartada como duplicata", async () => {
  const fixture = await vaultFixture();
  try {
    const result = await reconcile({
      vaultPath: fixture.root,
      extraction: { tarefas: ["Preparar apresentação", "Preparar apresentação"].map((texto) => ({ texto, estado: "nova" })) },
      decide: async () => [],
    });
    assert.equal(result.operations.filter((op) => op.op === "criar_tarefa").length, 1);
    assert.match(result.patch, /# descartado: Preparar apresentação \(duplicata\)/);
  } finally { await fixture.clean(); }
});

test("recusa vault cujo caminho está em privado ou ia", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "chat-sync-vault-"));
  try {
    for (const blocked of [path.join(root, "privado"), path.join(root, "ia")]) {
      await assert.rejects(reconcile({ vaultPath: blocked, extraction: {}, decide: async (x) => x }), /caminho proibido/i);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("conclusão de subitem ou corpo não conclui a nota inteira", async () => {
  const fixture = await vaultFixture();
  try {
    await writeFile(path.join(fixture.root, "tarefas", "pessoal", "Mudança.md"), "---\nstatus: aberta\n---\n# Mudança\n- [ ] Comprar caixas\nSeparar livros\n");
    for (const texto of ["Comprar caixas", "Separar livros"]) {
      const result = await reconcile({
        vaultPath: fixture.root,
        extraction: { tarefas: [{ texto, estado: "feita", fonte: "u1" }] },
        turns: [{ id: "u1", role: "user", text: `terminei ${texto.toLocaleLowerCase("pt-BR")}` }],
        decide: async () => [],
      });
      assert.equal(result.operations.some((op) => op.op === "concluir_tarefa"), false);
      assert.ok(result.comments.includes(`Possível conclusão de subitem (não aplicada): ${texto} em tarefas/pessoal/Mudança.md`));
    }
  } finally { await fixture.clean(); }
});

test("conclui pelo primeiro H1 ou pelo nome normalizado do arquivo", async () => {
  const fixture = await vaultFixture();
  try {
    for (const title of ["Mudança", "Organizar mudança"]) {
      await writeFile(path.join(fixture.root, "tarefas", "pessoal", "Mudança.md"), `---\nstatus: aberta\n---\n# ${title}\n- [ ] Comprar caixas\nMudanca\n`);
      for (const texto of [title, "Mudanca"]) {
        const result = await reconcile({
          vaultPath: fixture.root,
          extraction: { tarefas: [{ texto, estado: "feita", fonte: "u1" }] },
          turns: [{ id: "u1", role: "user", text: `terminei ${texto}` }],
          decide: async () => [],
        });
        assert.equal(result.operations.find((op) => op.op === "concluir_tarefa")?.arquivo, "tarefas/pessoal/Mudança.md");
      }
    }
  } finally { await fixture.clean(); }
});

test("mantém link válido e conclui tarefa existente com fonte explícita do usuário", async () => {
  const fixture = await vaultFixture();
  try {
    const result = await reconcile({
      vaultPath: fixture.root,
      today: "2026-10-18",
      extraction: {
        decisoes: [{ texto: "Atualizar [[Jarvis]] amanhã", fonte: "u1" }],
        tarefas: [{ texto: "Comprar pão", estado: "feita", fonte: "u1" }],
      },
      turns: [{ id: "u1", role: "user", text: "Concluí Comprar pão." }],
      decide: async (candidates) => candidates,
    });
    const completion = result.operations.find((op) => op.op === "concluir_tarefa");
    assert.equal(completion.arquivo, path.join("tarefas", "pessoal", "01.md"));
    assert.match(result.patch, /# Comprar pão \(concluída\)/);
    assert.match(result.patch, /\[\[Jarvis\]\]/);
  } finally {
    await fixture.clean();
  }
});

test("descarta fatos, decisões e tarefas sem letra ou número antes do modelo e do apply", async () => {
  const f = await vaultFixture();
  try {
    let calls = 0;
    const extraction = {
      fatos: ["", "   ", "..."].map((texto) => ({ texto })),
      decisoes: [{ texto: "\n" }],
      tarefas: [{ texto: " ", estado: "nova" }],
    };
    const result = await reconcile({ vaultPath: f.root, extraction, decide: async () => { calls++; return []; } });
    assert.equal(calls, 0);
    assert.deepEqual(result.operations, []);
    assert.equal(result.comments.filter((line) => line.endsWith("(sem texto)")).length, 4);
    assert.match(result.patch, /# descartado:  \(sem texto\)/);
    assert.match(result.patch, /# descartado: \.\.\. \(sem texto\)/);
    assert.match(result.patch, /# descartado:  \(sem nome\)/);
    for (let i = 0; i < 2; i++) {
      const applied = await applyOperations(result.operations, { vaultPath: f.root, apply: true });
      assert.deepEqual(applied.results, []);
    }
    await reconcile({
      vaultPath: f.root,
      extraction: { ...extraction, fatos: [...extraction.fatos, { texto: "Prefere café" }] },
      decide: async (candidates) => {
        assert.deepEqual(candidates.map((item) => item.texto), ["Prefere café"]);
        return [];
      },
    });
  } finally { await f.clean(); }
});

test("título ignora H1 dentro de frontmatter e conclusão prefere título ao corpo", async () => {
  const f = await vaultFixture();
  try {
    await writeFile(path.join(f.root, "tarefas/pessoal/A.md"), '---\nstatus: aberta\ntitle: "# falso"\ncomentario: |\n# falso\n---\n# Real\nEstudar X\n');
    await writeFile(path.join(f.root, "tarefas/pessoal/B.md"), "---\nstatus: aberta\n---\n# Estudar X\n");
    const run = (texto) => reconcile({
      vaultPath: f.root,
      extraction: { tarefas: [{ texto, estado: "feita", fonte: "u1" }] },
      turns: [{ id: "u1", role: "user", text: `Terminei ${texto}` }],
      decide: async () => [],
    });
    assert.deepEqual((await run("falso")).operations, []);
    assert.equal((await run("Real")).operations[0]?.arquivo, "tarefas/pessoal/A.md");
    assert.equal((await run("Estudar X")).operations[0]?.arquivo, "tarefas/pessoal/B.md");
  } finally { await f.clean(); }
});

test("feitas e checklists entram nas duplicatas com motivo estável", async () => {
  const f = await vaultFixture();
  try {
    await mkdir(path.join(f.root, "tarefas/facul/feitas"), { recursive: true });
    await writeFile(path.join(f.root, "tarefas/facul/feitas/Estudar algebra.md"), "# Estudar algebra\n");
    await writeFile(path.join(f.root, "tarefas/pessoal/Lista.md"), "# Lista\n- [ ] Comprar [[pão]]\n");
    await rm(path.join(f.root, "tarefas/pessoal/01.md"));
    for (let i = 0; i < 2; i++) {
      const result = await reconcile({
        vaultPath: f.root,
        extraction: { tarefas: ["ESTUDAR álgebra", "  Comprar   pão "].map((texto) => ({ texto, estado: "nova" })) },
        decide: async () => [],
      });
      assert.deepEqual(result.operations, []);
      assert.match(result.patch, /# descartado: ESTUDAR álgebra \(duplicata\)/);
      assert.match(result.patch, /# descartado: Comprar pão \(duplicata\)/);
    }
    const done = await reconcile({
      vaultPath: f.root,
      extraction: { tarefas: [{ texto: "ESTUDAR álgebra", estado: "feita", fonte: "u1" }] },
      turns: [{ id: "u1", role: "user", text: "Terminei ESTUDAR álgebra" }],
      decide: async () => [],
    });
    assert.deepEqual(done.operations, []);
    assert.match(done.patch, /\(duplicata\)/);
  } finally { await f.clean(); }
});

test("tarefa longa usa caminho curto seguro e preserva o texto inteiro no corpo", async () => {
  const f = await vaultFixture();
  try {
    const texto = 'Estudar: "Cálculo"? / \\ * < > | ` hoje\n' + "Revisar exercícios e preparar a prova. ".repeat(6);
    const result = await reconcile({ vaultPath: f.root, extraction: { tarefas: [{ texto, pasta: "facul", estado: "nova" }] }, decide: async () => [] });
    const op = result.operations[0];
    assert.equal(op.pasta, "facul");
    assert.ok(op.arquivo.startsWith("tarefas/facul/"));
    const title = path.basename(op.arquivo, ".md");
    assert.ok(title.length <= 80);
    assert.doesNotMatch(title, /[\\/:*?"<>|`\r\n]/);
    const clean = texto.replace(/`/g, "").replace(/[\\/:*?"<>|]/g, " ").replace(/\s+/g, " ").trim();
    assert.ok(clean.startsWith(title + " "), "o corte preserva a última palavra inteira");
    assert.equal(op.corpo, texto);
    assert.ok(result.patch.includes(`@@ ${op.arquivo} @@`));
    const first = await applyOperations(result.operations, { vaultPath: f.root, apply: true });
    assert.equal(first.results[0].changed, true);
    const content = await readFile(path.join(f.root, op.arquivo), "utf8");
    assert.ok(content.includes(`# ${title}\n`));
    assert.ok(content.includes(texto));
    const second = await applyOperations(result.operations, { vaultPath: f.root, apply: true });
    assert.equal(second.results[0].changed, false);
  } finally { await f.clean(); }
});
