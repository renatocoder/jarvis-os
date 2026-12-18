import { appIcon } from "@/lib/appIcon";

// Ícones do manifesto (o Android pede 192 e 512).
export async function GET(_: Request, { params }: RouteContext<"/icons/[size]">) {
  const n = Number((await params).size);
  if (![192, 512].includes(n)) return new Response("tamanho inválido", { status: 404 });
  return appIcon(n);
}
