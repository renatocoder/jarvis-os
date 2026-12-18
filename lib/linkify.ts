// Texto com URLs → partes; só http/https viram link (nunca javascript:, data: etc.).
// Módulo puro (sem node:fs) para poder ir ao bundle do cliente.
export type Part2 = { text: string; href?: string };
export function linkify(text: string): Part2[] {
  const out: Part2[] = [];
  let last = 0;
  for (const m of text.matchAll(/https?:\/\/[^\s<>"']+/gi)) {
    const url = m[0].replace(/[.,;:!?)\]]+$/, "");
    let ok = false;
    try { ok = ["http:", "https:"].includes(new URL(url).protocol); } catch { /* inválida: fica texto */ }
    if (!ok) continue;
    if (m.index! > last) out.push({ text: text.slice(last, m.index) });
    out.push({ text: url, href: url });
    last = m.index! + url.length;
  }
  if (last < text.length) out.push({ text: text.slice(last) });
  return out;
}
