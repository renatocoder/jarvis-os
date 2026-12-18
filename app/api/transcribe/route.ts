import { lerBytesLimitados } from "@/lib/chat-limits.ts";
import { transcribe } from "@/lib/whisper.ts";

const MAX = 16000 * 4 * 120; // 2 min de PCM 16 kHz em float32

// Corpo: PCM mono 16 kHz em float32 (o navegador grava e converte). Responde { text }.
export async function POST(req: Request) {
  const grande = { error: "áudio inválido ou maior que 2 min" };
  if (Number(req.headers.get("content-length")) > MAX) return Response.json(grande, { status: 413 });
  if (!req.body) return Response.json(grande, { status: 400 });
  const lido = await lerBytesLimitados(req.body, MAX);
  if (!lido.ok) return Response.json(grande, { status: 413 });
  if (!lido.bytes.byteLength || lido.bytes.byteLength % 4) return Response.json(grande, { status: 400 });
  try {
    const buf = lido.bytes.buffer.slice(lido.bytes.byteOffset, lido.bytes.byteOffset + lido.bytes.byteLength) as ArrayBuffer;
    return Response.json({ text: await transcribe(new Float32Array(buf)) });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
