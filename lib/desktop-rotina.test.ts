import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const root = mkdtempSync(path.join(tmpdir(), "desktop-rotina-"));
process.env.JARVIS_VAULT = root;
const { today } = await import("./life.ts");
const { rotinaDesktop, marcarRotinaDesktop, ErroRotina } = await import("./desktop-rotina.ts");
const { GET, POST } = await import("../app/api/rotina/route.ts");
const date = today();
const arquivo = (f: string) => path.join(root, f);
const escrever = (f: string, texto: string) => writeFileSync(arquivo(f), texto);
const ler = (f: string) => readFileSync(arquivo(f), "utf8");
const tarefa = "tarefas/pessoal/Entrega.md";
const bloco = () => ({ ...rotinaDesktop().rotina![0], tipo: "rotina", date, done: true });

beforeEach(() => {
  rmSync(root, { recursive: true, force: true });
  for (const p of ["rotina", "saude", "tarefas/pessoal", "tarefas/feitas", "modelos"])
    mkdirSync(arquivo(p), { recursive: true });
  escrever("modelos/Saúde.md", "---\ntipo: saude\ndata:\n---\n# {{title}}\n");
  escrever(`rotina/${date}.md`, "# Dia\n- [ ] 7:00–08:00 Leitura #importante\n- [x] 12:00 Almoço #refeicao\n");
  escrever(tarefa, `---\ntipo: tarefa\nprazo: ${date}\nstatus: aberta\nhora: 09:00\n---\nConteúdo preservado\n`);
  escrever("tarefas/pessoal/Futura.md", "---\nprazo: 2099-01-01\n---\n");
});
after(() => rmSync(root, { recursive: true, force: true }));

test("snapshot usa rotina, hábitos derivados e somente tarefas com prazo hoje", () => {
  const d = rotinaDesktop();
  assert.equal(d.date, date);
  assert.match(d.now, /^\d{2}:\d{2}$/);
  assert.equal(d.rotina![0].start, "07:00");
  assert.equal(d.rotina![0].tag, "importante");
  assert.equal(d.habitos.find((h) => h.key === "dieta")!.auto, true);
  assert.deepEqual(d.tarefas.map((t) => t.file), [tarefa]);
  assert.equal(JSON.stringify(d).includes(root), false);
});

test("ausência de rotina e tarefa vira vazio real, sem itens de demonstração", () => {
  rmSync(arquivo(`rotina/${date}.md`));
  rmSync(arquivo("tarefas"), { recursive: true });
  const d = rotinaDesktop();
  assert.equal(d.rotina, null);
  assert.deepEqual(d.tarefas, []);
  assert.equal(d.habitos.every((h) => !h.done), true);
});

test("check de bloco repete com segurança, preserva texto e atualiza hábito automático", () => {
  const pedido = bloco();
  marcarRotinaDesktop(pedido);
  const depois = ler(`rotina/${date}.md`);
  marcarRotinaDesktop(pedido);
  assert.equal(ler(`rotina/${date}.md`), depois);
  assert.match(depois, /- \[x\] 7:00–08:00 Leitura #importante/);
  assert.equal(rotinaDesktop().habitos.find((h) => h.key === "leitura")!.auto, true);
  marcarRotinaDesktop({ ...pedido, done: false });
  assert.equal(rotinaDesktop().habitos.find((h) => h.key === "leitura")!.done, false);
});

test("bloco alterado ou linha deslocada exige atualizar e não marca outro item", () => {
  const pedido = bloco();
  escrever(`rotina/${date}.md`, "# Dia\n- [ ] 07:00–08:00 Outro compromisso #importante\n");
  assert.throws(() => marcarRotinaDesktop(pedido), (e) => e instanceof ErroRotina && e.status === 409);
  assert.match(ler(`rotina/${date}.md`), /- \[ \] 07:00/);
});

test("hábitos manuais persistem; automático não pode ser desmarcado artificialmente", () => {
  const pedido = { tipo: "habito", key: "agua", date, done: true };
  marcarRotinaDesktop(pedido);
  marcarRotinaDesktop(pedido);
  assert.equal(rotinaDesktop().habitos.find((h) => h.key === "agua")!.manual, true);
  marcarRotinaDesktop({ ...pedido, done: false });
  assert.equal(rotinaDesktop().habitos.find((h) => h.key === "agua")!.done, false);
  assert.throws(() => marcarRotinaDesktop({ ...pedido, key: "dieta", done: false }), /confirmado/);
});

test("tarefa feita segue a organização do vault e permite reabrir pelo caminho atualizado", () => {
  marcarRotinaDesktop({ tipo: "tarefa", file: tarefa, date, done: true });
  let t = rotinaDesktop().tarefas[0];
  assert.equal(t.done, true);
  assert.equal(t.file, "tarefas/feitas/Entrega.md");
  assert.match(ler(t.file), /Conteúdo preservado/);
  marcarRotinaDesktop({ tipo: "tarefa", file: t.file, date, done: true });
  marcarRotinaDesktop({ tipo: "tarefa", file: t.file, date, done: false });
  t = rotinaDesktop().tarefas[0];
  assert.equal(t.done, false);
  assert.equal(t.file, tarefa);
});

test("recusa dia antigo, caminho externo, tarefa futura, tipo e estado inválidos", () => {
  const antes = ler(tarefa);
  for (const j of [
    { ...bloco(), date: "2000-01-01" }, { ...bloco(), done: "true" },
    { tipo: "tarefa", file: "tarefas/../../privado/nota.md", date, done: true },
    { tipo: "tarefa", file: "tarefas/pessoal/Futura.md", date, done: true },
    { tipo: "habito", key: "desconhecido", date, done: true },
    { tipo: "qualquer", date, done: true },
  ]) assert.throws(() => marcarRotinaDesktop(j), ErroRotina);
  assert.equal(ler(tarefa), antes);
});

test("API diária sem cache, corpo limitado e erros sem caminhos do vault", async () => {
  const get = await GET();
  assert.equal(get.status, 200);
  assert.equal(get.headers.get("cache-control"), "no-store");
  assert.equal((await get.json()).date, date);
  const post = (j: unknown) => POST(new Request("http://localhost/api/rotina", { method: "POST", body: JSON.stringify(j) }));
  assert.equal((await post({ tipo: "habito", key: "agua", date, done: true })).status, 200);
  assert.equal(rotinaDesktop().habitos.find((h) => h.key === "agua")!.done, true);
  assert.equal((await post({ ...bloco(), date: "2000-01-01" })).status, 409);
  assert.equal((await post(null)).status, 400);
  assert.equal((await post({ lixo: "x".repeat(4097) })).status, 413);
  // Fonte ilegível: o erro público não inclui caminho nem conteúdo da nota.
  rmSync(arquivo(`rotina/${date}.md`));
  mkdirSync(arquivo(`rotina/${date}.md`));
  const erro = await GET();
  assert.equal(erro.status, 503);
  assert.equal((await erro.text()).includes(root), false);
});

test("temRotina distingue nota ausente; gerar cria somente hoje e preserva a nota existente", async () => {
  assert.equal(rotinaDesktop().temRotina, true);
  rmSync(arquivo(`rotina/${date}.md`));
  assert.equal(rotinaDesktop().temRotina, false);
  const post = (date: string) => POST(new Request("http://localhost/api/rotina", {
    method: "POST", body: JSON.stringify({ acao: "gerar", date }),
  }));
  assert.equal((await post("2000-01-01")).status, 409);
  assert.equal(rotinaDesktop().temRotina, false);
  assert.equal((await post(date)).status, 200);
  assert.equal(rotinaDesktop().temRotina, true);
  assert.ok(rotinaDesktop().rotina!.length > 0);
  const antes = ler(`rotina/${date}.md`);
  assert.equal((await post(date)).status, 200);
  assert.equal(ler(`rotina/${date}.md`), antes);
});
