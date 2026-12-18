// npm test — vault temporário, nunca o real.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs, { mkdtempSync, mkdirSync, readFileSync, writeFileSync, symlinkSync, existsSync, readdirSync, lstatSync, statSync, chmodSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

const root = mkdtempSync(path.join(tmpdir(), "vault-"));
process.env.JARVIS_VAULT = root;
for (const d of ["tarefas", "modelos", "ia"]) mkdirSync(path.join(root, d));
const task = `---\ntipo: tarefa\nstatus: aberta\nprazo: 2026-11-04\nmateria: "[[Redes de Computadores]]"\n---\n# Redes — MP02\n\n- revisar\n`;
writeFileSync(path.join(root, "tarefas", "Redes — MP02.md"), task);
writeFileSync(path.join(root, "modelos", "Tarefa.md"), "---\ntipo: tarefa\nstatus: aberta\nprazo:\nmateria:\n---\n# {{title}}\n\n- \n");
writeFileSync(path.join(root, "ia", "segredo.md"), "---\na: b\n---\n");
const v = await import("./vault.ts");
const life = await import("./life.ts");

const atomicCases: { name: string; initial: string | null; expected: string; run: (file: string) => unknown }[] = [
  { name: "setField", initial: "---\na: 1\n---\ncorpo\n", expected: "---\na: 2\n---\ncorpo\n", run: (f) => v.setField(f, "a", "2") },
  { name: "setFields", initial: "---\na: 1\nb: 2\n---\ncorpo\n", expected: "---\na: 3\nc: 4\n---\ncorpo\n", run: (f) => v.setFields(f, { a: "3", b: null, c: "4" }) },
  { name: "setSection", initial: "# Nota\n\n## Alvo\nvelho\n", expected: "# Nota\n\n## Alvo\nnovo\n", run: (f) => v.setSection(f, "Alvo", ["novo"]) },
  { name: "setSection apaga seção", initial: "# Nota\n\n## Alvo\nvelho\n", expected: "# Nota\n", run: (f) => v.setSection(f, "Alvo", []) },
  { name: "setSectionLine apaga linha", initial: "## Alvo\n- chave: valor\n- fica\n", expected: "## Alvo\n- fica\n", run: (f) => v.setSectionLine(f, "Alvo", "chave", "") },
  { name: "appendToSection", initial: "## Alvo\r\nvelho\r\n\r\n## Outra\r\nfica\r\n", expected: "## Alvo\r\nvelho\r\nnovo\r\n\r\n## Outra\r\nfica\r\n", run: (f) => v.appendToSection(f, "Alvo", "novo") },
  { name: "appendToSection cria seção", initial: "# Nota\n", expected: "# Nota\n\n## Alvo\nnovo\n", run: (f) => v.appendToSection(f, "Alvo", "novo") },
  { name: "prependToSection", initial: "## Alvo\nvelho\n", expected: "## Alvo\nnovo\nvelho\n", run: (f) => v.prependToSection(f, "Alvo", "novo") },
  { name: "toggleCheck", initial: "- [ ] item\n", expected: "- [x] item\n", run: (f) => v.toggleCheck(f, 0, "item") },
  { name: "setBlockTime", initial: "- [ ] 07:00 Treino\n", expected: "- [ ] 08:00–09:00 Treino\n", run: (f) => v.setBlockTime(f, 0, "08:00", "09:00", { start: "07:00", text: "Treino" }) },
  { name: "replaceLine", initial: "velho\nfica\n", expected: "novo\nfica\n", run: (f) => v.replaceLine(f, 0, "velho", "novo") },
  { name: "replaceLine apaga linha", initial: "sai\nfica\n", expected: "fica\n", run: (f) => v.replaceLine(f, 0, "sai", null) },
  { name: "removeChecked", initial: "- [x] sai\n- [X] sai também\n- [ ] fica\n", expected: "- [ ] fica\n", run: (f) => assert.equal(v.removeChecked(f), 2) },
  { name: "ensureNote", initial: null, expected: "inicial\n", run: (f) => assert.equal(v.ensureNote(f, "inicial\n"), f) },
  { name: "create", initial: null, expected: "---\r\na: 2\r\nb: 3\r\n---\r\n# Nota\r\n", run: (f) => assert.equal(v.create(path.dirname(f), "Nota", "modelos/Atômico.md", { a: "2", vazio: "", b: "3" }), f) },
];

for (const c of atomicCases) {
  test(`${c.name}: publica o conteúdo completo por rename na mesma pasta`, (t) => {
    const dir = mkdtempSync(path.join(root, "atomic-"));
    const file = path.relative(root, path.join(dir, "Nota.md"));
    const abs = path.join(root, file);
    if (c.initial !== null) writeFileSync(abs, c.initial);
    writeFileSync(path.join(root, "modelos/Atômico.md"), "---\r\na: 1\r\n---\r\n# {{title}}\r\n");
    const rename = fs.renameSync;
    let calls = 0;
    const mocked = t.mock.method(fs, "renameSync", (from: fs.PathLike, to: fs.PathLike) => {
      calls++;
      assert.equal(to, abs);
      assert.notEqual(from, abs);
      assert.equal(path.dirname(String(from)), dir);
      assert.equal(v.read(file), c.initial);
      assert.equal(readFileSync(from, "utf8"), c.expected);
      assert.deepEqual(v.notes(path.relative(root, dir)).map((n) => n.file), c.initial === null ? [] : [file]);
      rename(from, to);
    });
    syncBuiltinESMExports();
    try {
      c.run(file);
      assert.equal(calls, 1);
      assert.equal(v.read(file), c.expected);
      assert.deepEqual(readdirSync(dir), ["Nota.md"]);
    } finally {
      mocked.mock.restore();
      syncBuiltinESMExports();
    }
  });

  test(`${c.name}: falha no rename preserva o original e limpa o temporário`, (t) => {
    const dir = mkdtempSync(path.join(root, "falha-"));
    const file = path.relative(root, path.join(dir, "Nota.md"));
    if (c.initial !== null) writeFileSync(path.join(root, file), c.initial);
    writeFileSync(path.join(root, "modelos/Atômico.md"), "---\r\na: 1\r\n---\r\n# {{title}}\r\n");
    const failure = new Error("rename indisponível");
    const mocked = t.mock.method(fs, "renameSync", () => { throw failure; });
    syncBuiltinESMExports();
    try {
      assert.throws(() => c.run(file), (error) => error === failure);
      assert.equal(v.read(file), c.initial);
      assert.deepEqual(readdirSync(dir), c.initial === null ? [] : ["Nota.md"]);
    } finally {
      mocked.mock.restore();
      syncBuiltinESMExports();
    }
  });
}

test("falha durante a escrita mantém o original e remove o temporário parcial", (t) => {
  const dir = mkdtempSync(path.join(root, "escrita-falha-"));
  const file = path.relative(root, path.join(dir, "Nota.md"));
  const abs = path.join(root, file);
  const original = "---\na: 1\n---\ncorpo\n";
  writeFileSync(abs, original);
  const write = fs.writeFileSync;
  const failure = new Error("escrita interrompida");
  const mocked = t.mock.method(fs, "writeFileSync", (temp: fs.PathOrFileDescriptor) => {
    assert.notEqual(temp, abs);
    assert.equal(path.dirname(String(temp)), dir);
    write(temp, "conteúdo parcial");
    throw failure;
  });
  syncBuiltinESMExports();
  try {
    assert.throws(() => v.setField(file, "a", "2"), (error) => error === failure);
    assert.equal(v.read(file), original);
    assert.deepEqual(readdirSync(dir), ["Nota.md"]);
  } finally {
    mocked.mock.restore();
    syncBuiltinESMExports();
  }
});

test("gravação atômica preserva symlink interno e permissões do destino", () => {
  const dir = mkdtempSync(path.join(root, "symlink-"));
  const target = path.join(dir, "Destino.md");
  const alias = path.join(dir, "Alias.md");
  writeFileSync(target, "---\na: 1\n---\ncorpo\n");
  chmodSync(target, 0o640);
  symlinkSync(target, alias);
  v.setField(path.relative(root, alias), "a", "2");
  assert.equal(lstatSync(alias).isSymbolicLink(), true);
  assert.equal(readFileSync(target, "utf8"), "---\na: 2\n---\ncorpo\n");
  assert.equal(statSync(target).mode & 0o777, 0o640);
  assert.deepEqual(readdirSync(dir), ["Alias.md", "Destino.md"]);
});

test("create inválido não publica nota parcial; ensureNote existente e removeChecked vazio não gravam", () => {
  const dir = mkdtempSync(path.join(root, "sem-gravar-"));
  const folder = path.relative(root, dir);
  const file = path.join(folder, "Nota.md");
  assert.throws(() => v.create(folder, "Nota", "modelos/Tarefa.md", { prazo: "amanhã", status: "a\nb" }), /uma linha/);
  assert.deepEqual(readdirSync(dir), []);
  writeFileSync(path.join(root, file), "- [ ] fica\n");
  const before = statSync(path.join(root, file));
  assert.equal(v.ensureNote(file, "outro texto"), file);
  assert.equal(v.removeChecked(file), 0);
  assert.equal(v.read(file), "- [ ] fica\n");
  assert.equal(statSync(path.join(root, file)).ino, before.ino);
});

test("symlinks não saem do vault nem entram em ia/ e privado/", () => {
  const fs = { symlinkSync, existsSync };
  const ext = mkdtempSync(path.join(tmpdir(), "fora-"));
  const evil = root + "-evil";
  mkdirSync(evil, { recursive: true });
  for (const d of ["privado", "estudos", "outra"]) mkdirSync(path.join(root, d), { recursive: true });
  const fm = "---\na: b\n---\n";
  writeFileSync(path.join(root, "ia", "s.md"), fm);
  writeFileSync(path.join(root, "privado", "s.md"), fm);
  writeFileSync(path.join(ext, "fora.md"), fm);
  writeFileSync(path.join(evil, "x.md"), fm);
  writeFileSync(path.join(root, "outra", "ok.md"), fm);
  const ln = (to: string, from: string) => fs.symlinkSync(to, path.join(root, from));
  ln(path.join(ext, "fora.md"), "estudos/fora.md");
  ln(path.join(root, "ia", "s.md"), "estudos/ia.md");
  ln(path.join(root, "privado"), "estudos/t");
  ln(ext, "estudos/ext");
  ln(path.join(ext, "nao-existe.md"), "estudos/quebrado.md");
  ln(path.join(root, "estudos"), "estudos/loop");
  ln(path.join(root, "outra", "ok.md"), "estudos/ok.md");
  ln(path.join(evil, "x.md"), "estudos/evil.md");
  assert.throws(() => v.read("estudos/fora.md"), /fora do vault/);
  assert.throws(() => v.read("estudos/ia.md"), /pasta bloqueada/);
  assert.throws(() => v.read("estudos/t/s.md"), /pasta bloqueada/);
  assert.throws(() => v.read("estudos/quebrado.md"));
  assert.throws(() => v.read("estudos/evil.md"), /fora do vault/);
  assert.match(v.read("estudos/ok.md")!, /a: b/);
  const names = (l: { file: string }[]) => l.map((n) => n.file).sort();
  for (const list of [v.notes("estudos"), v.allNotes().filter((n) => n.file.startsWith("estudos"))]) {
    assert.deepEqual(names(list), ["estudos/ok.md"]);
  }
  assert.ok(v.allNotes().some((n) => n.file === "outra/ok.md"));
  assert.throws(() => v.setField("estudos/t/novo.md", "a", "b"));
  assert.throws(() => v.ensureNote("estudos/t/novo.md", "x"));
  assert.throws(() => v.create("estudos/t", "novo", "modelos/Tarefa.md"));
  assert.equal(fs.existsSync(path.join(root, "privado", "novo.md")), false);
});

test("setField em nota CRLF grava e mantém CRLF", () => {
  const text = "---\r\nprazo: 2026-10-24\r\nstatus: aberta\r\n---\r\ncorpo";
  assert.deepEqual(v.parse(text), { data: { prazo: "2026-10-24", status: "aberta" }, body: "corpo" });
  const f = "tarefas/CRLF.md";
  writeFileSync(path.join(root, f), text);
  v.setField(f, "status", "feita");
  assert.equal(v.read(f), text.replace("status: aberta", "status: feita"));
  v.setField(f, "nota", "x");
  assert.equal(v.read(f), "---\r\nprazo: 2026-10-24\r\nstatus: feita\r\nnota: x\r\n---\r\ncorpo");
  assert.doesNotMatch(v.read(f)!, /(?<!\r)\n/);
});

test("setFields em nota CRLF grava e mantém CRLF", () => {
  const f = "tarefas/CRLF2.md";
  writeFileSync(path.join(root, f), "---\r\nprazo: 2026-10-24\r\nstatus: aberta\r\n---\r\ncorpo");
  v.setFields(f, { prazo: "2026-11-01", status: null, novo: "y" });
  assert.equal(v.read(f), "---\r\nprazo: 2026-11-01\r\nnovo: y\r\n---\r\ncorpo");
});

test("setField em CRLF preserva o corpo byte a byte", () => {
  const body = "\r\ncorpo\r\n\r\n---\r\nfim\r\n";
  const f = "tarefas/CRLF3.md";
  writeFileSync(path.join(root, f), `---\r\nstatus: aberta\r\n---${body}`);
  v.setField(f, "status", "feita");
  assert.equal(v.read(f), `---\r\nstatus: feita\r\n---${body}`);
});

test("setField recusa valor com quebra em nota CRLF sem alterá-la", () => {
  const text = "---\r\nstatus: aberta\r\n---\r\ncorpo";
  const f = "tarefas/CRLF4.md";
  writeFileSync(path.join(root, f), text);
  assert.throws(() => v.setField(f, "nota", "a\r\nstatus: feita"), /uma linha/);
  assert.equal(v.read(f), text);
});

test("setField recusa injeção de campos e preserva o arquivo", () => {
  const f = "tarefas/Injeção.md";
  writeFileSync(path.join(root, f), task);
  for (const value of ["a\nstatus: feita", "a\rstatus: feita", "a\r\n---\r\ncorpo"]) {
    assert.throws(() => v.setField(f, "nota", value), /uma linha/);
    assert.equal(v.read(f), task);
  }
});

test("lê frontmatter e altera só a linha pedida", () => {
  const n = v.notes("tarefas").find((n) => n.name === "Redes — MP02")!;
  assert.equal(n.data.prazo, "2026-11-04");
  assert.equal(v.link(n.data.materia), "Redes de Computadores");
  v.setField(n.file, "status", "feita");
  assert.equal(readFileSync(path.join(root, n.file), "utf8"), task.replace("status: aberta", "status: feita"));
});

test("cria pelo modelo e não sobrescreve", () => {
  const f = v.create("tarefas", "Comprar cabo", "modelos/Tarefa.md", { prazo: "2026-10-10" });
  const n = v.notes("tarefas").find((x) => x.file === f)!;
  assert.equal(n.data.prazo, "2026-10-10");
  assert.match(n.body, /# Comprar cabo/);
  assert.throws(() => v.create("tarefas", "Comprar cabo", "modelos/Tarefa.md"));
});

test("check da rotina muda só a linha do bloco", () => {
  mkdirSync(path.join(root, "rotina"));
  const day = "---\ntipo: rotina\n---\n# Hoje\n- [ ] 07:00–08:00 Treino #importante\n- [ ] 12:00–13:00 Almoço #refeicao\n";
  writeFileSync(path.join(root, "rotina", "2026-10-08.md"), day);
  v.toggleCheck("rotina/2026-10-08.md", 5);
  assert.equal(v.read("rotina/2026-10-08.md"), day.replace("- [ ] 12:00", "- [x] 12:00"));
  v.toggleCheck("rotina/2026-10-08.md", 5);
  assert.equal(v.read("rotina/2026-10-08.md"), day);
  assert.throws(() => v.toggleCheck("rotina/2026-10-08.md", 3), /não é um checklist/);
  assert.throws(() => v.toggleCheck("rotina/../ia/segredo.md", 0));
  const blocks = life.routine("2026-10-08")!;
  assert.deepEqual(blocks.map((b) => [b.line, b.start, b.end, b.text, b.tag, b.done]),
    [[4, "07:00", "08:00", "Treino", "importante", false], [5, "12:00", "13:00", "Almoço", "refeicao", false]]);
  assert.equal(life.routine("2026-10-09"), null);
});

test("setBlockTime: troca só a hora e reordena os blocos", () => {
  const f = "rotina/2026-10-10.md";
  writeFileSync(path.join(root, f), "---\ntipo: rotina\n---\n# Dia\n- [x] 07:00–08:00 Treino #importante\n- [ ] 12:00 Almoço #refeicao\n");
  v.setBlockTime(f, 4, "13:15", "14:00", { start: "07:00", text: "Treino" });
  assert.equal(v.read(f), "---\ntipo: rotina\n---\n# Dia\n- [ ] 12:00 Almoço #refeicao\n- [x] 13:15–14:00 Treino #importante\n");
  // Linha obsoleta (a nota mudou): acha o mesmo bloco pelo começo + texto; outro bloco nunca é movido.
  v.setBlockTime(f, 4, "11:00", "11:30", { start: "12:00", text: "Almoço" });
  assert.equal(v.read(f), "---\ntipo: rotina\n---\n# Dia\n- [ ] 11:00–11:30 Almoço #refeicao\n- [x] 13:15–14:00 Treino #importante\n");
  assert.throws(() => v.setBlockTime(f, 4, "10:00", "11:00", { start: "07:00", text: "Treino" }), /rotina mudou/);
  // Só reordena a lista contínua do bloco.
  writeFileSync(path.join(root, f), "# A\n- [ ] 20:00 Noite\n\n# B\n- [ ] 08:00 Manhã\n- [ ] 09:00 Aula\n");
  v.setBlockTime(f, 4, "10:00", "10:30", { start: "08:00", text: "Manhã" });
  assert.equal(v.read(f), "# A\n- [ ] 20:00 Noite\n\n# B\n- [ ] 09:00 Aula\n- [ ] 10:00–10:30 Manhã\n");
});

test("setFields e setSection: uma gravação, apaga o que sumiu", () => {
  const f = "tarefas/Seções.md";
  writeFileSync(path.join(root, f), "---\na: 1\nb: 2\n---\n# X\n\n## Relógio\n- 10:00: velho\n\n## Outra\n- fica\n");
  v.setFields(f, { a: "9", b: null, c: "3" });
  v.setSection(f, "Relógio", ["- 11:00: novo"]);
  assert.equal(v.read(f), "---\na: 9\nc: 3\n---\n# X\n\n## Relógio\n- 11:00: novo\n\n## Outra\n- fica\n");
  v.setSection(f, "Relógio", []);
  assert.equal(v.read(f), "---\na: 9\nc: 3\n---\n# X\n\n## Outra\n- fica\n");
});

test("não sai do vault nem entra em ia/ ou privado/", () => {
  assert.throws(() => v.notes("../"));
  assert.throws(() => v.notes("ia"));
  assert.throws(() => v.setField("ia/segredo.md", "a", "x"));
  assert.throws(() => v.notes("privado"));
});

test("setSectionLine: cria a seção, troca a linha da chave e não mexe no resto", () => {
  const f = "tarefas/Redes — MP02.md";
  v.setSectionLine(f, "Treino — Limbs A", "Agachamento", "100x6, 90x8");
  v.setSectionLine(f, "Treino — Limbs A", "Flexora", "50x10");
  v.setSectionLine(f, "Treino", "Agachamento", "102,5x6");
  const text = readFileSync(path.join(root, f), "utf8");
  assert.match(text, /- revisar\n\n## Treino — Limbs A\n- Agachamento: 102,5x6\n- Flexora: 50x10\n$/);
  v.setSectionLine(f, "Treino", "Flexora", "");
  assert.doesNotMatch(readFileSync(path.join(root, f), "utf8"), /Flexora/);
});

test("isDate: formato e data que existe", () => {
  assert.equal(life.isDate("2026-10-08"), true);
  assert.equal(life.isDate("2026-02-31"), false);
  assert.equal(life.isDate("2026-10-8"), false);
});

test("vault inexistente: notes() devolve [] sem lançar", () => {
  const r = spawnSync(process.execPath, ["-e", 'import("./lib/vault.ts").then(v=>console.log(JSON.stringify(v.notes("tarefas"))))'], { env: { ...process.env, JARVIS_VAULT: "/tmp/nao-existe-vault-x" }, encoding: "utf8" });
  assert.equal(r.stdout.trim(), "[]", r.stderr);
});

test("remove apaga só .md dentro do vault; ia/ e fora são recusados", async () => {
  const v = await import("./vault.ts");
  mkdirSync(path.join(root, "tarefas"), { recursive: true });
  writeFileSync(path.join(root, "tarefas/x.md"), "oi");
  assert.throws(() => v.remove("tarefas/x.txt"), /só notas/);
  assert.throws(() => v.remove("ia/x.md"), /bloqueada/);
  assert.throws(() => v.remove("../fora.md"), /fora do vault/);
  v.remove("tarefas/x.md");
  assert.equal(existsSync(path.join(root, "tarefas/x.md")), false);
});
