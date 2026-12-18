// Fila do Flow: manda o próximo item de ~/.cache/jarvis-flow/fila.md quando há vaga (rodar a cada poucos minutos pelo timer).
// Item = linha "- [ ] pedido"; ao enviar vira "- [x] <id> pedido". O Flow escolhe o dev e recusa sozinho se não houver vaga/memória.
// ponytail: um item por execução e no máximo MAX tarefas vivas; sem prioridade além da ordem do arquivo.
// O fila.md é editado por outras mãos (Usuário, chat, outras tarefas): aqui só se grava a linha enviada, relendo o arquivo na hora.
import { spawn } from "node:child_process";
import { existsSync, readFileSync, openSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { gravarAreas, lerAreas, marcarEnviado, pedidoDaLinha, reservarArea, separarManual, trocarChaveAreas } from "./fila-arquivo.ts";
import { areasEmUso } from "./quadro.ts";

const FLOWDIR = import.meta.dirname;
const ROOT = join(homedir(), ".cache/jarvis-flow");
const ARQ = join(ROOT, "fila.md"); // fora do git: editar a fila não pode sujar o checkout (o flow recusa checkout sujo)
const MAX = Number(process.env.FLOW_FILA_MAX ?? 3);

const travasVivas = () => readdirSync(ROOT).filter((f) => f.startsWith("rodando-")).filter((f) => { try { process.kill(JSON.parse(readFileSync(join(ROOT, f), "utf8")).pid, 0); return true; } catch { return false; } });
const vivas = () => travasVivas().length;

if (existsSync(join(ROOT, "fila-pausada"))) process.exit(0); // pausa pedida no Controle do desktop
const linhas = readFileSync(ARQ, "utf8").split("\n");
// Área: "- [ ] [voz] pedido". Duas tarefas da mesma área não rodam juntas (mexem nos mesmos arquivos e quebrariam uma à outra no rebase).
// Ocupação: o quadro (tarefas vivas) e, de reserva, o fila-areas.json (inclui as chaves "pendente-<ts>" de envios ainda em curso).
const AREAS = join(ROOT, "fila-areas.json");
const vivasTid = new Set(travasVivas().map((f) => f.replace(/^rodando-(claude|codex)-/, "")));
const ocupadas = (mapa: Record<string, string>) => {
  const emUso = areasEmUso(ROOT);
  for (const [chave, a] of Object.entries(mapa)) {
    const pendente = /^pendente-(\d+)$/.exec(chave);
    if (pendente ? Date.now() - Number(pendente[1]) < 120000 : vivasTid.has(chave)) emUso.add(a);
  }
  return emUso;
};
const emUso = ocupadas(lerAreas(AREAS));
const areaDe = (l: string) => /^- \[ \] \[([\wÀ-ú-]+)\] /.exec(l)?.[1] ?? "";
// item de área ocupada fica onde está; o próximo de outra área passa na frente
const i = linhas.findIndex((l) => l.startsWith("- [ ] ") && !(areaDe(l) && emUso.has(areaDe(l))));
if (i < 0) process.exit(0);
if (vivas() >= MAX) process.exit(0);
const original = linhas[i];
const { manual, pedido } = separarManual(pedidoDaLinha(original));
const area = areaDe(original);
const log = join(ROOT, "logs", `fila-${Date.now()}.log`);
const fd = openSync(log, "a");
// a área precisa estar gravada ANTES do flow existir, senão outra rodada da fila manda um item da mesma área
const provisoria = `pendente-${Date.now()}`;
if (area && !reservarArea(AREAS, provisoria, area, (mapa) => ocupadas(mapa).has(area))) process.exit(0); // outra rodada pegou a área
// etiqueta que é projeto do catálogo (ex. [webapp]) roda nesse projeto; as demais são só áreas do jarvis
const projetoDaFila = (() => { try { return Object.hasOwn(JSON.parse(readFileSync(join(FLOWDIR, "projetos.json"), "utf8")), area) ? area : ""; } catch { return ""; } })();
const p = spawn("node", [join(FLOWDIR, "flow.ts"), ...(projetoDaFila ? ["--projeto", projetoDaFila] : []), ...(manual ? ["--manual"] : []), pedido], { cwd: join(FLOWDIR, "../.."), detached: true, stdio: ["ignore", fd, fd], env: { ...process.env, FLOW_AREA: area } });
p.unref();
// se o flow recusar (sem vaga, memória, checkout sujo), sai em segundos com código != 0 e o item fica na fila
const saiu = await new Promise<number | null>((ok) => { p.on("exit", (c) => ok(c)); setTimeout(() => ok(null), 20000); });
if (saiu !== null && saiu !== 0) {
  if (area) gravarAreas(AREAS, provisoria, null);
  console.log(`fila: flow recusou (${saiu}), tento de novo depois`); process.exit(0);
}
const tid = /t\d{10}-[0-9a-f]{8}/.exec(readFileSync(log, "utf8"))?.[0] ?? "enviado";
if (area) { if (tid === "enviado") gravarAreas(AREAS, provisoria, null); else trocarChaveAreas(AREAS, provisoria, tid); }
marcarEnviado(ARQ, original, tid); // só a linha enviada, com o arquivo relido agora
console.log(`fila: ${tid} ${pedido.slice(0, 80)}`);
