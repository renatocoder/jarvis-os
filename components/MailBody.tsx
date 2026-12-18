import { richText, senderName, type Full } from "@/lib/gmail";
import { Linked } from "./Linked";
import { Linha } from "./ui";

const TZ = "America/Sao_Paulo";

// Bolinha com a inicial do remetente (sem foto: nada de pixel de rastreio).
export const Avatar = ({ from, className = "size-9" }: { from: string; className?: string }) => (
  <span aria-hidden className={`grid shrink-0 place-items-center rounded-full bg-raised text-sm font-medium uppercase text-muted ${className}`}>
    {(senderName(from).match(/[\p{L}\p{N}]/u)?.[0] ?? "?")}
  </span>
);

export { Linked };

// Corpo em blocos: parágrafos, citação e assinatura recolhidas (<details>, sem JS).
export function Body({ text }: { text: string }) {
  return (
    <div className="max-w-[38rem] space-y-4 text-base leading-relaxed text-fg [overflow-wrap:anywhere]">
      {richText(text).map((b, i) => b.kind === "p"
        ? <p key={i} className="whitespace-pre-wrap break-words"><Linked text={b.text} /></p>
        : (
          <details key={i}>
            <summary className="btn-ghost hit inline-flex min-h-[var(--hit)] items-center cursor-pointer select-none px-2 text-xs">
              {b.kind === "quote" ? "⋯ mensagem citada" : "⋯ assinatura"}
            </summary>
            <div className="mt-2 whitespace-pre-wrap break-words border-l-2 border-line pl-3 text-sm text-muted"><Linked text={b.text} /></div>
          </details>
        ))}
    </div>
  );
}

const fmt = (iso: string, o: Intl.DateTimeFormatOptions) => new Date(iso).toLocaleString("pt-BR", { timeZone: TZ, ...o });

// Uma mensagem da conversa. As antigas começam recolhidas numa linha (remetente + trecho + data).
export function Message({ m, open }: { m: Full; open: boolean }) {
  return (
    <Linha as="li" className="!block !py-4">
      <details open={open} className="group min-w-0">
        <summary className="grid min-h-[var(--hit)] cursor-pointer list-none grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-2 rounded-xl text-muted [&::-webkit-details-marker]:hidden">
          <span className="flex min-w-0 items-baseline gap-2">
            <span className="min-w-0 text-[0.9375rem] font-medium [overflow-wrap:anywhere]">{senderName(m.from)}</span>
            {m.unread && <span aria-label="não lida" className="size-1.5 shrink-0 rounded-full bg-fg" />}
          </span>
          <time dateTime={m.at} className="text-right text-xs tabular-nums">{fmt(m.at, { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })}</time>
          <span className="col-span-2 min-w-0 text-sm [overflow-wrap:anywhere]">
            <span className="block group-open:hidden">{m.snippet}</span>
            <span className="hidden group-open:block">{m.from.match(/<([^>]+)>/)?.[1] ?? m.from} · para {m.to || "mim"}</span>
          </span>
        </summary>
        <div className="mt-4"><Body text={m.body || m.snippet} /></div>
      </details>
    </Linha>
  );
}
