"use server";
import { refresh } from "next/cache";
import { act, address, message, OPS, replySubject, send, type Op } from "@/lib/gmail.ts";
import { googleCanMail } from "@/lib/google.ts";

export type SendResult = { error?: string; ok?: string; at: number };

// Envia um email novo ou a resposta a uma mensagem. Só esta tela envia (o chat não tem como).
// Resposta: destinatário, assunto e cabeçalhos de thread vêm da mensagem original, relida no Gmail (não do formulário).
export async function sendAction(_: SendResult | null, form: FormData): Promise<SendResult> {
  try {
    if (!googleCanMail()) throw new Error("reconecte o Google para enviar email");
    const text = (k: string, max: number) => String(form.get(k) ?? "").slice(0, max);
    const body = text("body", 20_000);
    const replyId = text("reply", 40);
    if (replyId) {
      const o = await message(replyId);
      // Responder a uma mensagem minha (conversa só de enviados) vai para o destinatário dela, não para mim.
      const to = o.sent ? address(o.to.split(",")[0]) : address(o.from);
      await send({ to, subject: replySubject(o.subject), body, reply: { threadId: o.threadId, messageId: o.messageId, references: o.references } });
      refresh();
      return { ok: to, at: Date.now() };
    }
    const to = text("to", 500).trim();
    await send({ to, subject: text("subject", 300).replace(/\s+/g, " "), body });
    refresh();
    return { ok: to, at: Date.now() };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e), at: Date.now() };
  }
}

// Lida/não lida, arquivar, lixeira e estrela na conversa inteira. Só esta tela faz isso (o chat não tem como).
export async function mailAction(threadId: string, op: string): Promise<{ error?: string }> {
  try {
    if (!googleCanMail()) throw new Error("reconecte o Google para alterar emails");
    if (!(OPS as readonly string[]).includes(op)) throw new Error("ação inválida");
    await act(String(threadId), op as Op);
    refresh();
    return {};
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}
