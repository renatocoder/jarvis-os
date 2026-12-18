import { timingSafeEqual } from "node:crypto";
import { ingest } from "@/lib/health.ts";
import { ensureDay } from "@/lib/saude.ts";

// Recebe o app HC Webhook do celular (Health Connect → sono, coração, passos, treinos, peso).
// Só com o cabeçalho x-api-key = JARVIS_HEALTH_KEY (.env.local); o proxy.ts já limita a 127.0.0.1 e ao Tailscale.
const MAX = 5 * 1024 * 1024;

const allowed = (got: string | null) => {
  const key = process.env.JARVIS_HEALTH_KEY ?? "";
  if (!key || !got) return false;
  const a = Buffer.from(got), b = Buffer.from(key);
  return a.length === b.length && timingSafeEqual(a, b);
};

export async function POST(req: Request) {
  if (!allowed(req.headers.get("x-api-key"))) return Response.json({ error: "chave inválida" }, { status: 401 });
  // Recusa antes de ler quando o tamanho declarado já passa; confere de novo em bytes depois de ler.
  if (Number(req.headers.get("content-length") ?? 0) > MAX) return Response.json({ error: "envio grande demais" }, { status: 413 });
  const text = await req.text();
  if (Buffer.byteLength(text) > MAX) return Response.json({ error: "envio grande demais" }, { status: 413 });
  let payload: unknown;
  try { payload = JSON.parse(text); } catch { return Response.json({ error: "JSON inválido" }, { status: 400 }); }
  try {
    const { days, skipped } = ingest(payload, ensureDay);
    return Response.json({ ok: true, dias: days, ignorados: skipped });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 400 });
  }
}
