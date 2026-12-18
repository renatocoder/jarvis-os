import type { Action } from "../acoes.ts";

// Ao mudar esta tabela, atualize também FUSOS em voz/comandos.py (paridade testada em voz/test_logica.py).
export const FUSOS: Record<string, { nome: string; tz: string }> = {
  "japao": { nome: "Tóquio", tz: "Asia/Tokyo" },
  "toquio": { nome: "Tóquio", tz: "Asia/Tokyo" },
  "lisboa": { nome: "Lisboa", tz: "Europe/Lisbon" },
  "portugal": { nome: "Lisboa", tz: "Europe/Lisbon" },
  "nova york": { nome: "Nova York", tz: "America/New_York" },
  "nova iorque": { nome: "Nova York", tz: "America/New_York" },
  "los angeles": { nome: "Los Angeles", tz: "America/Los_Angeles" },
  "chicago": { nome: "Chicago", tz: "America/Chicago" },
  "toronto": { nome: "Toronto", tz: "America/Toronto" },
  "cidade do mexico": { nome: "Cidade do México", tz: "America/Mexico_City" },
  "mexico": { nome: "Cidade do México", tz: "America/Mexico_City" },
  "buenos aires": { nome: "Buenos Aires", tz: "America/Argentina/Buenos_Aires" },
  "argentina": { nome: "Buenos Aires", tz: "America/Argentina/Buenos_Aires" },
  "santiago": { nome: "Santiago", tz: "America/Santiago" },
  "chile": { nome: "Santiago", tz: "America/Santiago" },
  "londres": { nome: "Londres", tz: "Europe/London" },
  "inglaterra": { nome: "Londres", tz: "Europe/London" },
  "paris": { nome: "Paris", tz: "Europe/Paris" },
  "franca": { nome: "Paris", tz: "Europe/Paris" },
  "madri": { nome: "Madri", tz: "Europe/Madrid" },
  "espanha": { nome: "Madri", tz: "Europe/Madrid" },
  "roma": { nome: "Roma", tz: "Europe/Rome" },
  "italia": { nome: "Roma", tz: "Europe/Rome" },
  "berlim": { nome: "Berlim", tz: "Europe/Berlin" },
  "alemanha": { nome: "Berlim", tz: "Europe/Berlin" },
  "moscou": { nome: "Moscou", tz: "Europe/Moscow" },
  "russia": { nome: "Moscou", tz: "Europe/Moscow" },
  "dubai": { nome: "Dubai", tz: "Asia/Dubai" },
  "mumbai": { nome: "Mumbai", tz: "Asia/Kolkata" },
  "india": { nome: "Mumbai", tz: "Asia/Kolkata" },
  "pequim": { nome: "Pequim", tz: "Asia/Shanghai" },
  "china": { nome: "Pequim", tz: "Asia/Shanghai" },
  "seul": { nome: "Seul", tz: "Asia/Seoul" },
  "coreia": { nome: "Seul", tz: "Asia/Seoul" },
  "sydney": { nome: "Sydney", tz: "Australia/Sydney" },
  "australia": { nome: "Sydney", tz: "Australia/Sydney" },
};

const normalizar = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
  .replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
const limparTermo = (s: string) => s.replace(/(?:^|\s)(?:agora|hoje|ai|aqui|ja)(?:\s+(?:agora|hoje|ai|aqui|ja))*$/, "")
  .trim().replace(/^(?:(?:o|a|os|as)(?:\s+|$))+/, "").trim();

export function lugarDoPedido(pedido: string): { nome: string; tz: string } | { desconhecido: string } | null {
  const p = normalizar(pedido);
  if (!/\bque (?:horas?|dia)\b/.test(p)) return null;
  // O .* guloso seleciona a última preposição; "mexico" também é chave por causa de "Cidade do México".
  const termo = p.match(/^.*\b(?:em|no|na|de|do|da)\s+(.+)$/)?.[1];
  if (!termo) return null;
  const lugar = limparTermo(termo);
  if (Object.hasOwn(FUSOS, lugar)) return FUSOS[lugar];
  // Fora da tabela, só uma pergunta explícita de fuso ganha resposta de desconhecido.
  return lugar && /^(?:que horas sao|que dia e) (?:em|no|na) .+$/.test(p) ? { desconhecido: lugar } : null;
}

export function horaEm(tz: string, nome: string, agora = new Date()): string {
  const partes = new Intl.DateTimeFormat("pt-BR", {
    timeZone: tz, hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    weekday: "long", day: "numeric", month: "short",
  }).formatToParts(agora);
  const parte = (tipo: Intl.DateTimeFormatPartTypes) => partes.find((p) => p.type === tipo)?.value;
  return `Em ${nome} são ${parte("hour")}:${parte("minute")} de ${parte("weekday")}, ${parte("day")} de ${parte("month")}`;
}

export const hora_em: Action = {
  description: "Consulta a hora e o dia em uma cidade da tabela fixa de fusos, sem rede. Para compromissos, use o contexto da agenda.",
  properties: { lugar: { type: "string", description: "nome da cidade ou país da tabela de fusos" } },
  required: ["lugar"],
  check(a) {
    const lugar = typeof a.lugar === "string" ? limparTermo(normalizar(a.lugar)) : "";
    if (!Object.hasOwn(FUSOS, lugar)) throw new Error(`não sei o fuso de ${a.lugar ?? ""}, diga o nome de uma cidade grande`);
    return { lugar, ...FUSOS[lugar] };
  },
  preview: (a) => `Consultar hora em ${a.nome}`,
  run: (a) => horaEm(String(a.tz), String(a.nome)),
};
