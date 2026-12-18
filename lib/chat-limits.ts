// Limites e validação do corpo de POST /api/chat. Sem React nem Next: testável direto.

export const MAX_BODY_BYTES = 16 * 1024 * 1024;
export const MAX_MESSAGES = 40;
export const MAX_CONTENT_CHARS = 8_000;
export const MAX_IMAGES = 2;
export const MAX_IMAGE_CHARS = 6 * 1024 * 1024; // base64

export type ChatMsg = { role: "user" | "assistant"; content: string; images?: string[] };

type Falha = { ok: false; status: 400 | 413; erro: string };

// Lê o corpo em fluxo e para (cancelando) assim que passa de `max` bytes, sem guardar o pedaço que estourou.
export async function lerCorpoLimitado(
  stream: ReadableStream<Uint8Array>,
  max: number,
): Promise<{ ok: true; texto: string } | { ok: false; status: 413; erro: string }> {
  const lido = await lerBytesLimitados(stream, max);
  return lido.ok ? { ok: true, texto: new TextDecoder().decode(lido.bytes) } : lido;
}

export async function lerBytesLimitados(
  stream: ReadableStream<Uint8Array>,
  max: number,
): Promise<{ ok: true; bytes: Uint8Array } | { ok: false; status: 413; erro: string }> {
  const reader = stream.getReader();
  const partes: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel().catch(() => {});
      return { ok: false, status: 413, erro: "Pedido grande demais." };
    }
    partes.push(value);
  }
  const todo = new Uint8Array(total);
  let pos = 0;
  for (const p of partes) { todo.set(p, pos); pos += p.byteLength; }
  return { ok: true, bytes: todo };
}

// Corpo de uma requisição: confere Content-Length, lê em fluxo com teto e exige um objeto JSON (não null, lista nem texto).
export async function lerJsonObjeto(
  req: Request,
  max = 16 * 1024,
): Promise<{ ok: true; json: Record<string, unknown> } | { ok: false; status: 400 | 413; erro: string }> {
  if (Number(req.headers.get("content-length")) > max) return { ok: false, status: 413, erro: "Pedido grande demais." };
  if (!req.body) return { ok: false, status: 400, erro: "json inválido" };
  const lido = await lerCorpoLimitado(req.body, max);
  if (!lido.ok) return lido;
  try {
    const json: unknown = JSON.parse(lido.texto);
    if (!json || typeof json !== "object" || Array.isArray(json)) return { ok: false, status: 400, erro: "json inválido" };
    return { ok: true, json: json as Record<string, unknown> };
  } catch { return { ok: false, status: 400, erro: "json inválido" }; }
}

export function validateChat(json: unknown): { ok: true; messages: ChatMsg[] } | Falha {
  const invalido: Falha = { ok: false, status: 400, erro: "Pedido inválido." };
  const messages = (json as { messages?: unknown } | null)?.messages;
  if (!Array.isArray(messages) || !messages.length) return invalido;
  if (messages.length > MAX_MESSAGES) return { ok: false, status: 400, erro: `Mensagens demais (máximo ${MAX_MESSAGES}).` };
  const lista = messages as Record<string, unknown>[];
  // Só a última mensagem do usuário tem limite duro; o histórico reenviado é truncado depois de validar.
  let ultimaUser = -1;
  for (let i = lista.length - 1; i >= 0; i--) {
    if (lista[i]?.role === "user") { ultimaUser = i; break; }
  }
  for (let i = 0; i < lista.length; i++) {
    const m = lista[i];
    if (!m || typeof m !== "object") return invalido;
    if (m.role !== "user" && m.role !== "assistant") return invalido;
    if (typeof m.content !== "string") return invalido;
    if (i === ultimaUser && m.content.length > MAX_CONTENT_CHARS) return { ok: false, status: 413, erro: `Mensagem grande demais (máximo ${MAX_CONTENT_CHARS} caracteres).` };
    if (m.images === undefined) continue;
    if (!Array.isArray(m.images) || m.images.some((i) => typeof i !== "string")) return invalido;
    if (m.images.length > MAX_IMAGES) return { ok: false, status: 400, erro: `Imagens demais (máximo ${MAX_IMAGES}).` };
    if (m.images.some((i: string) => i.length > MAX_IMAGE_CHARS)) return { ok: false, status: 413, erro: "Imagem grande demais." };
  }
  const truncadas = (messages as ChatMsg[]).map((m) =>
    m.content.length > MAX_CONTENT_CHARS ? { ...m, content: m.content.slice(0, MAX_CONTENT_CHARS) } : m,
  );
  return { ok: true, messages: truncadas };
}
