import { gapi, googleCanMail, setMail, type MailLine } from "./google.ts";
import { newItems, notify } from "./notify.ts";

// Gmail: ele lê e envia pela tela /email. O chat (IA local) só recebe remetente/assunto/trecho das não lidas
// (cache em data/google.json) e não tem como enviar. Corpo sempre como TEXTO: nunca renderizamos HTML de email
// (evita script e pixel de rastreio).
const API = "https://gmail.googleapis.com/gmail/v1/users/me";

export type Mail = { id: string; threadId: string; from: string; subject: string; at: string; unread: boolean; starred: boolean; snippet: string };
export type Full = Mail & { to: string; body: string; messageId: string; references: string; sent: boolean };

type Part = { mimeType?: string; filename?: string; headers?: { name: string; value: string }[]; body?: { data?: string }; parts?: Part[] };
type Msg = { id: string; threadId: string; snippet?: string; labelIds?: string[]; internalDate?: string; payload?: Part };

// ---- Puro (testado em gmail.test.ts) ----

const decode = (b64url: string) => Buffer.from(b64url, "base64url").toString("utf8");
const header = (p: Part | undefined, name: string) => p?.headers?.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? "";
const ENT: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };

export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>|<\/(p|div|li|tr|h\d)>/gi, "\n")
    .replace(/<[^>]*>/g, "")
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
      if (e[0] !== "#") return ENT[e.toLowerCase()] ?? m;
      const n = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m;
    })
    .replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

// text/plain se houver; senão o HTML convertido. Anexos (filename) ficam de fora.
export function bodyText(payload: Part | undefined): string {
  const plain: string[] = [], html: string[] = [];
  const walk = (p?: Part) => {
    if (!p || p.filename) return;
    if (p.mimeType === "text/plain" && p.body?.data) plain.push(decode(p.body.data));
    else if (p.mimeType === "text/html" && p.body?.data) html.push(decode(p.body.data));
    p.parts?.forEach(walk);
  };
  walk(payload);
  return (plain.join("\n").trim() || htmlToText(html.join("\n"))).trim();
}

// "Fulano <a@b.com>" → "a@b.com"
export const address = (from: string) => (from.match(/<([^>]+)>/)?.[1] ?? from).trim();
const name = (from: string) => (from.replace(/<[^>]*>/, "").replace(/^"|"\s*$/g, "").trim() || address(from));

const ADDR = /^[^\s<>@,;"]+@[^\s<>@,;"]+\.[^\s<>@,;"]+$/;
const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");

export type Draft = { to: string; subject: string; body: string; reply?: { threadId: string; messageId: string; references: string } };

// Mensagem RFC 2822. Recusa quebra de linha em destinatário/assunto/ids (injeção de cabeçalho).
export function mime(d: Draft): string {
  const to = d.to.split(",").map((x) => x.trim()).filter(Boolean);
  if (!to.length || !to.every((x) => ADDR.test(x))) throw new Error("endereço de email inválido");
  const subject = d.subject.trim();
  const ids = d.reply ? [d.reply.messageId, d.reply.references] : [];
  if ([subject, ...ids].some((x) => /[\r\n]/.test(x))) throw new Error("cabeçalho inválido");
  if (!d.body.trim()) throw new Error("escreva a mensagem");
  const lines = [
    `To: ${to.join(", ")}`,
    `Subject: ${/^[\x20-\x7e]*$/.test(subject) ? subject : `=?UTF-8?B?${b64(subject)}?=`}`,
    "MIME-Version: 1.0",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: base64",
  ];
  if (d.reply?.messageId) lines.push(`In-Reply-To: ${d.reply.messageId}`, `References: ${[d.reply.references, d.reply.messageId].filter(Boolean).join(" ")}`);
  return [...lines, "", b64(d.body.replace(/\r?\n/g, "\r\n")).replace(/.{76}/g, "$&\r\n")].join("\r\n");
}

export const buildRaw = (d: Draft) => Buffer.from(mime(d)).toString("base64url");
export const replySubject = (s: string) => (/^re:/i.test(s.trim()) ? s.trim() : `Re: ${s.trim()}`);

// Corpo em blocos pra leitura: parágrafos, citação de resposta ("> ..." e "Em ... escreveu:" até o fim) e assinatura ("-- ").
export type Block = { kind: "p" | "quote" | "sig"; text: string };
const QUOTE_HEAD = /^(em|on)\s.{0,200}\b(escreveu|wrote)\s*:?\s*$/i;
export function richText(body: string): Block[] {
  const lines = body.replace(/\r\n?/g, "\n").split("\n");
  const out: Block[] = [];
  let kind = "p" as Block["kind"], tail = false, cur: string[] = [];
  const flush = () => {
    for (const t of (kind === "p" ? cur.join("\n").split(/\n{2,}/) : [cur.join("\n")]).map((x) => x.trim())) if (t) out.push({ kind, text: t });
    cur = [];
  };
  const set = (k: Block["kind"]) => { if (k !== kind) { flush(); kind = k; } };
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i], t = l.trim();
    if (kind === "sig" || tail) { cur.push(l); continue; } // assinatura e citação "Em … escreveu:" vão até o fim
    if (QUOTE_HEAD.test(t) || (/^(em|on)\s/i.test(t) && QUOTE_HEAD.test(`${t} ${(lines[i + 1] ?? "").trim()}`))) { set("quote"); tail = true; cur.push(l); continue; }
    if (t.startsWith(">")) { set("quote"); cur.push(l.replace(/^\s*>+ ?/, "")); continue; }
    if (kind === "quote" && !t && lines.slice(i + 1).find((x) => x.trim())?.trim().startsWith(">")) { cur.push(""); continue; }
    if (kind === "p" && /^--\s?$/.test(l)) { flush(); kind = "sig"; continue; }
    set("p"); cur.push(l);
  }
  flush();
  return out;
}

// Ações da tela → rótulos do Gmail. Lista fechada: o que vem do navegador nunca vira rótulo arbitrário.
export const OPS = ["read", "unread", "archive", "trash", "star", "unstar"] as const;
export type Op = (typeof OPS)[number];
export const opChange = (op: Op): { add?: string[]; remove?: string[]; trash?: true } => ({
  read: { remove: ["UNREAD"] }, unread: { add: ["UNREAD"] }, archive: { remove: ["INBOX"] }, star: { add: ["STARRED"] }, unstar: { remove: ["STARRED"] }, trash: { trash: true as const },
}[op]);

export const BOXES = { principal: "in:inbox category:primary", enviados: "in:sent", estrelados: "is:starred", todos: "-in:trash -in:spam" } as const;
export type Box = keyof typeof BOXES;
export const query = (box: string, q = "") => {
  const text = q.replace(/[\r\n]+/g, " ").trim().slice(0, 100);
  return text ? `${BOXES.todos} ${text}` : BOXES[box as Box] ?? BOXES.principal;
};

// ---- Rede ----

const toMail = (m: Msg): Mail => ({
  id: m.id, threadId: m.threadId, from: header(m.payload, "From"), subject: header(m.payload, "Subject") || "(sem assunto)",
  at: new Date(Number(m.internalDate ?? Date.now())).toISOString(), unread: !!m.labelIds?.includes("UNREAD"), starred: !!m.labelIds?.includes("STARRED"), snippet: m.snippet ?? "",
});

// Trechos do Gmail vêm com entidades HTML (&#39;): limpa do mesmo jeito que o corpo.
const clean = (m: Mail): Mail => ({ ...m, snippet: htmlToText(m.snippet) });

// O Gmail limita o custo por minuto (cada messages.get custa 5 unidades): busca de 6 em 6, guarda o resultado 45 s
// (a tela e o sync pedem a mesma lista várias vezes) e a cache cai quando algo muda (ação ou envio).
const cache = new Map<string, { at: number; mails: Mail[] }>();
export const dropMailCache = () => cache.clear();

async function list(q: string, max: number): Promise<Mail[]> {
  const hit = cache.get(q);
  if (hit && Date.now() - hit.at < 45_000) return hit.mails;
  const r = await gapi<{ messages?: { id: string }[] }>(`${API}/messages?${new URLSearchParams({ q, maxResults: String(max) })}`);
  const meta = new URLSearchParams([["format", "metadata"], ["metadataHeaders", "From"], ["metadataHeaders", "Subject"]]);
  const ids = (r.messages ?? []).map((x) => x.id), ms: Msg[] = [];
  for (let i = 0; i < ids.length; i += 6) ms.push(...await Promise.all(ids.slice(i, i + 6).map((id) => gapi<Msg>(`${API}/messages/${id}?${meta}`))));
  const mails = ms.map((m) => clean(toMail(m)));
  cache.set(q, { at: Date.now(), mails });
  return mails;
}

// Últimas 30 da caixa (ou da busca), uma linha por conversa; a ordem do Gmail (mais nova primeiro) é mantida.
export const inbox = async (box = "principal", q = "") => {
  const seen = new Set<string>();
  return (await list(query(box, q), 25)).filter((m) => !seen.has(m.threadId) && seen.add(m.threadId)).slice(0, 30);
};

const full = (m: Msg): Full => ({
  ...clean(toMail(m)), to: header(m.payload, "To"), body: bodyText(m.payload), sent: !!m.labelIds?.includes("SENT"),
  messageId: header(m.payload, "Message-ID") || header(m.payload, "Message-Id"), references: header(m.payload, "References"),
});

const THREAD = /^[0-9a-f]+$/i;
// Conversa inteira, da mais antiga à mais nova.
export async function thread(id: string): Promise<Full[]> {
  if (!THREAD.test(id)) throw new Error("conversa inválida");
  const t = await gapi<{ messages?: Msg[] }>(`${API}/threads/${id}?format=full`);
  return (t.messages ?? []).map(full);
}

// Lida/arquivar/estrela/lixeira na conversa inteira.
export async function act(threadId: string, op: Op) {
  if (!THREAD.test(threadId) || !OPS.includes(op)) throw new Error("ação inválida");
  dropMailCache();
  const c = opChange(op);
  if (c.trash) await gapi(`${API}/threads/${threadId}/trash`, { method: "POST" });
  else await gapi(`${API}/threads/${threadId}/modify`, { method: "POST", body: { addLabelIds: c.add ?? [], removeLabelIds: c.remove ?? [] } });
}

export async function message(id: string): Promise<Full> {
  if (!/^[0-9a-f]+$/i.test(id)) throw new Error("mensagem inválida");
  return full(await gapi<Msg>(`${API}/messages/${id}?format=full`));
}

export async function send(d: Draft) {
  dropMailCache();
  await gapi(`${API}/messages/send`, { method: "POST", body: { raw: buildRaw(d), ...(d.reply ? { threadId: d.reply.threadId } : {}) } });
}

// Cache pro chat: só as não lidas, com remetente, assunto e trecho. Chamado junto do sync do Google.
export async function refreshMail() {
  if (!googleCanMail()) return 0;
  const lines: MailLine[] = (await inbox()).filter((m) => m.unread).slice(0, 10)
    .map((m) => ({ id: m.id, from: name(m.from), subject: m.subject, snippet: m.snippet.slice(0, 140) }));
  setMail(lines);
  const novos = newItems("email", lines, (m) => m.id);
  if (novos.length) {
    void notify(novos.length === 1 ? `Email de ${novos[0].from}` : `${novos.length} emails novos`,
      novos.length === 1 ? novos[0].subject : novos.map((m) => `${m.from}: ${m.subject}`).join("\n"));
  }
  return lines.length;
}

export { name as senderName };
