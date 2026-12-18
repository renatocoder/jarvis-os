import type { MetadataRoute } from "next";

// Faz o Jarvis instalável no celular (precisa de HTTPS: Tailscale com HTTPS ligado).
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Jarvis",
    short_name: "Jarvis",
    description: "Assistente pessoal local-first",
    start_url: "/",
    display: "standalone",
    // Manifesto é JSON puro: não resolve var(); literais = --c-bg do tema claro (DESIGN.md, "Exceções de hex").
    background_color: "#F5EFE3",
    theme_color: "#F5EFE3",
    lang: "pt-BR",
    icons: [
      { src: "/icons/192", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/512", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/512", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
