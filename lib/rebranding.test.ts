import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { comparar, contarArvore, contarTexto, formatarViolacoes, verificarCatraca, type Base, type Contagem } from "./rebranding.ts";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = path.join(REPO, "scripts", "rebranding-baseline.ts");
const c = (texto: string) => contarTexto("components/Test.tsx", texto);

function temp(fn: (dir: string) => void) {
  const dir = mkdtempSync(path.join(tmpdir(), "rebranding-"));
  try { fn(dir); } finally { rmSync(dir, { recursive: true, force: true }); }
}
function escrever(dir: string, rel: string, conteudo: string) {
  const abs = path.join(dir, rel);
  mkdirSync(path.dirname(abs), { recursive: true });
  writeFileSync(abs, conteudo);
}

test("hex", () => {
  assert.equal(c('const a = "#fff"').hex, 1);
  assert.equal(c("x: #1a2b3c4d, y: #abcd").hex, 2);
  assert.equal(c("#gggggg").hex, 0);
  assert.equal(c("#12345").hex, 0);
});

test("bgInkBotao", () => {
  assert.equal(c('<button className="bg-ink">').bgInkBotao, 1);
  assert.equal(c("<button className='bg-ink px-2'>").bgInkBotao, 1);
  assert.equal(c("<button className={`bg-ink ${x}`}>").bgInkBotao, 1);
  assert.equal(c('<button onClick={() => f()} className={cn("p-2", "bg-ink")}>ok</button>').bgInkBotao, 1);
  assert.equal(c('<div className="bg-ink">').bgInkBotao, 0);
  assert.equal(c('<button className="bg-ink-soft bg-ink/10">').bgInkBotao, 0);
  assert.equal(c('<button className="p-2">Texto bg-ink</button>').bgInkBotao, 0);
});

test("fontMono", () => {
  assert.equal(c('<b className="font-mono">').fontMono, 1);
  assert.equal(c("<b className='font-mono'>").fontMono, 1);
  assert.equal(c("<b className={`font-mono ${x}`}>").fontMono, 1);
  assert.equal(c('<b className="font-monos font-mono-x">').fontMono, 0);
});

test("textoPequeno", () => {
  assert.equal(c('"text-[10px]"').textoPequeno, 1);
  assert.equal(c('"text-[9.5px] text-[0.6rem]"').textoPequeno, 2);
  assert.equal(c('"text-[11px]"').textoPequeno, 0);
  assert.equal(c('"text-[0.75rem]"').textoPequeno, 0);
  assert.equal(c('"text-xs"').textoPequeno, 0);
});

test("roundedBorder em todas as formas de string", () => {
  assert.equal(c('<div className="rounded-lg border"/>').roundedBorder, 1);
  assert.equal(c("<div className='rounded-lg border'/>").roundedBorder, 1);
  assert.equal(c("<div className={`border rounded-xl ${x}`}/>").roundedBorder, 1);
  assert.equal(c('const k = cn("p-2", "rounded-md border border-line");').roundedBorder, 1);
  assert.equal(c("const k = cn('border p-2 rounded');").roundedBorder, 1);
  assert.equal(c("const k = `\n  flex\n  rounded-2xl\n  border\n  ${x}\n`;").roundedBorder, 1);
  assert.equal(c('"rounded-lg border-t"').roundedBorder, 0);
  assert.equal(c('"rounded-lg border-0"').roundedBorder, 0);
  assert.equal(c('"border p-2"').roundedBorder, 0);
  assert.equal(c('"rounded-lg p-2"').roundedBorder, 0);
});

test("btnPrimary conta só a repetição", () => {
  assert.equal(c('<a className="btn-primary"/>').btnPrimary, 0);
  assert.equal(c('<a className="btn-primary"/><b className="btn-primary"/>').btnPrimary, 1);
  assert.equal(c('"btn-primary" "btn-primary" \'btn-primary\'').btnPrimary, 2);
  assert.equal(c('"btn-primary-soft" "btn-primary-soft"').btnPrimary, 0);
});

test("contarArvore ignora globals.css e só devolve arquivos com violação", () => {
  temp((dir) => {
    escrever(dir, "app/globals.css", "a { color: #fff; } .x { font-family: font-mono }");
    escrever(dir, "app/x.css", "a { color: #fff; }");
    escrever(dir, "app/limpo/page.tsx", 'export default () => <div className="p-2"/>;');
    escrever(dir, "components/B.tsx", '<b className="font-mono"/>');
    escrever(dir, "components/leia.md", "#fff");
    const arvore = contarArvore(dir);
    assert.deepEqual(Object.keys(arvore), ["app/x.css", "components/B.tsx"]);
    assert.equal(arvore["app/x.css"].hex, 1);
    assert.equal(arvore["components/B.tsx"].fontMono, 1);
  });
});

const zero: Contagem = { hex: 0, bgInkBotao: 0, fontMono: 0, textoPequeno: 0, roundedBorder: 0, btnPrimary: 0 };

test("comparar", () => {
  const base: Base = { "a.tsx": { ...zero, hex: 2 } };
  assert.deepEqual(comparar(base, { "a.tsx": { ...zero, hex: 2 } }), []);
  assert.deepEqual(comparar(base, { "a.tsx": { ...zero, hex: 1 } }), []);
  assert.deepEqual(comparar(base, {}), []);
  assert.deepEqual(comparar(base, { "a.tsx": { ...zero, hex: 3 } }), [{ arquivo: "a.tsx", metrica: "hex", atual: 3, base: 2 }]);
  const novo = comparar(base, { "b.tsx": { ...zero, fontMono: 1 } });
  assert.deepEqual(novo, [{ arquivo: "b.tsx", metrica: "fontMono", atual: 1, base: 0 }]);
  assert.match(formatarViolacoes(novo), /b\.tsx: fontMono 1 > 0/);
});

function rodar(raiz: string, json: string, ...extra: string[]) {
  return spawnSync(process.execPath, [SCRIPT, raiz, json, ...extra], { encoding: "utf8" });
}

test("script de baseline", () => {
  temp((dir) => {
    const json = path.join(dir, "base.json");
    escrever(dir, "components/A.tsx", '<b className="font-mono"/><i className="font-mono"/>');
    // (a) sem JSON, grava a base
    assert.equal(rodar(dir, json).status, 0);
    assert.equal((JSON.parse(readFileSync(json, "utf8")) as Base)["components/A.tsx"].fontMono, 2);
    // (b) contagem menor: regrava e a base desce
    escrever(dir, "components/A.tsx", '<b className="font-mono"/>');
    assert.equal(rodar(dir, json).status, 0);
    assert.equal((JSON.parse(readFileSync(json, "utf8")) as Base)["components/A.tsx"].fontMono, 1);
    // (c) contagem maior: falha e não grava
    const antes = readFileSync(json);
    escrever(dir, "components/A.tsx", '<b className="font-mono"/><i className="font-mono"/>');
    const r = rodar(dir, json);
    assert.notEqual(r.status, 0);
    assert.match(r.stderr, /components\/A\.tsx: fontMono 2 > 1/);
    assert.deepEqual(readFileSync(json), antes);
    // (d) --forcar não muda nada
    const f = rodar(dir, json, "--forcar");
    assert.notEqual(f.status, 0);
    assert.deepEqual(readFileSync(json), antes);
    // arquivo novo com violação também falha
    escrever(dir, "components/A.tsx", '<b className="font-mono"/>');
    escrever(dir, "app/nova/page.tsx", '<b className="font-mono"/>');
    assert.notEqual(rodar(dir, json).status, 0);
    assert.deepEqual(readFileSync(json), antes);
  });
});

test("catraca com JSON ausente falha e não cria arquivo", () => {
  temp((dir) => {
    const json = path.join(dir, "vazio", "base.json");
    assert.throws(() => verificarCatraca(dir, json), /rode npm run baseline/);
    assert.equal(existsSync(json), false);
    assert.deepEqual(readdirSync(dir), []);
  });
});

test("catraca real: nenhum arquivo passa da base", () => {
  const violacoes = verificarCatraca(REPO, path.join(REPO, "lib", "rebranding-baseline.json"));
  assert.deepEqual(violacoes, [], `Passou da linha de base (rebranding):\n${formatarViolacoes(violacoes)}`);
});
