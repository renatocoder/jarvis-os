// npm run baseline [raiz] [json] — grava a linha de base do rebranding (lib/rebranding-baseline.json).
// Sem o JSON, grava a base inicial. Com ele, só grava se nenhuma contagem subiu; senão sai com 1.
// Não existe jeito de aumentar a base por aqui: para isso, edite o JSON à mão em commit separado.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { comparar, contarArvore, formatarViolacoes, METRICAS, type Base } from "../lib/rebranding.ts";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const raiz = path.resolve(args[0] ?? repo);
const json = path.resolve(args[1] ?? path.join(repo, "lib", "rebranding-baseline.json"));

const atual = contarArvore(raiz);
if (existsSync(json)) {
  const subiu = comparar(JSON.parse(readFileSync(json, "utf8")) as Base, atual);
  if (subiu.length) {
    console.error(`A base não pode aumentar; nada foi gravado. Subiu:\n${formatarViolacoes(subiu)}`);
    process.exit(1);
  }
}
writeFileSync(json, JSON.stringify(atual, null, 2) + "\n");

const totais = Object.fromEntries(METRICAS.map((m) => [m, Object.values(atual).reduce((s, c) => s + c[m], 0)]));
console.log(`Base gravada: ${Object.keys(atual).length} arquivos. Totais:`, totais);
