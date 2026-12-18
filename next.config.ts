import type { NextConfig } from "next";
import { politicaEnquadramento } from "./lib/enquadramento.ts";

// App local e 100% dinâmico (lê o SQLite a cada request): sem cacheComponents/prerender.
const nextConfig: NextConfig = {
  devIndicators: false,
  // Playwright abre o Chromium do PC (login do Espaço Aluno): fica fora do bundle.
  serverExternalPackages: ["playwright-core"],
  headers: async () => [
    {
      source: "/:path*",
      headers: [{ key: "Content-Security-Policy", value: politicaEnquadramento() }],
    },
    // O Next prioriza o cabeçalho da configuração sobre o da rota.
    {
      source: "/api/ultron/demo/:slug",
      headers: [{ key: "Content-Security-Policy", value: `${politicaEnquadramento()}; sandbox allow-scripts` }],
    },
  ],
  // Endereços de antes do Jarvis ter áreas.
  redirects: async () => ["extrato", "cartoes", "investimentos"].map((p) => ({
    source: `/${p}`, destination: `/financeiro/${p}`, permanent: true,
  })), // o selo "N" do Next cobria o botão de sincronizar
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
