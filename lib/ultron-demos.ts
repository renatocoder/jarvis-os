import { createHash, randomUUID } from "node:crypto";
import { lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, sep } from "node:path";
import { atualizarUltron, ErroUltron } from "./ultron.ts";
import { calcularStatus, ETAPAS_LEAD, migrar, registrarEvento, type EventoLead, type Lead, type StatusLead } from "./ultron-leads.ts";

export { ETAPAS_LEAD, type StatusLead } from "./ultron-leads.ts";

export const DIST_ULTRON = join(homedir(), "projetos", "ultron-lp", "dist");
const DADOS = join(process.cwd(), "data");
const SLUG = /^[a-z0-9-]{1,64}$/;
export type DemoUltron = { slug: string; nome: string; data: string; whatsapp: string; marca: Record<string, unknown> | null; status: StatusLead;
  eventos: EventoLead[]; statusContato: ReturnType<typeof calcularStatus> };

function statusValido(status: unknown): status is StatusLead {
  return ETAPAS_LEAD.includes(status as StatusLead);
}

function pastaDemo(slug: string, dist: string): string | null {
  if (!SLUG.test(slug)) return null;
  try {
    const pasta = join(dist, slug);
    const stat = lstatSync(pasta);
    if (stat.isSymbolicLink() || !stat.isDirectory()) return null;
    const raiz = realpathSync(dist);
    const real = realpathSync(pasta);
    return real.startsWith(raiz + sep) ? real : null;
  } catch { return null; }
}

function arquivoDemo(pasta: string, arquivo: string): string | null {
  try {
    const caminho = join(pasta, arquivo), stat = lstatSync(caminho);
    if (stat.isSymbolicLink() || !stat.isFile()) return null;
    const real = realpathSync(caminho);
    return real.startsWith(pasta + sep) ? real : null;
  } catch { return null; }
}

// Compartilhado com a rota: nenhuma decodificação ou caminho livre vindo da URL.
// Fica fora de route.ts porque o Next só aceita exports de handlers/configuração ali.
export function resolverDemo(slug: string, arquivo = "index.html", dist = DIST_ULTRON): string | null {
  if (!SLUG.test(slug) || !["index.html", "logo.png", "logo.svg", "logo.webp"].includes(arquivo)) return null;
  const pasta = pastaDemo(slug, dist);
  return pasta ? arquivoDemo(pasta, arquivo) : null;
}

export function lerLeads(dados: string): Lead[] {
  let texto: string;
  try { texto = readFileSync(join(dados, "ultron-leads.json"), "utf8"); }
  catch (erro) {
    if ((erro as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw new ErroUltron("Não foi possível ler os estados dos leads.");
  }
  try { return migrar(JSON.parse(texto)); }
  catch (erro) {
    if (erro instanceof ErroUltron) throw erro;
    throw new ErroUltron("Não foi possível ler os estados dos leads.");
  }
}

export function gravarLeads(dados: string, leads: readonly Lead[]) {
  const proximos = migrar(leads);
  mkdirSync(dados, { recursive: true });
  const destino = join(dados, "ultron-leads.json"), tmp = `${destino}.${randomUUID()}.tmp`;
  try {
    writeFileSync(tmp, JSON.stringify(proximos, null, 2) + "\n", { flag: "wx", mode: 0o600 });
    renameSync(tmp, destino);
  } finally { rmSync(tmp, { force: true }); }
}

export function registrarEventoLead(slug: string, evento: unknown, dist = DIST_ULTRON, dados = DADOS, reqId?: string) {
  if (!pastaDemo(slug, dist)) throw new ErroUltron("Demo não encontrada.");
  const resultado = registrarEvento(lerLeads(dados), slug, evento, reqId);
  if (!resultado.repetido) gravarLeads(dados, resultado.leads);
  const lead = resultado.leads.find((item) => item.slug === slug)!;
  return { ...lead, statusContato: calcularStatus(lead.eventos), repetido: resultado.repetido };
}

export function listarDemos(dist = DIST_ULTRON, dados = DADOS): DemoUltron[] {
  let entradas;
  try { entradas = readdirSync(dist, { withFileTypes: true }); }
  catch (erro) {
    if ((erro as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw erro;
  }
  const leads = new Map(lerLeads(dados).map((lead) => [lead.slug, lead]));
  return entradas.flatMap((entrada) => {
    if (!entrada.isDirectory() || entrada.isSymbolicLink()) return [];
    const slug = entrada.name, pasta = pastaDemo(slug, dist);
    if (!pasta) return [];
    const whatsapp = arquivoDemo(pasta, "whatsapp.txt"), marca = arquivoDemo(pasta, "marca.json");
    let marcaLida: DemoUltron["marca"] = null;
    if (marca) try {
      const valor: unknown = JSON.parse(readFileSync(marca, "utf8"));
      if (valor && typeof valor === "object" && !Array.isArray(valor)) marcaLida = valor as Record<string, unknown>;
    } catch { /* marca opcional, inclusive quando o JSON está incompleto */ }
    return [{ slug, nome: slug.split("-").map((s) => s.charAt(0).toUpperCase() + s.slice(1)).join(" "),
      data: lstatSync(pasta).mtime.toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" }),
      whatsapp: whatsapp ? readFileSync(whatsapp, "utf8") : "", marca: marcaLida, status: leads.get(slug)?.status ?? "gerada",
      eventos: leads.get(slug)?.eventos ?? [], statusContato: calcularStatus(leads.get(slug)?.eventos ?? []) }];
  }).sort((a, b) => b.data.localeCompare(a.data) || a.slug.localeCompare(b.slug));
}

export function marcarLead(slug: string, status: StatusLead, dist = DIST_ULTRON, dados = DADOS) {
  if (!statusValido(status)) throw new ErroUltron("Etapa inválida.");
  if (!pastaDemo(slug, dist)) throw new ErroUltron("Demo não encontrada.");
  const leads = lerLeads(dados), anterior = leads.find((lead) => lead.slug === slug);
  if (anterior?.status === status) return { ...anterior, repetido: true };
  const lead: Lead = { ...anterior, slug, status, em: new Date().toISOString(), eventos: anterior?.eventos ?? [] };
  const proximos = [...leads.filter((item) => item.slug !== slug), lead];
  gravarLeads(dados, proximos);
  return { ...lead, repetido: false };
}

export function contadoresDemos(demos: DemoUltron[]) {
  const chegou = (etapa: StatusLead) => demos.filter((demo) => ETAPAS_LEAD.indexOf(demo.status) >= ETAPAS_LEAD.indexOf(etapa)).length;
  return { demos: demos.length, contatados: chegou("contatada"), respostas: chegou("respondeu"), vendas: chegou("venda") };
}

export function sincronizarFunil(dist = DIST_ULTRON, dados = DADOS) {
  const contadores = contadoresDemos(listarDemos(dist, dados));
  const reqId = `demos-${createHash("sha256").update(JSON.stringify(contadores)).digest("hex").slice(0, 32)}`;
  return atualizarUltron(Object.entries(contadores).map(([campo, valor]) => ({ campo, valor, reqId })), { reconciliar: true });
}
