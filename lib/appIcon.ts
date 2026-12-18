import { ImageResponse } from "next/og.js";
import { createElement } from "react";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

// Ícone do Jarvis: o disco azul "J.A.R.V.I.S" de docs/design-desktop/icone/.
const PASTA = path.join(process.cwd(), "docs/design-desktop/icone");
const cache = new Map<number, Buffer>();

const png = (n: number): Buffer | null => {
  const guardado = cache.get(n);
  if (guardado) return guardado;
  const arquivo = path.join(PASTA, `jarvis-${n}.png`);
  if (!existsSync(arquivo)) return null;
  const bytes = readFileSync(arquivo);
  cache.set(n, bytes);
  return bytes;
};

let uri512: string | null = null;

export const appIcon = (size: number): Response => {
  const exato = png(size);
  if (exato) {
    return new Response(new Uint8Array(exato), {
      headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400" },
    });
  }
  uri512 ??= `data:image/png;base64,${png(512)!.toString("base64")}`;
  return new ImageResponse(createElement("img", { src: uri512, width: size, height: size }), {
    width: size,
    height: size,
  });
};
