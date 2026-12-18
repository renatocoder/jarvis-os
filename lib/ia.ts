// Dados da aba /ia: fila do flow (scripts/flow/flow.ts), uso agregado e agentes ativos. Tudo local, só números e diffs de código.
import { spawn, spawnSync } from "node:child_process";
import { closeSync, constants, existsSync, fstatSync, openSync, readdirSync, readFileSync, readSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve, sep } from "node:path";
import type { FaseReg } from "./ia-fases.ts";
import { iniciarFlow } from "./flow-inicio.ts";
export { validarPedidoFlow } from "./flow-inicio.ts";

export const FLOW_ROOT = join(homedir(), ".cache/jarvis-flow");
export const FLOW_LOGS = join(FLOW_ROOT, "logs");

export function lerFinalLog(id: string, n = 200, dir = FLOW_LOGS): string | null {
  if (id.length !== 20 || !/^t\d{10}-[0-9a-f]{8}$/.test(id)) return null;
  const arquivo = resolve(dir, `${id}.log`);
  if (!arquivo.startsWith(resolve(dir) + sep)) return null;
  let fd: number | undefined;
  try {
    fd = openSync(arquivo, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const stat = fstatSync(fd);
    if (!stat.isFile()) throw new Error("Log inválido");
    const tamanho = Math.min(stat.size, 64 * 1024);
    const posicao = stat.size - tamanho;
    const buffer = Buffer.alloc(tamanho);
    const lidos = readSync(fd, buffer, 0, tamanho, posicao);
    // A primeira posição da janela serve de sentinela, sem ler além dos 64 KB.
    let texto = buffer.toString("utf8", posicao > 0 ? Math.min(1, lidos) : 0, lidos);
    if (posicao > 0 && buffer[0] !== 10) texto = texto.includes("\n") ? texto.slice(texto.indexOf("\n") + 1) : "";
    const linhas = Math.floor(n);
    if (!Number.isFinite(n) || linhas <= 0) return "";
    return texto.replace(/\r?\n$/, "").split(/\r?\n/).slice(-linhas).join("\n");
  } catch (erro) {
    if ((erro as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw erro;
  } finally { if (fd !== undefined) closeSync(fd); }
}
// Ambiente mínimo: o agente roda numa jaula, mas o env do servidor tem segredos (Pluggy etc.) e não deve nem chegar nele.
// caminho montado em runtime: o Turbopack tenta empacotar literais que parecem arquivos
const FLOW_CLI = ["scripts", "flow", "flow.ts"].join("/");
export const envLimpo = (): NodeJS.ProcessEnv => ({ NODE_ENV: "production", HOME: homedir(), PATH: `${homedir()}/.local/bin:${dirname(process.execPath)}:/usr/local/bin:/usr/bin:/bin`, LANG: "C.UTF-8" });
const run = (cmd: string, args: string[], cwd?: string, timeout = 15000) =>
  spawnSync(cmd, args, { encoding: "utf8", cwd, timeout, maxBuffer: 16 << 20, env: envLimpo() });

export type FlowTask = {
  id: string; projeto?: string; pedido: string; nivel: string; dev: string; gateOk: boolean; revisaoOk: boolean; tokens: string;
  sha: string; stat: string; diff: string; fases?: FaseReg[]; automatico?: boolean; bloqueio?: string; reqId?: string; baselineErro?: string;
};

export function lerJsonSeguro(texto: string): Record<string, unknown> | null {
  try {
    const item: unknown = JSON.parse(texto);
    return item !== null && typeof item === "object" && !Array.isArray(item) ? item as Record<string, unknown> : null;
  } catch { return null; }
}

type RegistroHistorico = Record<string, unknown> & { id: string; resultado: string };
export function lerLinhasJsonl(texto: string): { itens: RegistroHistorico[]; ruins: number } {
  const itens: RegistroHistorico[] = [];
  let ruins = 0;
  for (const linha of texto.split(/\r?\n/)) {
    if (!linha.trim()) continue;
    const item = lerJsonSeguro(linha.trim());
    if (item && typeof item.id === "string" && typeof item.resultado === "string") itens.push(item as RegistroHistorico);
    else ruins++;
  }
  return { itens, ruins };
}

export function flowTasks(): FlowTask[] {
  if (!existsSync(FLOW_ROOT)) return [];
  return readdirSync(FLOW_ROOT).filter((f) => f.endsWith(".json")).sort().reverse().flatMap((f) => {
    try {
      const id = f.slice(0, -5);
      const wt = join(FLOW_ROOT, id);
      if (!existsSync(wt)) return [];
      const t = lerJsonSeguro(readFileSync(join(FLOW_ROOT, f), "utf8"));
      if (!t || typeof t.pedido !== "string" || typeof t.base !== "string") return [];
      const git = (...a: string[]) => {
        const r = run("git", a, wt);
        if (r.status !== 0) throw new Error("Não foi possível ler a tarefa no Git.");
        return r.stdout;
      };
      return [{ ...t, id, sha: git("rev-parse", "HEAD").trim().slice(0, 10), stat: git("diff", "--stat", t.base).trim(),
        diff: git("diff", t.base).slice(0, 30000) } as FlowTask];
    } catch { return []; }
  });
}

export const agoraMs = () => Date.now();

export type Rodando = { dev: string; pedido: string; fase: string; minutos: number; tid?: string; projeto?: string; fases: FaseReg[]; automatico?: boolean; reqId?: string };
export function runningFlows(root = FLOW_ROOT, agora = Date.now(), limparInativos = true): Rodando[] {
  if (!existsSync(root)) return [];
  return readdirSync(root).filter((f) => f.startsWith("rodando-")).flatMap((f) => {
    try {
      const t = JSON.parse(readFileSync(join(root, f), "utf8"));
      if (!Number.isSafeInteger(t.pid) || t.pid <= 0 || typeof t.pedido !== "string") return [];
      try { process.kill(t.pid, 0); } catch { if (limparInativos) rmSync(join(root, f), { force: true }); return []; } // sobra de queda
      return [{ dev: f.slice(8).split("-")[0], pedido: t.pedido, fase: t.fase, minutos: Math.round((agora - t.inicio) / 60000), tid: t.tid, projeto: t.projeto, fases: t.fases ?? [], automatico: t.automatico, reqId: t.reqId }];
    } catch { return []; }
  });
}

export type FlowHistory = { id: string; projeto?: string; resultado: string; pedido: string; nivel: string; dev: string; tokens: string; em: string; fases?: FaseReg[]; automatico?: boolean; reqId?: string; bloqueio?: string };
export function history(n = 10, root = FLOW_ROOT): { itens: FlowHistory[]; ruins: number; erro?: string } {
  try {
    const { itens, ruins } = lerLinhasJsonl(readFileSync(join(root, "historico.jsonl"), "utf8"));
    return { itens: itens.slice(-n).reverse().map((item) => {
      const texto = (chave: string) => typeof item[chave] === "string" ? item[chave] : "";
      return { ...item, pedido: texto("pedido"), nivel: texto("nivel"), dev: texto("dev"), tokens: texto("tokens"), em: texto("em") } as FlowHistory;
    }), ruins };
  } catch (erro) {
    return { itens: [], ruins: 0, ...((erro as NodeJS.ErrnoException).code === "ENOENT" ? {} : { erro: "Não foi possível ler o histórico do Flow." }) };
  }
}

// Aviso da última ação: só a próxima ação limpa/substitui, mesmo se a tarefa já terminou ou saiu do disco.
const AVISO = join(FLOW_ROOT, "aviso.txt");
export const setNotice = (m: string) => { try { writeFileSync(AVISO, m); } catch { /* sem cache dir ainda */ } };
export const clearNotice = () => { try { rmSync(AVISO, { force: true }); } catch { /* sem cache dir ainda */ } };
export function readNotice() {
  try { return readFileSync(AVISO, "utf8"); } catch { return ""; }
}

// Cria tarefa pela tela: o flow roda solto (log em arquivo) e a fila mostra o progresso.
export const projects = (): string[] => {
  try { return Object.keys(JSON.parse(readFileSync(join(process.cwd(), ["scripts", "flow", "projetos.json"].join("/")), "utf8"))); } catch { return ["jarvis"]; }
};
export function startFlow(pedido: string, nivel: string, dev: string, projeto: string, op: { reqId?: string; automatico?: boolean } = {}) {
  return iniciarFlow(pedido, nivel, dev, projeto, { root: FLOW_ROOT, cli: FLOW_CLI, env: envLimpo(), projetos: projects(), ...op });
}
export const lastLog = () => {
  try {
    const dir = join(FLOW_ROOT, "logs");
    return readdirSync(dir).filter((f) => f.endsWith(".log")).sort((a, b) => statSync(join(dir, b)).mtimeMs - statSync(join(dir, a)).mtimeMs).slice(0, 3)
      .map((f) => `${f}\n${readFileSync(join(dir, f), "utf8").trim().split("\n").slice(-6).join("\n")}`).join("\n\n");
  } catch { return ""; }
};

export const usage7d = () => run("node", [["scripts", "flow", "base.ts"].join("/"), "7"], process.cwd(), 60000).stdout.trim();

// Consumo local estimado por fornecedor; os limites oficiais só aparecem nos próprios clientes.
export type UsoLLM = { claude: { h5: number; d7: number }; codex: { h5: number; d7: number } };
export function usoLLMs(agora = Date.now()): UsoLLM {
  const out: UsoLLM = { claude: { h5: 0, d7: 0 }, codex: { h5: 0, d7: 0 } };
  const acumular = (ia: keyof UsoLLM, t: number, tokens: number) => {
    if (!Number.isFinite(t) || agora - t > 7 * 864e5 || t > agora) return;
    out[ia].d7 += tokens;
    if (agora - t <= 5 * 36e5) out[ia].h5 += tokens;
  };
  try {
    const ler = (dir: string, ia: keyof UsoLLM) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, e.name);
        if (e.isDirectory()) { ler(p, ia); continue; }
        if (!e.name.endsWith(".jsonl") || statSync(p).mtimeMs < agora - 7 * 864e5) continue;
        const vistos = new Set<string>();
        for (const l of readFileSync(p, "utf8").split("\n")) {
          try {
            const o = JSON.parse(l);
            if (ia === "claude") {
              const m = o.message, u = m?.usage;
              if (!u || !m.id || vistos.has(m.id)) continue;
              vistos.add(m.id);
              acumular(ia, Date.parse(o.timestamp), (u.input_tokens ?? 0) + (u.output_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0));
            }
          } catch { /* linha parcial */ }
        }
      }
    };
    ler(join(homedir(), ".claude/projects"), "claude");
  } catch { /* sem transcripts do Claude */ }
  try { // Cada sessão Codex mantém o total acumulado; calcular deltas por checkpoint.
    {
      const visitar = (dir: string) => {
        for (const e of readdirSync(dir, { withFileTypes: true })) {
          const p = join(dir, e.name);
          if (e.isDirectory()) { visitar(p); continue; }
          if (!e.name.endsWith(".jsonl") || statSync(p).mtimeMs < agora - 7 * 864e5) continue;
          let anterior = 0;
          for (const l of readFileSync(p, "utf8").split("\n")) try {
            const o = JSON.parse(l), v = o.payload?.info?.total_token_usage;
            if (!v) continue;
            const total = (v.input_tokens ?? 0) + (v.output_tokens ?? 0);
            if (total >= anterior) acumular("codex", Date.parse(o.timestamp), total - anterior);
            anterior = total;
          } catch { /* linha parcial */ }
        }
      };
      visitar(join(homedir(), ".codex/sessions"));
    }
  } catch { /* sem sessões do Codex */ }
  return out;
}

// Limite oficial do Codex: último rate_limits do transcript mais recente.
export type JanelaLimite = { usado: number; minutos: number; renovaEm: number };
export type LimiteCodex = { plano: string; janelas: JanelaLimite[]; em?: number } | null;
export function limiteCodex(dir = join(homedir(), ".codex/sessions")): LimiteCodex {
  let recente = "", mt = -1;
  const achar = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) { achar(p); continue; }
      if (!e.name.endsWith(".jsonl")) continue;
      const m = statSync(p).mtimeMs;
      if (m > mt) { mt = m; recente = p; }
    }
  };
  try { achar(dir); } catch { /* pode haver apenas o cache do flow */ }
  let rl: { primary?: Record<string, number> | null; secondary?: Record<string, number> | null; plan_type?: string } | null = null;
  let em = -1;
  if (recente) for (const l of readFileSync(recente, "utf8").split("\n")) try {
    const o = JSON.parse(l), r = o.payload?.rate_limits;
    const parsed = Date.parse(o.timestamp) / 1000;
    const t = Number.isFinite(parsed) ? parsed : mt / 1000;
    if (r?.primary && t >= em) { rl = r; em = Number.isFinite(t) ? t : mt / 1000; }
  } catch { /* linha parcial */ }
  if (!rl) return null;
  const janelas = [rl.primary, rl.secondary].flatMap((j) =>
    j && Number.isFinite(j.used_percent) ? [{ usado: j.used_percent, minutos: j.window_minutes, renovaEm: j.resets_at * 1000 }] : []);
  return janelas.length ? { plano: rl.plan_type ?? "", janelas, em: em * 1000 } : null;
}

export type LimiteClaude = { estado: "ok"; idadeMs: number; janelas: { chave: "five_hour" | "seven_day"; usado: number; renovaEm: number }[] }
  | { estado: "ausente" | "sem-leitura"; idadeMs?: number; janelas: [] };
export function limiteClaude(arquivo = join(homedir(), ".cache/jarvis-flow/claude-limites.json"), agora = Date.now()): LimiteClaude {
  let dado: { em?: number; rate_limits?: { five_hour?: { used_percentage?: number; resets_at?: number } | null; seven_day?: { used_percentage?: number; resets_at?: number } | null } | null };
  try { dado = JSON.parse(readFileSync(arquivo, "utf8")); }
  catch { return { estado: "ausente", janelas: [] }; }
  const idadeMs = typeof dado.em === "number" ? Math.max(0, agora - dado.em * 1000) : undefined;
  if (idadeMs === undefined || idadeMs > 3600_000) return { estado: "sem-leitura", idadeMs, janelas: [] };
  if (!dado.rate_limits) return { estado: "sem-leitura", idadeMs, janelas: [] };
  const janelas = (["five_hour", "seven_day"] as const).flatMap((chave) => {
    const j = dado.rate_limits?.[chave];
    return j && Number.isFinite(j.used_percentage) && Number.isFinite(j.resets_at) && j.resets_at! * 1000 >= agora
      ? [{ chave, usado: j.used_percentage!, renovaEm: j.resets_at! * 1000 }] : [];
  });
  return janelas.length ? { estado: "ok", idadeMs, janelas } : { estado: "sem-leitura", idadeMs, janelas: [] };
}

// Linha de uso do hook SessionStart (scripts/flow/uso-hook.ts). Lê o JSON cru do statusline, sem o corte de 1 h do limiteClaude:
// no começo da sessão o número costuma ter horas, e velho com aviso vale mais que nada.
type JanelaCrua = { used_percentage?: number; resets_at?: number } | null | undefined;
export function linhaUso(claude: { em?: number; rate_limits?: { five_hour?: JanelaCrua; seven_day?: JanelaCrua } | null } | null, codex: LimiteCodex, agora = Date.now(), gemini?: { em: number; grupos: { nome: string; restantePct: number; renovaEm: number }[] } | null) {
  const quando = (ms: number) => new Date(ms).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  let alto = false;
  const item = (nome: string, pct: number | undefined, renovaEm: number | undefined, teto: number) => {
    if (pct === undefined || renovaEm === undefined) return `${nome} sem leitura`;
    if (renovaEm <= agora) return `${nome} renovou (antes ${Math.round(pct)}%)`;
    if (pct >= teto) alto = true;
    return `${nome} ${Math.round(pct)}% (renova ${quando(renovaEm)})`;
  };
  const partes: string[] = [];
  if (claude?.rate_limits) {
    const h = Math.round((agora - (claude.em ?? 0) * 1000) / 3600_000);
    const c5 = claude.rate_limits.five_hour, c7 = claude.rate_limits.seven_day;
    partes.push(`Claude ${item("5h", c5?.used_percentage, c5?.resets_at && c5.resets_at * 1000, 80)} · ${item("7d", c7?.used_percentage, c7?.resets_at && c7.resets_at * 1000, 90)}${h >= 1 ? ` [leitura de há ${h} h]` : ""}`);
  } else partes.push("Claude sem leitura (abra o statusline ou rode /usage)");
  if (codex) partes.push(`Codex ${codex.janelas.map((j) => item(j.minutos >= 1440 ? `${Math.round(j.minutos / 1440)}d` : `${Math.round(j.minutos / 60)}h`, j.usado, j.renovaEm, j.minutos >= 1440 ? 90 : 80)).join(" · ")}`);
  const g = gemini?.grupos.find((x) => x.nome === "Gemini");
  if (!g) partes.push("Gemini sem leitura");
  else {
    const idade = Math.floor((agora - (gemini?.em ?? agora)) / 60_000);
    partes.push(`Gemini 7d ${Math.round(100 - g.restantePct)}% (renova ${quando(g.renovaEm)})${idade > 10 ? ` [leitura de há ${idade} min]` : ""}`);
    if (100 - g.restantePct >= 90) alto = true;
  }
  return { linha: partes.join(" | "), alto };
}

export function activeAgents(): { name: string; cwd: string; state: string }[] {
  try {
    return JSON.parse(run("claude", ["agents", "--json"], undefined, 8000).stdout)
      .filter((a: { cwd: string; status?: string }) => !a.cwd.includes("observer-sessions") && a.status !== "idle")
      .map((a: { name?: string; cwd: string; status?: string }) => ({ name: a.name ?? "(sem nome)", cwd: a.cwd, state: a.status ?? "" }));
  } catch { return []; }
}

// Aprovar/recusar/parar reaproveitam a CLI: uma só regra (SHA, gate, rebase) em scripts/flow/flow.ts.
export async function flowCli(...args: string[]): Promise<string> {
  const aprovar = args[0] === "aprovar";
  return new Promise((resolve) => {
    const f = spawn("node", [FLOW_CLI, ...args, ...(aprovar ? ["--sem-espera"] : [])],
      { cwd: process.cwd(), env: envLimpo(), ...(aprovar ? {} : { timeout: 120000 }) });
    let stdout = "", stderr = "";
    const concluir = () => resolve((stdout + stderr).trim().split("\n").slice(-3).join("\n"));
    f.stdout.setEncoding("utf8").on("data", (texto: string) => { stdout += texto; });
    f.stderr.setEncoding("utf8").on("data", (texto: string) => { stderr += texto; });
    f.on("close", concluir);
    f.on("error", (erro) => { stderr += erro.message; concluir(); });
  });
}
export function stopAll() {
  run("pkill", ["-f", "node scripts/flow/flow.ts"]);
  run("sh", ["-c", `rm -f ${FLOW_ROOT}/rodando-*`]);
}
