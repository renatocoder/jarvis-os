import { NextResponse } from "next/server";
import { removerSub, salvarSub, validarSub } from "@/lib/push.ts";
import { db } from "@/lib/db.ts";

export const dynamic = "force-dynamic";

export async function GET() { return NextResponse.json({ publicKey: process.env.VAPID_PUBLIC_KEY ?? "" }); }

export async function POST(req: Request) {
  const corpo = await req.json().catch(() => null);
  const sub = validarSub(corpo);
  if (!sub) return NextResponse.json({ ok: false, error: "corpo inválido" }, { status: 400 });
  try { salvarSub(sub, db); return NextResponse.json({ ok: true }); }
  catch { return NextResponse.json({ ok: false, error: "falha ao salvar no banco" }, { status: 500 }); }
}

export async function DELETE(req: Request) {
  const corpo = await req.json().catch(() => null) as { endpoint?: unknown } | null;
  if (typeof corpo?.endpoint !== "string" || corpo.endpoint.length > 2048) return NextResponse.json({ ok: false, error: "corpo inválido" }, { status: 400 });
  try { if (new URL(corpo.endpoint).protocol !== "https:") return NextResponse.json({ ok: false, error: "corpo inválido" }, { status: 400 }); }
  catch { return NextResponse.json({ ok: false, error: "corpo inválido" }, { status: 400 }); }
  try { removerSub(corpo.endpoint, db); return NextResponse.json({ ok: true }); }
  catch { return NextResponse.json({ ok: false, error: "falha ao remover do banco" }, { status: 500 }); }
}
