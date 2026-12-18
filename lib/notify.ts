// Avisos de "algo novo": notificação no PC (notify-send) e no celular (ntfy, se NTFY_TOPIC estiver no .env.local).
// No celular: instalar o app ntfy e assinar o mesmo tópico (use um nome longo e imprevisível; quem sabe o nome lê os avisos).
import { avisar } from "./avisos.ts";

export async function notify(title: string, body = "") {
  // Grava na central de avisos (que também dispara o notify-send do PC).
  if (!avisar({ tipo: "geral", titulo: title, texto: body || undefined })) return;
  const topic = process.env.NTFY_TOPIC;
  if (!topic) return;
  const server = (process.env.NTFY_SERVER || "https://ntfy.sh").replace(/\/$/, "");
  try {
    await fetch(`${server}/${encodeURIComponent(topic)}`, {
      method: "POST",
      // Cabeçalhos só aceitam latin1; o título vai codificado (RFC 2047) para manter acentos.
      headers: { Title: `=?UTF-8?B?${Buffer.from(title).toString("base64")}?=` },
      body,
      signal: AbortSignal.timeout(10_000),
    });
  } catch (e) {
    console.error("[notify] falhou:", (e as Error).message);
  }
}

// Avisa só do que ainda não foi visto. A 1ª chamada de cada chave apenas memoriza (não avisa o que já existia).
const seen = new Map<string, Set<string>>();
export function newItems<T>(key: string, items: T[], id: (t: T) => string): T[] {
  const prev = seen.get(key);
  seen.set(key, new Set(items.map(id)));
  return prev ? items.filter((i) => !prev.has(id(i))) : [];
}
