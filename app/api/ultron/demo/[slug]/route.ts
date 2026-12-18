import { readFileSync } from "node:fs";
import { politicaEnquadramento } from "../../../../../lib/enquadramento.ts";
import { resolverDemo } from "../../../../../lib/ultron-demos.ts";

export const runtime = "nodejs";

const MIME: Record<string, string> = { "index.html": "text/html; charset=utf-8", "logo.png": "image/png", "logo.svg": "image/svg+xml", "logo.webp": "image/webp" };

export async function GET(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const arquivo = new URL(request.url).searchParams.get("arquivo") ?? "index.html";
  const headers = {
    "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": `${politicaEnquadramento()}; sandbox allow-scripts`,
  };
  try {
    const caminho = resolverDemo(slug, arquivo);
    if (!caminho) return new Response("Não encontrado.", { status: 404, headers });
    const conteudo = readFileSync(caminho);
    // Só HTML e logos nesta fatia. Outros assets locais não são servidos.
    // Embute o logo: o sandbox tem origem opaca, que pode omitir o cookie PIN
    // nas subrequisições. A rota do arquivo avulso continua protegida pelo proxy.
    const html = arquivo === "index.html" ? conteudo.toString("utf8").replace(
      /(["'(])(?:\.\/)?(logo\.(?:png|svg|webp))(?=["')])/g,
      (trecho, abertura: string, logo: string) => {
        const caminhoLogo = resolverDemo(slug, logo);
        return caminhoLogo ? `${abertura}data:${MIME[logo]};base64,${readFileSync(caminhoLogo).toString("base64")}` : trecho;
      },
    ) : null;
    return new Response(html ?? new Uint8Array(conteudo), { headers: { ...headers, "Content-Type": MIME[arquivo] } });
  } catch {
    return new Response("Não encontrado.", { status: 404, headers });
  }
}
