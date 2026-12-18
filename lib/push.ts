import webpush from "web-push";
import type { DatabaseSync } from "node:sqlite";
import { db } from "./db.ts";

export type PushSub = { endpoint: string; keys: { p256dh: string; auth: string } };
export type AvisoPush = { titulo: string; texto?: string | null; url?: string | null };

export function validarSub(x: unknown): PushSub | null {
  if (!x || typeof x !== "object") return null;
  const o = x as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  if (typeof o.endpoint !== "string" || o.endpoint.length > 2048) return null;
  try { if (new URL(o.endpoint).protocol !== "https:") return null; } catch { return null; }
  const p = o.keys?.p256dh, a = o.keys?.auth;
  if (typeof p !== "string" || !/^[A-Za-z0-9_-]{1,256}$/.test(p) || typeof a !== "string" || !/^[A-Za-z0-9_-]{1,256}$/.test(a)) return null;
  return { endpoint: o.endpoint, keys: { p256dh: p, auth: a } };
}

export function salvarSub(sub: PushSub, banco: DatabaseSync = db): void {
  banco.prepare("INSERT INTO push_subs(endpoint,p256dh,auth) VALUES(?,?,?) ON CONFLICT(endpoint) DO UPDATE SET p256dh=excluded.p256dh, auth=excluded.auth").run(sub.endpoint, sub.keys.p256dh, sub.keys.auth);
}
export function removerSub(endpoint: string, banco: DatabaseSync = db): void { banco.prepare("DELETE FROM push_subs WHERE endpoint=?").run(endpoint); }

export async function enviarPush(aviso: AvisoPush, banco: DatabaseSync = db, envio: typeof webpush.sendNotification = webpush.sendNotification): Promise<boolean> {
  const pub = process.env.VAPID_PUBLIC_KEY, priv = process.env.VAPID_PRIVATE_KEY, subject = process.env.VAPID_SUBJECT;
  if (!pub || !priv || !subject) return false;
  const subs = banco.prepare("SELECT endpoint,p256dh,auth FROM push_subs").all() as { endpoint: string; p256dh: string; auth: string }[];
  if (!subs.length) return false;
  try { webpush.setVapidDetails(subject, pub, priv); } catch { return false; }
  let titulo = aviso.titulo, texto = aviso.texto ?? "", url = aviso.url || "/avisos";
  const payload = () => JSON.stringify({ titulo, texto, url });
  const cortar = (s: string, bytes: number) => {
    const cps = Array.from(s);
    while (cps.length && Buffer.byteLength(cps.join("")) > bytes) cps.pop();
    return cps.join("");
  };
  while (Buffer.byteLength(payload()) >= 3500 && texto) texto = cortar(texto, Math.max(0, Buffer.byteLength(texto) - Math.max(1, Buffer.byteLength(payload()) - 3400)));
  while (Buffer.byteLength(payload()) >= 3500 && titulo) titulo = cortar(titulo, Math.max(0, Buffer.byteLength(titulo) - Math.max(1, Buffer.byteLength(payload()) - 3400)));
  if (Buffer.byteLength(payload()) >= 3500) url = "/avisos";
  if (Buffer.byteLength(payload()) >= 3500) texto = "";
  const outcomes = await Promise.allSettled(subs.map(async (s) => {
    try {
      const result = await envio({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload());
      if (result.statusCode === 404 || result.statusCode === 410) removerSub(s.endpoint, banco);
      return result;
    }
    catch (e) { const status = (e as { statusCode?: number })?.statusCode; if (status === 404 || status === 410) removerSub(s.endpoint, banco); throw e; }
  }));
  return outcomes.some((o) => o.status === "fulfilled" && o.value.statusCode >= 200 && o.value.statusCode < 300);
}
