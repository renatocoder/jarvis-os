import Link from "next/link";
import { connection } from "next/server";
import { address, BOXES, inbox, senderName, thread, type Full, type Mail } from "@/lib/gmail";
import { googleCanMail, googleConnected, googleReady } from "@/lib/google";
import { Compose, MailTools } from "@/components/Email";
import { Message } from "@/components/MailBody";
import { MailRow } from "@/components/MailRow";
import { Card, Title } from "@/components/ui";
import { localDay } from "@/lib/format";

const TZ = "America/Sao_Paulo";
// Hoje mostra a hora; antes disso, dia/mês.
const when = (iso: string) => {
  const d = new Date(iso);
  return localDay(d) === localDay()
    ? d.toLocaleTimeString("pt-BR", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
    : d.toLocaleDateString("pt-BR", { timeZone: TZ, day: "2-digit", month: "2-digit" });
};
const TABS = [["principal", "Principal"], ["enviados", "Enviados"], ["estrelados", "Estrelados"], ["todos", "Todos"]] as const;
const primaryAction = "btn-primary";

// Email: caixa do Gmail em texto puro (HTML de email nunca é renderizado), conversa inteira, busca, ações e resposta rápida.
// Abrir uma conversa a marca como lida (escopo gmail.modify); o chat nunca altera nada.
export default async function Email({ searchParams }: PageProps<"/email">) {
  await connection();
  const sp = await searchParams;
  const str = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const t = str("t");
  const q = str("q").slice(0, 100);
  const box = str("box") in BOXES ? str("box") : "principal";
  const novo = str("novo") === "1";

  const gate = !googleReady()
    ? <>Falta a chave OAuth do Google no <code>.env.local</code> (passo a passo no HANDOFF).</>
    : !googleConnected() || !googleCanMail()
      ? <>Conecte o Google para ler, organizar e enviar email. Faça pelo PC; se o Google avisar “app não verificado”, escolha Avançado → continuar. Ative a Gmail API no projeto do Google Cloud.</>
      : null;

  let mails: Mail[] = [], convo: Full[] = [], error = "";
  if (!gate) {
    try {
      [mails, convo] = await Promise.all([inbox(box, q), t ? thread(t) : Promise.resolve([])]);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
  }
  const unread = mails.filter((m) => m.unread).length;
  const reading = convo.length > 0 || novo;
  const last = convo.at(-1);
  // Responde à última mensagem que não é minha (se a conversa só tem enviados, à última).
  const target = [...convo].reverse().find((m) => !m.sent) ?? last;
  const base = `/email?${new URLSearchParams({ ...(box !== "principal" ? { box } : {}), ...(q ? { q } : {}) })}`.replace(/\?$/, "");
  const link = (id: string) => `${base}${base.includes("?") ? "&" : "?"}t=${id}`;

  const current = last ? { id: last.threadId, starred: convo.some((m) => m.starred), unread: convo.some((m) => m.unread) } : null;
  const ids = mails.map((m) => m.threadId);

  return (
    <div className="container-leitura min-w-0 [overflow-wrap:anywhere] motion-reduce:[&_*]:!transition-none">
      <Title aside={!gate && !error && !q && box === "principal" && unread > 0 ? <span className="selo">{unread} não lida{unread > 1 ? "s" : ""}</span> : !gate && !error && q ? <span className="text-sm text-muted">Busca: {q}</span> : undefined}
        actions={!gate && !error && !reading && <Link href="/email?novo=1" className={primaryAction}>Novo email</Link>}>Email</Title>

      {gate && <Card className="space-y-4 text-fg">
        <h2 className="section">Seu Gmail no Jarvis</h2>
        <p className="leading-relaxed text-muted">{gate}</p>
        <a href="/api/google" className={primaryAction}>{googleConnected() ? "Reconectar o Google" : "Conectar o Google"}</a>
      </Card>}
      {error && <Card className="space-y-4 text-fg">
        <div role="alert" className="space-y-2">
          <h2 className="section">Não foi possível carregar o Gmail</h2>
          <p>Gmail: {error}</p>
          <p className="text-muted">Tente carregar a caixa novamente. Se o acesso expirou, reconecte o Google.</p>
        </div>
        <div className="flex flex-wrap gap-3">
          <a href="/api/google" className={primaryAction}>Reconectar o Google</a>
          <a href={t ? link(t) : novo ? "/email?novo=1" : base} className="btn-secondary">Tentar de novo</a>
        </div>
      </Card>}

      {!gate && !error && (reading ? (
        <section className="min-w-0 space-y-6">
          <Link href={base} className="btn-ghost hit">← Caixa de entrada</Link>
          {last && target ? (
            <div className="pilha">
              <Card className="space-y-6">
                <h2 className="text-2xl font-semibold leading-tight tracking-[-0.02em] text-ink">{last.subject}</h2>
                <MailTools ids={ids} base={base} current={current} />
              </Card>
              <ul aria-label="Mensagens da conversa" className="card lista-agrupada min-w-0 overflow-hidden [&_:focus-visible]:-outline-offset-2">
                {convo.map((m, i) => <Message key={m.id} m={m} open={i === convo.length - 1 || m.unread} />)}
              </ul>
              <Card className="space-y-4">
                <h2 className="section">Responder a {senderName(target.sent ? target.to : target.from)}</h2>
                <Compose submitClassName={primaryAction} reply={target.id} to={target.sent ? address(target.to.split(",")[0]) : address(target.from)} />
              </Card>
            </div>
          ) : (
            <>
              <Card className="space-y-6">
                <h2 className="text-2xl font-semibold tracking-[-0.02em] text-ink">Novo email</h2>
                <Compose submitClassName={primaryAction} />
              </Card>
              <MailTools ids={ids} base={base} current={null} />
            </>
          )}
        </section>
      ) : (
        <>
          <div className="mb-6 min-w-0 space-y-4">
            <nav aria-label="Caixas" className="segmentado">
              {TABS.map(([k, l]) => (
                <Link key={k} href={k === "principal" ? "/email" : `/email?box=${k}`} aria-current={!q && box === k ? "page" : undefined}
                  className="chip shrink-0 focus-visible:-outline-offset-2">{l}</Link>
              ))}
            </nav>
            <details open={!!q} className="w-full">
              <summary className="btn-ghost hit cursor-pointer">Buscar</summary>
              <form action="/email" className="mt-3 min-w-0 space-y-2">
                <label htmlFor="mail-search" className="block text-sm font-medium text-fg">Buscar em todos os emails</label>
                <div className="flex flex-wrap gap-3">
                  <input id="mail-search" name="q" defaultValue={q} placeholder="Remetente, assunto ou mensagem (/)" maxLength={100} autoComplete="off" className="min-h-11 w-full flex-1 basis-48" />
                  <button type="submit" className="btn-secondary">Buscar</button>
                </div>
              </form>
            </details>
          </div>
          {mails.length > 0 ? <ul className="card lista-agrupada min-w-0 overflow-hidden [&_:focus-visible]:-outline-offset-2" aria-label="Caixa de entrada">
            {mails.map((m) => (
              <MailRow key={m.threadId} href={link(m.threadId)} selected={m.threadId === t}
                r={{ threadId: m.threadId, sender: senderName(m.from), subject: m.subject, snippet: m.snippet, when: when(m.at), unread: m.unread, starred: m.starred }} />
            ))}
          </ul> : <Card className="space-y-4 text-fg">
            <h2 className="section">{q ? `Nada encontrado para “${q}”` : "Nenhum email nesta caixa"}</h2>
            <p className="text-muted">{q ? "Tente outros termos ou limpe a busca para ver a caixa." : "As conversas desta caixa aparecerão aqui."}</p>
            <Link href={q ? box === "principal" ? "/email" : `/email?box=${box}` : "/email?novo=1"} className="btn-secondary">{q ? "Limpar busca" : "Novo email"}</Link>
          </Card>}
          <MailTools ids={ids} base={base} current={null} />
        </>
      ))}
    </div>
  );
}
