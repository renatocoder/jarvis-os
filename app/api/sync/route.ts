import { remoteUpdatedAt, sync } from "@/lib/sync.ts";

// GET: só a hora em que a Pluggy buscou no banco (barato, usado no polling do botão).
export async function GET() {
  try {
    return Response.json({ bankUpdatedAt: await remoteUpdatedAt() });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}

export async function POST() {
  try {
    return Response.json(await sync());
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
