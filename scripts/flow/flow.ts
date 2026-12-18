// Flow: pedido -> (G: especificação do Opus) -> dev na jaula -> commit -> gate na jaula -> (M/G: conformidade -> qualidade, pelo outro fornecedor)
// -> até 1 correção -> espera aprovação por SHA.
// Nível: P (dev+gate), M (+revisão cruzada; P sobe sozinho p/ M em área sensível ou >150 linhas), G (M + especificação do Opus).
// Uso: npm run flow -- "pedido" [--projeto jarvis|webapp] [--nivel auto|P|M|G] [--dev auto|claude|codex]   cria a tarefa
//      npm run flow -- listar             mostra tarefas em execução e pendentes
//      npm run flow -- aprovar <id> <sha> faz o merge (ff) só se o sha for o que foi mostrado
//      npm run flow -- recusar <id>       descarta
//      npm run flow -- limpar             remove worktrees órfãs
// ponytail: uma tarefa por vez, estado em JSON (não SQLite).
import { spawnSync } from "node:child_process";
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { aposDev, baselineDaTarefa, type ResultadoBaseline } from "./baseline.ts";
import { saidaGateValida, type EstadoAutonomo } from "./autonomo.ts";
import { revisarEmEtapas, type AchadoRegistrado, type EtapaRevisao, type P2Registrado, type ResultadoEtapa } from "./revisao.ts";
import { LIMITE_PCT, avisoSoCodex, bloqueioRecente, devAposLimite, escolherDev, escolherLeitor, revisorDe, type Dev } from "./balanceamento.ts";
import { setNotice } from "../../lib/ia.ts";
import { lerCotas } from "./cotas.ts";
import * as quadro from "./quadro.ts";
import { integrarAutomaticoAoVivo } from "./autonomo-vivo.ts";
import { shAoVivo } from "./processo-vivo.ts";
import { claudeEmLimite, resultadoClaude } from "./saida-claude.ts";
import { codexEmLimite } from "./saida-codex.ts";
import { randomUUID } from "node:crypto";
import { lerLicoes, regrasDoAgente, registrarLicaoGate } from "./regras.ts";

const FLOWDIR = import.meta.dirname;
const ROOT = join(homedir(), ".cache/jarvis-flow");
const JAULA = join(FLOWDIR, "jaula.sh");
type Projeto = { dir: string; gate: string[][]; sensivel: string; copiar: string[]; publicar: string };
const PROJETOS: Record<string, Projeto> = JSON.parse(readFileSync(join(FLOWDIR, "projetos.json"), "utf8"));
// REPO = repositório do projeto da tarefa (jarvis por padrão); a jaula lê JAULA_REPO do ambiente
let REPO = resolve(FLOWDIR, "../..");
let PROJ: Projeto = PROJETOS.jarvis;
function usarProjeto(nome: string) {
  const p = PROJETOS[nome];
  if (!p) sair(`projeto desconhecido: ${nome}. Disponíveis: ${Object.keys(PROJETOS).join(", ")}`);
  PROJ = p; REPO = resolve(p.dir.replace(/^~/, homedir()));
  process.env.JAULA_REPO = REPO;
}
// Trava por repositório: aprovar (merge) e publicar (build+restart) nunca andam juntos; quem chega depois espera o outro commitar/terminar.
// tarefas vivas do fornecedor: uma trava rodando-<dev>[-<tid>] por tarefa; trava de processo morto não conta
const PARALELO = Number(process.env.FLOW_PARALELO ?? 2);
const MEM_MIN_MB = Number(process.env.FLOW_MEM_MIN_MB ?? 3000);
const memLivreMb = () => { try { return Math.round(Number(/MemAvailable:\s+(\d+)/.exec(readFileSync("/proc/meminfo", "utf8"))?.[1]) / 1024); } catch { return Infinity; } };
const vivas = (dev: string) => readdirSync(ROOT).filter((f) => f === `rodando-${dev}` || f.startsWith(`rodando-${dev}-`)).filter((f) => { try { process.kill(JSON.parse(readFileSync(join(ROOT, f), "utf8")).pid, 0); return true; } catch { return false; } }).length;

// mkdir é atômico; trava de processo morto é recolhida; sai sozinha no exit (inclusive em sair()).
let travaAtual = "";
const liberar = () => { if (travaAtual) { sh("rm", ["-rf", travaAtual]); travaAtual = ""; } };
function travar(esperaMin = Number(process.env.FLOW_TRAVA_MIN?.trim() || 15)) {
  if (!Number.isFinite(esperaMin) || esperaMin < 0) throw new Error("FLOW_TRAVA_MIN deve ser um número finito maior ou igual a zero.");
  mkdirSync(ROOT, { recursive: true });
  const trava = join(ROOT, `trava-${REPO.replace(/\W+/g, "_")}`);
  const fim = Date.now() + esperaMin * 60e3;
  for (let avisou = false; ; avisou = true) {
    try { mkdirSync(trava); writeFileSync(join(trava, "pid"), String(process.pid)); travaAtual = trava; process.once("exit", liberar); return; } catch { /* ocupada */ }
    let dono = 0;
    try { dono = Number(readFileSync(join(trava, "pid"), "utf8")); } catch { /* acabou de ser criada ou removida */ }
    if (dono) { try { process.kill(dono, 0); } catch (e) { if ((e as NodeJS.ErrnoException).code === "ESRCH") { sh("rm", ["-rf", trava]); continue; } } }
    if (Date.now() >= fim) throw new Error(`outra operação do flow (pid ${dono || "?"}) segue rodando neste projeto; tente de novo daqui a pouco.`);
    if (!avisou) console.error("outra operação do flow está em andamento; esperando ela terminar antes de seguir…");
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1000);
  }
}
const sujo = () => git(REPO, "status", "--porcelain", "--untracked-files=no").stdout.trim();
const MIN_TIMEOUT = 20;
const sh = (cmd: string, args: string[], o: object = {}) => {
  const r = spawnSync(cmd, args, { encoding: "utf8", maxBuffer: 64 << 20, ...o });
  return { ...r, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
};
const git = (cwd: string, ...a: string[]) => sh("git", a, { cwd });
const wtDe = (id: string) => join(ROOT, id);
const estado = (id: string) => join(ROOT, `${id}.json`);
const arquivoLicoes = (projeto: string) => join(ROOT, "licoes", `${projeto}.md`);
async function executarGate(id: string, wt: string, base: string, pedido: string, projeto: string) {
  const sha = git(wt, "rev-parse", "HEAD").stdout.trim();
  const arqQuarentena = join(ROOT, "quarentena.json"); // fora da jaula: o gate recebe o conteúdo por argumento
  let quarentena: Record<string, { desde: string; motivo: string }> = {};
  try { quarentena = JSON.parse(readFileSync(arqQuarentena, "utf8")); } catch { /* sem quarentena */ }
  const g = await shAoVivo(id, "gate", JAULA, [wt, "gate", "--sem-rede", "--", "node", join(FLOWDIR, "gate.ts"), base, "--steps", JSON.stringify(PROJ.gate), "--quarentena", JSON.stringify(quarentena)]);
  // teste que falhou e passou na 2ª tentativa, sem mudar o código, entra na quarentena
  const instaveis = [...g.stdout.matchAll(/^INSTAVEL (\S+)$/gm)].map((m) => m[1].replace(wt + "/", ""));
  if (instaveis.length) {
    for (const f of instaveis) quarentena[f] = { desde: new Date().toISOString().slice(0, 10), motivo: `falhou e passou na repetição (${id})` };
    try { writeFileSync(arqQuarentena, JSON.stringify(quarentena, null, 1)); } catch { /* sem quarentena gravada: o gate já passou */ }
  }
  const resultado = { ok: saidaGateValida(g.status, g.stdout) && !g.error && git(wt, "rev-parse", "HEAD").stdout.trim() === sha,
    sha, txt: (g.stdout + g.stderr).trim() };
  try { registrarLicaoGate(arquivoLicoes(projeto), { id, sha, pedido, ok: resultado.ok, saida: resultado.txt }); }
  catch { console.error("Não foi possível registrar a lição automática do gate; consulte o log da tarefa."); }
  return resultado;
}
let criando = ""; // pedido em criação: se o flow desistir, a /ia precisa mostrar (senão o pedido some sem rastro)
let criandoId = "";
const sair = (m: string, limite?: string): never => {
  if (criando) try { appendFileSync(join(ROOT, "historico.jsonl"), JSON.stringify({ id: criandoId || `x${Date.now()}`, reqId, automatico, projeto: nomeProjeto, resultado: `não rodou: ${m.split("\n")[0].slice(0, 300)}`, pedido: criando, nivel: "-", dev: quemDev, tokens: "-", em: new Date().toISOString() }) + "\n"); } catch { /* sem histórico: só o erro */ }
  if (limite) { mkdirSync(ROOT, { recursive: true }); writeFileSync(join(ROOT, `limite-${limite}`), String(Date.now())); } // o "auto" evita esse fornecedor por 5 h
  console.error(m); process.exit(1);
};
// Limite (429) do dev antes de ele mexer no worktree: com `retentarLimite` ligado, agente() lança em vez de sair e o flow tenta o outro dev.
class LimiteErro extends Error { dev: string; constructor(dev: string) { super(`limite de uso: ${dev}`); this.dev = dev; } }
let retentarLimite = false;
const limitar = (m: string, dev: string): never => {
  if (!retentarLimite) return sair(m, dev);
  mkdirSync(ROOT, { recursive: true }); writeFileSync(join(ROOT, `limite-${dev}`), String(Date.now()));
  throw new LimiteErro(dev);
};
const emLimite = (v: Dev, leitura = lerCotas()) => {
  if (v === "claude" && existsSync(join(ROOT, "so-codex"))) return true; // interruptor continua soberano
  const cota = leitura.cota[v];
  if ((cota.h5 ?? 0) >= LIMITE_PCT || (cota.d7 ?? 0) >= LIMITE_PCT) return true;
  try {
    return bloqueioRecente({ agora: Date.now(), marcadoEm: Number(readFileSync(join(ROOT, `limite-${v}`), "utf8")), cota, lidaEm: leitura.em[v] });
  } catch { return false; }
};

function registrar(id: string, resultado: string) {
  try {
    const t = JSON.parse(readFileSync(estado(id), "utf8"));
    appendFileSync(join(ROOT, "historico.jsonl"), JSON.stringify({ id, resultado, projeto: t.projeto, pedido: t.pedido, nivel: t.nivel, dev: t.dev, tokens: t.tokens, gateOk: t.gateOk, revisaoOk: t.revisaoOk, gateSha: t.gateSha, revisaoSha: t.revisaoSha, revisaoEtapas: t.revisaoEtapas, historicoP2: t.historicoP2, automatico: t.automatico, reqId: t.reqId, bloqueio: t.bloqueio, fases: t.fases, em: new Date().toISOString() }) + "\n");
  } catch { /* tarefa sem estado: nada a registrar */ }
}
function descartar(id: string) {
  git(REPO, "worktree", "remove", "--force", wtDe(id));
  git(REPO, "branch", "-D", `flow/${id}`);
  sh("rm", ["-f", estado(id)]);
}

const args = process.argv.slice(2);
const autoFlag = args.includes("--automatico");
if (autoFlag) args.splice(args.indexOf("--automatico"), 1);
const manual = args.includes("--manual"); // força aprovação por SHA mesmo com o auto-aprovar ligado
if (manual) args.splice(args.indexOf("--manual"), 1);
const semEspera = args.includes("--sem-espera");
if (semEspera) args.splice(args.indexOf("--sem-espera"), 1);
const flag = (n: string) => { const i = args.indexOf(`--${n}`); return i < 0 ? undefined : args.splice(i, 2)[1]; };
const nivelPedido = flag("nivel")?.toUpperCase(); // sem --nivel (ou "auto"): o flow decide
const nomeProjeto = flag("projeto") ?? "jarvis";
const reqId = flag("req-id");
if (reqId && !/^[0-9a-f-]{36}$/i.test(reqId)) sair("req-id inválido");
let quemDev = flag("dev") ?? "auto"; // "auto": escolhe o fornecedor com mais folga
if (nivelPedido && !/^([PMG]|AUTO)$/.test(nivelPedido) || !/^(claude|codex|auto)$/.test(quemDev)) sair("--nivel auto|P|M|G, --dev auto|claude|codex");
const [cmd, id, sha] = args;
if (autoFlag && ["aprovar", "recusar", "publicar", "limpar"].includes(cmd)) sair("--automatico só pode iniciar um pedido novo");
// Auto-aprovar (pedido do usuário, 26/10/2026): com o arquivo ~/.cache/jarvis-flow/auto-aprovar, todo pedido NOVO nasce automático
// (nível mínimo M; integra só com gate E revisão aprovados no mesmo SHA; senão bloqueia e aparece na /ia). Desligar: apagar o arquivo.
const automatico = cmd !== "listar" && (autoFlag || (!manual && !["aprovar", "recusar", "publicar", "limpar"].includes(cmd) && existsSync(join(ROOT, "auto-aprovar"))));
function registrarPublicacao(id: string, resultado: string) {
  try {
    const linhas = readFileSync(join(ROOT, "historico.jsonl"), "utf8").split("\n").filter(Boolean);
    const anterior = linhas.reverse().map((l) => JSON.parse(l)).find((h) => h.id === id);
    if (anterior) { const resto = { ...anterior }; delete resto.fases; appendFileSync(join(ROOT, "historico.jsonl"), JSON.stringify({ ...resto, resultado, em: new Date().toISOString() }) + "\n"); } // sem fases: a /ia desenharia a tarefa duas vezes
  } catch { /* sem histórico: nada a registrar */ }
}
function finalizarIntegracao(id: string, projeto: string) {
  registrar(id, "aprovada");
  descartar(id);
  liberar();
  if (projeto !== "jarvis") {
    console.log(`Merge feito em ${projeto}; sem publicador automático. ${PROJ.publicar}`);
    registrarPublicacao(id, "aprovada, sem publicador automático");
    return;
  }
  const disparo = sh("systemd-run", ["--user", "--collect", `--unit=jarvis-publicar-${id}`, `--working-directory=${REPO}`,
    `--setenv=PATH=${process.env.PATH ?? ""}`, "node", "scripts/flow/flow.ts", "publicar", id],
  { env: { ...process.env, XDG_RUNTIME_DIR: process.env.XDG_RUNTIME_DIR ?? `/run/user/${process.getuid?.()}` } });
  if (disparo.status !== 0 || disparo.error) {
    console.error(`Não foi possível iniciar publicação: ${(disparo.stderr ?? "").trim()}`);
    registrarPublicacao(id, "aprovada, não publicada"); process.exitCode = 1;
  } else console.log("Merge feito; publicando em segundo plano. Acompanhe a /ia.");
}
// G automático só quando o pedido soa como área nova ou mudança grande (a especificação vem antes do diff existir)
const PEDIDO_G = /nov[ao]s? (p[áa]gina|aba|[áa]rea|tela|m[óo]dulo|tabela|rota)|refator|migra|reescrev|arquitetur|integra[çc]/i;

type Uso = { ent: number; sai: number; cache: number; usd: number };
const zero = (): Uso => ({ ent: 0, sai: 0, cache: 0, usd: 0 });
const soma = (a: Uso, b: Uso) => { a.ent += b.ent; a.sai += b.sai; a.cache += b.cache; a.usd += b.usd; };

// Roda um agente na jaula. escreve=false -> só lê (revisor/arquiteto). Devolve o texto final e o uso.
async function agente(tid: string, wt: string, quem: string, modelo: string, escreve: boolean, prompt: string, fase = `dev ${quem}`): Promise<{ texto: string; uso: Uso; ok: boolean }> {
  const uso = zero();
  if (quem === "codex") {
    const r = await shAoVivo(tid, fase, JAULA, [wt, "codex", "--", "codex", "exec", "-s", escreve ? "workspace-write" : "read-only", "-C", wt, "--json",
      "--skip-git-repo-check", ...(modelo ? ["-m", modelo] : []), prompt], { timeout: MIN_TIMEOUT * 60e3 });
    let texto = "";
    for (const l of r.stdout.split("\n")) {
      try {
        const e = JSON.parse(l);
        if (e.type === "item.completed" && e.item?.type === "agent_message") texto = e.item.text;
        if (e.type === "turn.completed") { uso.ent += e.usage.input_tokens; uso.sai += e.usage.output_tokens; uso.cache += e.usage.cached_input_tokens ?? 0; }
      } catch { /* linha que não é JSON */ }
    }
    if (codexEmLimite(r.stdout, r.stderr)) limitar("Codex bateu o limite de uso (429). Parei, sem trocar de conta nem contornar. Tente mais tarde.", "codex");
    return { texto: texto || "(sem resposta do codex)", uso, ok: r.status === 0 && !r.error && !!texto.trim() };
  }
  const r = await shAoVivo(tid, fase, JAULA, [wt, "claude", "--", "claude", "-p", prompt, "--model", modelo || "sonnet", "--safe-mode", "--restricted",
    ...(existsSync(join(wt, "AGENTS.md")) ? ["--append-system-prompt-file", "AGENTS.md"] : []), "--permission-mode", escreve ? "acceptEdits" : "default",
    "--output-format", "stream-json", "--verbose", "--max-budget-usd", "3", "--no-session-persistence"], { timeout: MIN_TIMEOUT * 60e3 });
  try {
    const j = JSON.parse(resultadoClaude(r.stdout));
    if (j.is_error && claudeEmLimite(r.stdout, r.stderr)) limitar("Claude bateu o limite de uso (429). Parei, sem trocar de conta nem contornar. Tente mais tarde.", "claude");
    uso.ent = j.usage.input_tokens; uso.sai = j.usage.output_tokens;
    uso.cache = (j.usage.cache_read_input_tokens ?? 0) + (j.usage.cache_creation_input_tokens ?? 0); uso.usd = j.total_cost_usd ?? 0;
    return { texto: j.result ?? "", uso, ok: r.status === 0 && !r.error && !j.is_error && typeof j.result === "string" && !!j.result.trim() };
  } catch {
    if (claudeEmLimite(r.stdout, r.stderr)) limitar("Claude bateu o limite de uso (429). Parei, sem trocar de conta nem contornar. Tente mais tarde.", "claude");
    return { texto: "(sem resposta do claude) " + r.stderr.split("\n").filter((l) => l && !/claude\.json|backup/.test(l)).slice(-3).join(" "), uso, ok: false };
  }
}


// Gemini (agy) pesquisa antes da especificação das tarefas G. Só o texto do pedido (sem diff, sem código), nunca bloqueia:
// sem rede, sem cota ou timeout devolve "" e o flow segue sem o brief. Fora da jaula de propósito: o login do agy mora no
// chaveiro (D-Bus), e abrir isso na jaula daria acesso aos segredos do usuário. Por isso roda numa pasta vazia, em modo plan.
// A cota é consultada antes desta fase; no máximo 1 brief por tarefa G.
function pesquisa(pedido: string): string {
  const vazia = mkdtempSync(join(tmpdir(), "flow-gemini-"));
  const r = sh("agy", ["-p", `Pesquise em documentação pública o que ajuda a implementar isto (APIs, padrões, armadilhas). Não leia arquivos nem rode comandos. Responda em português, até 25 linhas, só fatos que você tem confiança.\n\nPedido: ${pedido}`,
    "--mode", "plan", "--print-timeout", "240s"], { cwd: vazia, timeout: 5 * 60e3 });
  sh("rm", ["-rf", vazia]);
  return r.status === 0 ? r.stdout.trim().slice(0, 4000) : "";
}

async function revisarTarefa(tid: string, wt: string, base: string, pedido: string, dev: string,
  historicoP2: P2Registrado[] = [], especificacao = "", aoIniciar?: (etapa: EtapaRevisao) => void,
  memoria?: { achados: AchadoRegistrado[]; rodada: number }) { // memória P0/P1 entre rodadas; mutada ao fim
  const sha = git(wt, "rev-parse", "HEAD").stdout.trim();
  const diff = git(wt, "diff", base);
  const outro = revisorDe(dev as Dev); // revisão sempre pelo outro dev
  const uso = zero();
  const r = await revisarEmEtapas({ pedido, especificacao, sha, diff: diff.status === 0 ? diff.stdout : "", historicoP2,
    historicoAchados: memoria?.achados, rodada: (memoria?.rodada ?? 0) + 1,
    atual: () => { const h = git(wt, "rev-parse", "HEAD"); return h.status === 0 && h.stdout.trim() === sha; },
    revisar: async (etapa, prompt) => {
      aoIniciar?.(etapa);
      const a = await agente(tid, wt, outro, outro === "claude" ? "sonnet" : "", false, prompt, `revisão ${etapa}`);
      soma(uso, a.uso);
      return a;
    },
  });
  if (memoria) { memoria.achados = r.historicoAchados; memoria.rodada++; }
  return { ...r, sha: r.ok ? sha : undefined, uso };
}

// Rebase com conflito: junta o trabalho num commit só (o conflito aparece uma vez), refaz o rebase deixando os marcadores,
// o dev resolve com o diff da outra tarefa à vista e o flow continua o rebase. Falhou: volta ao estado anterior e devolve false.
async function resolverConflito(tid: string, wt: string, base: string, nova: string, dev: string, pedido: string): Promise<boolean> {
  const antigo = git(wt, "rev-parse", "HEAD").stdout.trim();
  const desfazer = () => { git(wt, "rebase", "--abort"); git(wt, "reset", "--hard", antigo); return false; };
  if (git(wt, "reset", "--soft", base).status !== 0 || git(wt, "commit", "--no-verify", "-q", "-m", `flow ${tid}: ${pedido.slice(0, 60)}`).status !== 0) return desfazer();
  if (git(wt, "rebase", nova).status === 0) return true;
  const conflitantes = git(wt, "diff", "--name-only", "--diff-filter=U").stdout.split("\n").filter(Boolean);
  const alheio = git(wt, "diff", `${base}..${nova}`, "--", ...conflitantes).stdout.slice(0, 4000);
  console.log(`${tid}: conflito de rebase em ${conflitantes.join(", ")}; correção pelo dev`);
  const c = await agente(tid, wt, dev, dev === "claude" ? "sonnet" : "", true,
    `O rebase da tarefa "${pedido}" sobre a main conflitou nos arquivos: ${conflitantes.join(", ")}.\nOs arquivos têm marcadores <<<<<<<, =======, >>>>>>>. Resolva cada um mantendo a intenção da sua tarefa E a mudança que já entrou na main (diff da outra tarefa abaixo). Remova todos os marcadores. Não rode git.\n\nDiff da outra tarefa (base..main, só os arquivos em conflito):\n${alheio}\n\n${quadro.outras(tid)}`);
  if (!c.ok) return desfazer();
  if (conflitantes.some((f) => sh("grep", ["-qE", "^(<<<<<<<|>>>>>>>) ", f], { cwd: wt }).status === 0)) return desfazer();
  git(wt, "add", "-A");
  return git(wt, "-c", "core.editor=true", "rebase", "--continue").status === 0 || desfazer();
}

if (cmd === "listar") {
  const arquivos = existsSync(ROOT) ? readdirSync(ROOT).sort() : [];
  const tarefas = new Map<string, { estado: string; dev: string; nivel: string; pedido: string; inicio: number }>();
  // Estados finais primeiro; a trava viva prevalece durante a integração, sem duplicar o ID.
  for (const f of [...arquivos.filter((f) => f.endsWith(".json")), ...arquivos.filter((f) => f.startsWith("rodando-"))]) {
    try {
      const t = JSON.parse(readFileSync(join(ROOT, f), "utf8"));
      if (!t || typeof t.pedido !== "string") continue;
      const rodando = f.startsWith("rodando-");
      const tid = rodando ? t.tid : f.slice(0, -5);
      if (typeof tid !== "string" || !tid) continue;
      let vivo = false;
      if (rodando && Number.isInteger(t.pid) && t.pid > 0) {
        try { process.kill(t.pid, 0); vivo = true; } catch { /* trava órfã: somente informar */ }
      }
      const anterior = tarefas.get(tid);
      if (rodando && !vivo && anterior) continue;
      const estado = rodando ? (vivo ? "rodando" : "interrompida")
        : t.bloqueio || !t.gateOk || (t.nivel !== "P" && !t.revisaoOk) ? "bloqueada"
        : t.automatico ? "interrompida" : "aguardando aprovação";
      const inicio = typeof t.inicio === "number" ? t.inicio
        : typeof t.fases?.[0]?.inicio === "number" ? t.fases[0].inicio : Date.parse(t.em ?? "");
      tarefas.set(tid, { estado, dev: t.dev ?? anterior?.dev ?? (rodando ? f.slice(8).split("-")[0] : "-"),
        nivel: t.nivel ?? anterior?.nivel ?? "-", pedido: t.pedido.replace(/\s+/g, " ").trim(), inicio });
    } catch { /* estado incompleto ou removido durante a leitura */ }
  }
  if (!tarefas.size) console.log("Nenhuma tarefa no Flow.");
  else {
    console.log("ID\tESTADO\tDEV\tNÍVEL\tPEDIDO\tIDADE");
    const agora = Date.now();
    for (const [tid, t] of [...tarefas].sort(([a], [b]) => a.localeCompare(b))) {
      const minutos = Math.max(0, Math.floor((agora - t.inicio) / 60e3));
      const idade = !Number.isFinite(t.inicio) ? "-" : minutos < 60 ? `${minutos}m`
        : minutos < 1440 ? `${Math.floor(minutos / 60)}h` : `${Math.floor(minutos / 1440)}d`;
      const pedido = t.pedido.length > 80 ? t.pedido.slice(0, 79) + "…" : t.pedido;
      console.log([tid, t.estado, t.dev, t.nivel, pedido, idade].join("\t"));
    }
  }
} else if (cmd === "publicar") {
  if (!id) sair("uso interno: flow publicar <id>");
  try {
  const historico = readFileSync(join(ROOT, "historico.jsonl"), "utf8").split("\n").filter(Boolean).reverse()
    .map((l) => JSON.parse(l)).find((h) => h.id === id && h.resultado === "aprovada");
  if (!historico) sair(`aprovação não encontrada no histórico: ${id}`);
  usarProjeto(historico.projeto ?? "jarvis");
  if ((historico.projeto ?? "jarvis") !== "jarvis") throw new Error("sem publicador automático para este projeto");
  travar(); // um merge no meio do build publicaria código misturado
  const build = sh("npm", ["run", "build"], { cwd: REPO, timeout: 10 * 60e3 });
  if (build.status !== 0) {
    const timeout = (build.error as NodeJS.ErrnoException | undefined)?.code === "ETIMEDOUT" || build.signal === "SIGTERM";
    const stderr = ((build.stdout ?? "") + (build.stderr ?? "")).trim().split("\n").slice(-12).join("\n");
    const detalhe = timeout ? `build falhou: timeout após 10 minutos${stderr ? `\n${stderr}` : ""}` : `build falhou${stderr ? `:\n${stderr}` : ` (exit ${build.status ?? "desconhecido"})`}`;
    console.error(detalhe);
    registrarPublicacao(id, "aprovada, build falhou");
    process.exitCode = 1;
  } else {
    const restart = sh("systemctl", ["--user", "restart", "jarvis"], { cwd: REPO });
    if (restart.status !== 0) {
      console.error(`restart do jarvis falhou: ${(restart.stderr ?? "").trim()}`);
      registrarPublicacao(id, "aprovada, não publicada");
      process.exitCode = 1;
    } else {
      sh("sleep", ["3"]);
      const curl = sh("curl", ["-sS", "-o", "/dev/null", "-w", "%{http_code}", "http://127.0.0.1:3000/"], { cwd: REPO, timeout: 15_000 });
      const status = Number(curl.stdout.trim());
      if (curl.status === 0 && status >= 200 && status < 400) {
        console.log(`jarvis publicado (HTTP ${status})`);
        registrarPublicacao(id, "aprovada e publicada");
      } else {
        console.error(`verificação do jarvis falhou${curl.stderr ? `: ${curl.stderr.trim()}` : ` (HTTP ${curl.stdout.trim() || "sem resposta"})`}`);
        registrarPublicacao(id, "aprovada, não publicada");
        process.exitCode = 1;
      }
    }
  }
  } catch (e) {
    const mensagem = e instanceof Error ? e.message : String(e);
    console.error(`publicação falhou: ${mensagem}`);
    registrarPublicacao(id, "aprovada, não publicada");
    process.exitCode = 1;
  }
} else if (cmd === "aprovar") {
  if (!id || !sha) sair("uso: flow aprovar <id> <sha>");
  const t = JSON.parse(readFileSync(estado(id), "utf8"));
  usarProjeto(t.projeto ?? "jarvis");
  try {
    travar(semEspera ? 0 : undefined); // o HEAD e o sujo() abaixo já são lidos com a trava
  } catch (e) {
    sair(semEspera ? "há uma publicação em andamento, tente em alguns minutos" : e instanceof Error ? e.message : String(e));
  }
  const cabeca = git(wtDe(id), "rev-parse", "HEAD").stdout.trim();
  if (sha.length < 7) sair(`sha curto demais: use pelo menos 7 caracteres (a tarefa está em ${cabeca.slice(0, 10)})`);
  if (!cabeca.startsWith(sha)) sair(`sha não confere: a tarefa está em ${cabeca.slice(0, 10)}`);
  if (t.automatico) sair("Tarefa automática bloqueada ou já tentada. Consulte o motivo na /ia e crie outro pedido corrigido.");
  if (!t.gateOk || t.gateSha !== cabeca) sair("o gate falhou ou não está vinculado a este SHA; edite o pedido para validar novamente");
  if (t.nivel !== "P" && (!t.revisaoOk || t.revisaoSha !== cabeca)) sair("a revisão falhou ou é de outro SHA; edite o pedido para validar novamente");
  if (sujo()) sair("checkout principal com mudanças não commitadas; commite ou guarde antes");
  const m = git(REPO, "merge", "--ff-only", cabeca);
  if (m.status !== 0) {
    // main andou (outra tarefa entrou): rebase + gate de novo; o SHA muda, então precisa aprovar de novo
    const nova = git(REPO, "rev-parse", "HEAD").stdout.trim();
    if (git(wtDe(id), "rebase", nova).status !== 0) {
      git(wtDe(id), "rebase", "--abort");
      if (!await resolverConflito(id, wtDe(id), t.base, nova, t.dev, t.pedido)) sair("main andou e o rebase tem conflito que o dev não resolveu. Recuse e peça de novo.");
    }
    const g = await executarGate(id, wtDe(id), nova, t.pedido, t.projeto ?? "jarvis");
    const revisao = t.nivel === "P" ? undefined : await revisarTarefa(id, wtDe(id), nova, t.pedido, t.dev, t.historicoP2, t.especificacao);
    writeFileSync(estado(id), JSON.stringify({ ...t, base: nova, gateOk: g.ok, gateSha: g.ok ? g.sha : undefined,
      revisaoOk: t.nivel === "P" || revisao?.ok === true, revisaoSha: revisao?.sha,
      revisaoEtapas: revisao?.etapas, historicoP2: revisao?.historicoP2 ?? t.historicoP2 }));
    const novoSha = git(wtDe(id), "rev-parse", "HEAD").stdout.trim().slice(0, 10);
    sair(`main andou; rebaseei a tarefa e rodei o gate (${g.ok ? "OK" : "FALHOU"}). SHA novo, aprove de novo: npm run flow -- aprovar ${id} ${novoSha}`);
  }
  finalizarIntegracao(id, t.projeto ?? "jarvis");
} else if (cmd === "recusar") {
  if (!id) sair("uso: flow recusar <id>");
  try { usarProjeto(JSON.parse(readFileSync(estado(id), "utf8")).projeto ?? "jarvis"); } catch { /* sem estado: jarvis */ }
  registrar(id, "recusada");
  descartar(id);
  console.log("tarefa descartada");
} else if (cmd === "limpar") {
  for (const f of existsSync(ROOT) ? readdirSync(ROOT) : []) if (f.endsWith(".json")) {
    usarProjeto(JSON.parse(readFileSync(join(ROOT, f), "utf8")).projeto ?? "jarvis"); descartar(f.slice(0, -5));
  }
  for (const n of Object.keys(PROJETOS)) { usarProjeto(n); git(REPO, "worktree", "prune"); }
  console.log("limpo");
} else if (cmd) {
  const pedido = [cmd, id, sha].filter(Boolean).join(" ");
  criando = pedido;
  usarProjeto(nomeProjeto);
  if (sujo()) sair("checkout principal com mudanças não commitadas; o flow parte do HEAD e o diff ficaria confuso");
  const tid = `t${new Date(Date.now() - 3 * 36e5).toISOString().slice(5, 19).replace(/[-:T]/g, "")}-${randomUUID().slice(0, 8)}`;
  criandoId = tid;
  const wt = wtDe(tid);
  mkdirSync(ROOT, { recursive: true });
  if (reqId) {
    mkdirSync(join(ROOT, "requisicoes"), { recursive: true });
    try { writeFileSync(join(ROOT, "requisicoes", `${reqId}.json`), JSON.stringify({ tid, reqId }), { flag: "wx", mode: 0o600 }); }
    catch { sair("Esse identificador já foi encaminhado ao Flow ou não pôde ser reservado; não vou repetir."); }
  }
  const devAutomatico = quemDev === "auto";
  const hojeAuto = new Date(Date.now() - 3 * 36e5).toISOString().slice(0, 10);
  const feitasHoje = (v: string) => { try { return Number(readFileSync(join(ROOT, `dia-${hojeAuto}-${v}`), "utf8")); } catch { return 0; } };
  const leitura = lerCotas();
  const aviso = avisoSoCodex(existsSync(join(ROOT, "so-codex")), leitura.cota.claude);
  if (aviso) try { mkdirSync(ROOT, { recursive: true }); setNotice(aviso); } catch { /* aviso nunca bloqueia a tarefa */ }
  if (devAutomatico) {
    const por = <T>(f: (v: Dev) => T) => ({ claude: f("claude"), codex: f("codex") });
    const escolhido = escolherDev({ vivas: por(vivas), dia: por(feitasHoje), emLimite: por((v) => emLimite(v, leitura)), paralelo: PARALELO, cota: leitura.cota });
    quemDev = escolhido.dev ?? sair("Claude e Codex estão ocupados ou no limite; tente mais tarde.");
    console.log(`dev ${escolhido.razao}`);
  }
  // até FLOW_PARALELO tarefas por fornecedor ao mesmo tempo (padrão 2) e só com memória sobrando
  if (vivas(quemDev) >= PARALELO) sair(`já há ${PARALELO} tarefa(s) do ${quemDev} rodando; use --dev ${quemDev === "claude" ? "codex" : "claude"} ou espere.`);
  const livreMb = memLivreMb();
  if (livreMb < MEM_MIN_MB) sair(`memória baixa (${livreMb} MB livres, mínimo ${MEM_MIN_MB}); o sistema mataria a tarefa. Tente de novo daqui a pouco.`);
  let trava = join(ROOT, `rodando-${quemDev}-${tid}`);
  const contarDia = () => {
    const contador = join(ROOT, `dia-${hojeAuto}-${quemDev}`);
    const feitas = existsSync(contador) ? Number(readFileSync(contador, "utf8")) : 0;
    const TETO = Number(process.env.FLOW_MAX_DIA ?? 1000);
    if (feitas >= TETO) sair(`teto de ${TETO} tarefas por dia para ${quemDev} atingido (FLOW_MAX_DIA muda).`);
    writeFileSync(contador, String(feitas + 1));
  };
  contarDia();
  const inicio = Date.now();
  const auto = !nivelPedido || nivelPedido === "AUTO";
  let nivel = auto ? (PEDIDO_G.test(pedido) || pedido.length > 400 ? "G" : "P") : nivelPedido;
  if (automatico && nivel === "P") nivel = "M";
  // cada fase grava início e fim (a anterior fecha quando a próxima abre); /ia desenha isso
  const fases: { fase: string; fornecedor: string; inicio: number; fim: number | null }[] = [];
  const fechar = () => { const u = fases[fases.length - 1]; if (u && u.fim === null) u.fim = Date.now(); };
  const fase = (f: string, fornecedor = "local") => {
    fechar(); fases.push({ fase: f, fornecedor, inicio: Date.now(), fim: null });
    writeFileSync(trava, JSON.stringify({ tid, reqId, automatico, projeto: nomeProjeto, pedido, nivel, fase: f, inicio, pid: process.pid, dev: quemDev, fases }));
  };
  fase("preparando");
  process.on("exit", () => sh("rm", ["-f", trava]));
  let base = git(REPO, "rev-parse", "HEAD").stdout.trim();
  const ramoBase = git(REPO, "symbolic-ref", "--quiet", "HEAD").stdout.trim();
  const w = git(REPO, "worktree", "add", "-b", `flow/${tid}`, wt, base);
  if (w.status !== 0) sair(w.stderr);
  // quadro das tarefas vivas: quem mexe em quê. Sai sozinho no exit (sair() e fim normal incluídos); pid morto também é descartado.
  try { quadro.registrar({ id: tid, dev: quemDev, area: process.env.FLOW_AREA ?? "", pid: process.pid }); } catch { /* sem quadro: segue sem a lista de outras tarefas */ }
  process.on("exit", () => { try { quadro.remover(tid); } catch { /* quadro ocupado: o pid morto limpa depois */ } });
  const arquivosNoQuadro = () => { try { quadro.atualizarArquivos(tid, wt, base); } catch { /* idem */ } };
  const outras = () => { try { return quadro.outras(tid); } catch { return ""; } };

  const uso = zero();
  if (auto) console.log(`${tid}: nível automático começa em ${nivel}${nivel === "G" ? " (pedido grande ou de área nova)" : ""}; sobe para M se o diff for sensível ou grande`);
  let outro = revisorDe(quemDev as Dev);
  const REGRAS = () => regrasDoAgente(FLOWDIR, pedido, lerLicoes(REPO, arquivoLicoes(nomeProjeto)));
  let spec = "";
  if (nivel === "G") {
    console.log(`${tid}: especificação (Opus)...`);
    const leitor = escolherLeitor({ cota: lerCotas().cota });
    let brief = "";
    if (leitor.quem === "gemini") {
      fase("pesquisa (Gemini)", "gemini");
      brief = pesquisa(pedido);
      console.log(brief ? `${tid}: brief do Gemini ok` : `${tid}: Gemini sem resposta; sigo sem brief`);
    } else console.log(`${tid}: sem brief (${leitor.razao})`);
    fase("especificação (Opus)", "claude");
    const a = await agente(tid, wt, "claude", "opus", false, `Pedido: ${pedido}${brief ? `\n\nPesquisa do Gemini (confira, pode estar errada):\n${brief}` : ""}\n\nEscreva uma especificação de até 40 linhas: arquivos a mexer, critérios de aceite, casos de teste. Não escreva código. Oriente-se com grep e leitura focada.`);
    if (!a.ok) sair("A especificação falhou ou veio vazia; tarefa interrompida.");
    soma(uso, a.uso); spec = `\n\nEspecificação (siga):\n${a.texto}`;
  }
  console.log(`${tid}: nível ${nivel}, dev ${quemDev}, até ${MIN_TIMEOUT} min...`); fase(`dev ${quemDev} trabalhando`, quemDev);
  const promptDev = () => `Tarefa: ${pedido}${spec}\n\n${outras() ? `${outras()}\n\n` : ""}${REGRAS()}`;
  retentarLimite = devAutomatico; // 429 antes de o dev mexer no worktree: troca de dev uma vez (só no modo automático)
  let dev;
  try { dev = await agente(tid, wt, quemDev, quemDev === "claude" ? "sonnet" : "", true, promptDev()); }
  catch (e) {
    const candidato = revisorDe(quemDev as Dev);
    const outroDev = e instanceof LimiteErro ? devAposLimite(quemDev as Dev, {
      emLimite: emLimite(candidato), vivas: vivas(candidato), paralelo: PARALELO,
      worktreeLimpa: !git(wt, "status", "--porcelain").stdout.trim(),
    }) : null;
    if (!outroDev) { retentarLimite = false; sair(`${quemDev} bateu o limite de uso (429) e não dá para trocar de dev. Tente mais tarde.`); }
    console.log(`${tid}: ${quemDev} em limite; troco para ${outroDev} (a revisão passa ao ${quemDev})`);
    sh("rm", ["-f", trava]);
    quemDev = outroDev as Dev; outro = revisorDe(outroDev as Dev);
    trava = join(ROOT, `rodando-${quemDev}-${tid}`);
    contarDia();
    quadro.registrar({ id: tid, dev: quemDev, area: process.env.FLOW_AREA ?? "", pid: process.pid });
    console.log(`${tid}: nível ${nivel}, dev ${quemDev}, até ${MIN_TIMEOUT} min...`); fase(`dev ${quemDev} trabalhando`, quemDev);
    retentarLimite = false;
    dev = await agente(tid, wt, quemDev, quemDev === "claude" ? "sonnet" : "", true, promptDev());
  }
  retentarLimite = false;
  if (!dev.ok) sair("O subprocesso do dev falhou ou terminou sem resposta; tarefa interrompida.");
  soma(uso, dev.uso);
  let resumo = dev.texto;

  const comitar = (msg: string) => {
    git(wt, "add", "-A");
    if (git(wt, "diff", "--cached", "--quiet").status === 0) return false;
    const r = git(wt, "commit", "--no-verify", "-q", "-m", msg);
    if (r.status !== 0) sair(`não foi possível comitar a tarefa: ${r.stderr}`);
    return true;
  };
  // tipos gerados do Next (gitignored) que o tsc precisa; ponytail: ficam velhos se o dev criar rota nova
  for (const f of PROJ.copiar) if (existsSync(join(REPO, f))) cpSync(join(REPO, f), join(wt, f), { recursive: true });
  const gate = () => executarGate(tid, wt, base, pedido, nomeProjeto);

  let baselineErro: string | undefined;
  const baseline = async (arvore: string): Promise<ResultadoBaseline> => {
    if (nomeProjeto !== "jarvis") return { status: "sem-mudanca" };
    fase("baseline");
    const script = join(REPO, "scripts/rebranding-baseline.ts");
    const execucao = await shAoVivo(tid, "baseline", JAULA, [arvore, "baseline", "--sem-rede", "--", "node", script, arvore, join(arvore, "lib/rebranding-baseline.json")]);
    const r = baselineDaTarefa(arvore, {
      script, tid,
      rodar: () => execucao,
    });
    if (r.status === "falhou") {
      console.error(`baseline falhou: ${r.erro}`);
      baselineErro = [baselineErro, r.erro].filter(Boolean).join("\n");
    }
    return r;
  };
  if ((await aposDev(wt, () => comitar(`flow ${tid}: ${pedido.slice(0, 60)}`), baseline)).status === "descartar") { descartar(tid); sair(`o dev não mudou nada; tarefa descartada\n${resumo}`); }
  arquivosNoQuadro();
  fase("gate"); let g = await gate();

  // nível sobe sozinho (zero token)
  const arqs = git(wt, "diff", "--name-only", base).stdout.split("\n").filter(Boolean);
  const linhas = git(wt, "diff", "--shortstat", base).stdout.match(/(\d+) insertion/)?.[1];
  if (nivel === "P" && (arqs.some((f) => new RegExp(PROJ.sensivel).test(f)) || Number(linhas ?? 0) > 150)) { nivel = "M"; console.log("nível subiu para M (área sensível ou >150 linhas)"); }

  let revisao = "";
  let revisaoSha: string | undefined;
  let revisaoOk = false;
  let revisaoEtapas: ResultadoEtapa[] = [];
  let historicoP2: P2Registrado[] = [];
  const memoriaRev = { achados: [] as AchadoRegistrado[], rodada: 0 }; // P0/P1 entre rodadas: reincidentes e resolvidos
  const revisar = async () => {
    const r = await revisarTarefa(tid, wt, base, pedido, quemDev, historicoP2, spec,
      (etapa) => fase(`revisão ${etapa} (${outro})`, outro), memoriaRev);
    soma(uso, r.uso);
    revisaoSha = r.sha;
    revisaoOk = r.ok;
    revisaoEtapas = r.etapas;
    historicoP2 = r.historicoP2;
    return r.texto;
  };
  if (nivel !== "P") revisao = await revisar();
  const aprovadaRev = () => nivel === "P" || (!!revisaoSha && revisaoOk);

  // no máximo 1 correção, guiada pelo gate e pela revisão
  if (!g.ok || !aprovadaRev()) {
    console.log("correção automática (1 rodada)..."); fase("correção automática", quemDev);
    const c = await agente(tid, wt, quemDev, quemDev === "claude" ? "sonnet" : "", true,
      `Corrija o seu trabalho na tarefa "${pedido}".\n${g.ok ? "" : `Saída do gate:\n${g.txt.slice(-2500)}\n`}${aprovadaRev() ? "" : `Revisão:\n${revisao}\n`}\n${outras() ? `${outras()}\n\n` : ""}${REGRAS()}`);
    soma(uso, c.uso); resumo += `\n[correção] ${c.texto}`;
    if (!c.ok) { g.ok = false; revisaoSha = undefined; }
    else if ((await aposDev(wt, () => comitar(`flow ${tid}: correção`), baseline)).status !== "descartar") {
      arquivosNoQuadro();
      fase("gate"); g = await gate();
      if (nivel !== "P") revisao = await revisar();
    }
  }

  const cabeca = git(wt, "rev-parse", "HEAD").stdout.trim();
  const tokens = `entrada ${uso.ent} · saída ${uso.sai} · cache ${uso.cache}${uso.usd ? ` · US$ ${uso.usd.toFixed(2)}` : ""}`;
  const pronto = g.ok && aprovadaRev();
  fechar();
  const tarefa = { projeto: nomeProjeto, pedido, nivel, dev: quemDev, base, ramoBase, gateOk: g.ok, gateSha: g.ok ? g.sha : undefined,
    revisaoOk: aprovadaRev(), revisaoSha: aprovadaRev() ? revisaoSha : undefined, revisaoEtapas, historicoP2, especificacao: spec,
    automatico, reqId, baselineErro, tokens, fases, em: new Date().toISOString(),
    automaticoTentado: false, bloqueio: undefined as string | undefined };
  const salvar = (t: EstadoAutonomo) => { Object.assign(tarefa, t); writeFileSync(estado(tid), JSON.stringify(tarefa)); };
  salvar(tarefa);

  console.log(`\n=== ${tid} · ${nomeProjeto} · nível ${nivel} · dev ${quemDev} ===\n${resumo}\n\n${git(wt, "diff", "--stat", base).stdout}\n${g.txt}\n${revisao ? `\nRevisão (${outro}): ${revisao}\n` : ""}\ntokens: ${tokens}`);
  if (automatico) {
    try {
      fase("integração automática"); travar();
      const head = (dir: string) => {
        const r = git(dir, "rev-parse", "HEAD");
        return r.status === 0 ? r.stdout.trim() : "";
      };
      const limpo = () => [REPO, wt].every((dir) => {
        const r = git(dir, "status", "--porcelain"); return r.status === 0 && !r.stdout.trim();
      });
      const r = await integrarAutomaticoAoVivo(tarefa, {
        head: () => head(wt), principal: () => head(REPO), ramo: () => git(REPO, "symbolic-ref", "--quiet", "HEAD").stdout.trim(), limpo,
        ancestral: (base, sha) => git(wt, "merge-base", "--is-ancestor", base, sha).status === 0,
        rebase: (nova) => {
          fase("rebase automático");
          if (git(wt, "rebase", nova).status === 0) return true;
          git(wt, "rebase", "--abort"); return false;
        },
        validar: async (nova, _sha, conflito) => {
          // conflito de rebase: em vez de bloquear, o dev corrige com o diff da outra tarefa; depois gate e revisão de novo
          if (conflito) {
            fase("correção do conflito de rebase", quemDev);
            if (!await resolverConflito(tid, wt, base, nova, quemDev, pedido)) return { gateOk: false, revisaoOk: false };
          }
          base = nova;
          arquivosNoQuadro();
          fase("gate após rebase"); g = await gate();
          revisao = await revisar();
          tarefa.revisaoEtapas = revisaoEtapas; tarefa.historicoP2 = historicoP2;
          console.log(g.txt, revisao);
          return { gateOk: g.ok, gateSha: g.ok ? g.sha : undefined, revisaoOk: aprovadaRev(), revisaoSha: aprovadaRev() ? revisaoSha : undefined };
        },
        merge: (sha) => git(REPO, "merge", "--ff-only", sha).status === 0, salvar,
      });
      fechar(); salvar(tarefa);
      if (r.integrado) { criando = ""; finalizarIntegracao(tid, nomeProjeto); }
      else { registrar(tid, `bloqueada: ${r.motivo}`); console.error(r.motivo); process.exitCode = 1; }
    } catch (e) {
      tarefa.bloqueio = e instanceof Error ? e.message : "Falha na integração automática";
      tarefa.automaticoTentado = true; fechar(); salvar(tarefa);
      registrar(tid, `bloqueada: ${tarefa.bloqueio}`); console.error(tarefa.bloqueio); process.exitCode = 1;
    } finally { liberar(); }
  } else console.log(`\nVer o diff: git -C ${wt} diff ${base.slice(0, 7)}\n${pronto ? "" : "ATENÇÃO: gate ou revisão não passaram.\n"}Aprovar: npm run flow -- aprovar ${tid} ${cabeca.slice(0, 10)}\nRecusar: npm run flow -- recusar ${tid}`);
} else sair('uso: npm run flow -- "pedido" [--projeto jarvis|webapp] [--nivel auto|P|M|G] [--dev auto|claude|codex] | listar | aprovar <id> <sha> | recusar <id> | limpar');
