import { linkify } from "@/lib/linkify";

// Texto com URLs: só http/https viram link; o resto é texto do React (nunca HTML do remetente).
export function Linked({ text }: { text: string }) {
  return <>{linkify(text).map((p, i) => p.href
    ? <a key={i} href={p.href} target="_blank" rel="noopener noreferrer nofollow" className="text-ink underline decoration-line underline-offset-2 hover:decoration-ink break-all">{p.text}</a>
    : <span key={i}>{p.text}</span>)}</>;
}
