import type { Metadata, Viewport } from "next";
import Casca from "@/components/Casca";
import "./globals.css";

export const metadata: Metadata = { title: "Jarvis", description: "Painel pessoal" };
// themeColor vira <meta content>, que não resolve var(): literais = --c-bg dos dois temas (DESIGN.md, "Exceções de hex").
export const viewport: Viewport = { viewportFit: "cover", themeColor: [
  { media: "(prefers-color-scheme: dark)", color: "#05070B" },
  { media: "(prefers-color-scheme: light)", color: "#F2F4F7" },
] };

// Privacidade contra quem olha a tela, não segurança: o valor continua no HTML.
const VALORES = `try{document.documentElement.dataset.valores=localStorage.getItem("jarvis_valores")==="visiveis"?"visiveis":"ocultos"}catch(e){document.documentElement.dataset.valores="ocultos"}`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="pt-BR" className="h-full antialiased" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: VALORES }} />
      </head>
      <body className="flex min-h-full flex-col md:flex-row">
        <a href="#conteudo" className="fixed left-4 top-4 z-[60] -translate-y-20 rounded-lg bg-ink px-4 py-2 text-sm font-medium text-bg shadow-lg transition-transform focus:translate-y-0">
          Pular para o conteúdo
        </a>
        <Casca>{children}</Casca>
      </body>
    </html>
  );
}
