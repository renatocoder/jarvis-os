// Gate determinístico (zero token): tipos + lint + testes + segredos + pastas proibidas.
// Uso: npm run gate            -> confere o que está no stage (pre-commit)
//      --steps '<json>'        -> etapas de outro projeto: [[nome, cmd, ...args], ...] (vem de projetos.json)
//      npm run gate -- <base>  -> confere o diff <base>..worktree (antes de aprovar uma tarefa do flow)
// Saída curta: uma linha por etapa; em falha, só as últimas linhas da etapa.
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { aplicarQuarentena, arquivosFalhos, decidirRepeticao, type Quarentena } from "./gate-quarentena.ts";

const a = process.argv.slice(2);
const si = a.indexOf("--steps");
const steps: string[][] = si >= 0 ? JSON.parse(a.splice(si, 2)[1]) : [["tipos", "npm", "run", "typecheck", "--silent"], ["lint", "npm", "run", "lint", "--silent"], ["testes", "npm", "test", "--silent"], ["testes chat-sync", "node", "--test", "chat-sync/*.test.mjs"]];
const qi = a.indexOf("--quarentena"); // o flow lê ~/.cache/jarvis-flow/quarentena.json fora da jaula e passa o JSON aqui
// Execução direta (npm run gate, pre-commit): sem --quarentena lê e persiste o arquivo; com a flag (jaula) o flow cuida disso.
const ARQ_Q = join(homedir(), ".cache/jarvis-flow/quarentena.json");
const direto = qi < 0;
const quarentena: Quarentena = qi >= 0 ? JSON.parse(a.splice(qi, 2)[1]) : (() => { try { return JSON.parse(readFileSync(ARQ_Q, "utf8")); } catch { return {}; } })();
const novosInstaveis: string[] = [];
const base = a[0];
const run = (cmd: string, args: string[]) => spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 64 << 20 });
const falhas: string[] = [];

function etapa(nome: string, cmd: string, args: string[]) {
  const t = Date.now();
  const r = run(cmd, args);
  let ok = r.status === 0;
  if (!ok && /test/i.test(nome)) {
    const saida = r.stdout + r.stderr;
    const q = aplicarQuarentena(saida, quarentena);
    const falhos = arquivosFalhos(saida);
    if (q.ok) { ok = true; console.log(q.aviso); }
    else if (falhos.length) {
      // falhou e passa sem mudar o código: instável. Passa agora e o flow põe em quarentena (linha INSTAVEL).
      const segunda = run("node", ["--test", ...falhos]);
      const saida2 = segunda.stdout + segunda.stderr;
      const q2 = aplicarQuarentena(saida2, quarentena);
      const repeticao = decidirRepeticao(falhos, segunda.status === 0 ? [] : arquivosFalhos(saida2), quarentena);
      if (!segunda.error && (segunda.status === 0 || q2.ok) && repeticao.ok) {
        ok = true;
        if (q2.ok) console.log(q2.aviso);
        for (const f of repeticao.registrar) { console.log(`INSTAVEL ${f}`); novosInstaveis.push(f); }
      }
    }
  }
  console.log(`${ok ? "ok  " : "FALHA"} ${nome} (${((Date.now() - t) / 1000).toFixed(1)}s)`);
  if (!ok) {
    falhas.push(nome);
    console.log((r.stdout + r.stderr).trim().split("\n").slice(-15).join("\n"));
  }
}

for (const [nome, cmd, ...resto] of steps) etapa(nome, cmd, resto);

// Arquivos e linhas adicionadas
const diffArgs = base ? [base] : ["--cached"];
const nomes = run("git", ["diff", ...diffArgs, "--name-only", "--diff-filter=AMR"]).stdout.split("\n").filter(Boolean);
const proibido = nomes.filter((f) => /^(data|ia|privado)\//.test(f) || /(^|\/)\.env($|\.)(?!example)/.test(f));
console.log(`${proibido.length ? "FALHA" : "ok  "} pastas proibidas`);
if (proibido.length) { falhas.push("pastas"); console.log(proibido.join("\n")); }

const adicionadas = run("git", ["diff", ...diffArgs, "-U0"]).stdout
  .split("\n").filter((l) => l.startsWith("+") && !l.startsWith("+++"));
const padroes = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\bsk-[A-Za-z0-9_-]{20,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bgh[pousr]_[A-Za-z0-9]{30,}/,
  /\b(secret|token|password|senha|api[_-]?key|client[_-]?secret)\b["']?\s*[:=]\s*["'][A-Za-z0-9+/_=-]{16,}["']/i,
];
const achados = adicionadas.filter((l) => padroes.some((p) => p.test(l)));
console.log(`${achados.length ? "FALHA" : "ok  "} segredos`);
if (achados.length) { falhas.push("segredos"); console.log(achados.map((l) => l.slice(0, 60) + "…").join("\n")); }

if (direto && novosInstaveis.length) {
  for (const f of novosInstaveis) quarentena[f] = { desde: new Date().toISOString().slice(0, 10), motivo: "falhou e passou na repetição (gate direto)" };
  try { writeFileSync(ARQ_Q, JSON.stringify(quarentena, null, 1)); } catch { /* sem quarentena gravada */ }
}
console.log(falhas.length ? `\nGATE FALHOU: ${falhas.join(", ")}` : "\nGATE OK");
process.exit(falhas.length ? 1 : 0);
