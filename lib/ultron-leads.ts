import { ErroUltron } from "./ultron.ts";

export const TIPOS = ["enviada", "respondeu", "follow_up", "parar"] as const;
export type TipoEvento = typeof TIPOS[number];
export type EventoLead = { tipo: TipoEvento; em: string; nota?: string };
export const ETAPAS_LEAD = ["gerada", "contatada", "respondeu", "demo vista", "venda"] as const;
export type StatusLead = typeof ETAPAS_LEAD[number];
export type Lead = { slug: string; status: StatusLead; em: string; eventos: EventoLead[]; reqIds?: string[] };

export function validarSlug(slug: unknown): string {
  if (typeof slug !== "string" || !/^[a-z0-9-]{1,64}$/.test(slug)) throw new ErroUltron("Slug inválido.");
  return slug;
}

export function validarReqId(reqId: unknown): string | undefined {
  if (reqId === undefined) return undefined;
  if (typeof reqId !== "string" || !/^[\w-]{1,64}$/.test(reqId)) throw new ErroUltron("Identificador inválido.");
  return reqId;
}

function instante(em: unknown): string {
  const partes = typeof em === "string" && /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,3}))?(?:Z|\+00:00)$/.exec(em);
  if (!partes) throw new ErroUltron("Informe uma data ISO 8601 UTC válida.");
  const normalizado = `${partes[1]}.${(partes[2] ?? "").padEnd(3, "0")}Z`;
  const ms = Date.parse(normalizado);
  if (!Number.isFinite(ms) || new Date(ms).toISOString() !== normalizado) throw new ErroUltron("Informe uma data ISO 8601 UTC válida.");
  return normalizado;
}

export function validarEvento(entrada: unknown): EventoLead {
  if (!entrada || typeof entrada !== "object" || Array.isArray(entrada)) throw new ErroUltron("Evento inválido.");
  const e = entrada as Record<string, unknown>;
  if (Object.keys(e).some((chave) => !["tipo", "em", "nota"].includes(chave))) throw new ErroUltron("Campo de evento não permitido.");
  if (!TIPOS.includes(e.tipo as TipoEvento)) throw new ErroUltron("Tipo de evento inválido.");
  const em = instante(e.em);
  if (!Object.hasOwn(e, "nota")) return { tipo: e.tipo as TipoEvento, em };
  if (typeof e.nota !== "string" || e.nota.length > 280 || [...e.nota].some((c) => c.charCodeAt(0) < 32 || (c.charCodeAt(0) >= 127 && c.charCodeAt(0) <= 159))) {
    throw new ErroUltron("A nota deve ter até 280 caracteres, sem caracteres de controle.");
  }
  return { tipo: e.tipo as TipoEvento, em, nota: e.nota.trim() };
}

const ordenar = (eventos: readonly EventoLead[]) => eventos.map(validarEvento).sort((a, b) => a.em.localeCompare(b.em));

export function calcularStatus(eventos: readonly EventoLead[]): TipoEvento | "sem contato" {
  const ordenados = ordenar(eventos);
  const parada = ordenados.findIndex((evento) => evento.tipo === "parar");
  if (parada >= 0 && parada < ordenados.length - 1) throw new ErroUltron("O contato com este lead já foi encerrado.");
  return ordenados.at(-1)?.tipo ?? "sem contato";
}

export function migrar(itens: unknown): Lead[] {
  if (!Array.isArray(itens)) throw new ErroUltron("Não foi possível ler os estados dos leads.");
  const slugs = new Set<string>();
  return itens.map((item: unknown) => {
    if (!item || typeof item !== "object" || Array.isArray(item)) throw new ErroUltron("Estado de lead inválido.");
    const lead = item as Record<string, unknown>;
    const slug = validarSlug(lead.slug);
    if (slugs.has(slug) || !ETAPAS_LEAD.includes(lead.status as StatusLead)) throw new ErroUltron("Estado de lead inválido.");
    slugs.add(slug);
    const em = instante(lead.em);
    if (Object.hasOwn(lead, "eventos") && !Array.isArray(lead.eventos)) throw new ErroUltron("Histórico de lead inválido.");
    const eventos = ordenar((lead.eventos ?? []) as EventoLead[]);
    calcularStatus(eventos);
    if (Object.hasOwn(lead, "reqIds") && (!Array.isArray(lead.reqIds) || lead.reqIds.some((id) => typeof id !== "string" || validarReqId(id) === undefined))) throw new ErroUltron("Identificadores de lead inválidos.");
    // Só os campos conhecidos atravessam a migração e a gravação.
    return { slug, status: lead.status as StatusLead, em, eventos: eventos.slice(-200),
      ...(lead.reqIds === undefined ? {} : { reqIds: [...new Set(lead.reqIds as string[])].slice(-20) }) };
  });
}

export function registrarEvento(leads: readonly Lead[], slug: string, entrada: unknown, reqId?: string) {
  validarSlug(slug);
  const evento = validarEvento(entrada), id = validarReqId(reqId);
  const proximos = migrar(leads);
  const indice = proximos.findIndex((lead) => lead.slug === slug);
  const anterior: Lead = proximos[indice] ?? { slug, status: "gerada", em: evento.em, eventos: [] };
  if (id && anterior.reqIds?.includes(id)) return { leads: proximos, repetido: true };
  if (calcularStatus(anterior.eventos) === "parar") throw new ErroUltron("O contato com este lead já foi encerrado.");
  const eventos = ordenar([...anterior.eventos, evento]);
  calcularStatus(eventos);
  const lead: Lead = { ...anterior, eventos: eventos.slice(-200),
    ...(id ? { reqIds: [...(anterior.reqIds ?? []), id].slice(-20) } : {}) };
  if (indice < 0) proximos.push(lead);
  else proximos[indice] = lead;
  return { leads: proximos, repetido: false };
}
