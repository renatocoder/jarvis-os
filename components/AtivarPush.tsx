"use client";
import { useEffect, useState } from "react";

type Estado = "carregando" | "inativo" | "ativado" | "bloqueado" | "sem suporte" | "erro";
function chaveBytes(chave: string): Uint8Array {
  const padded = chave + "=".repeat((4 - chave.length % 4) % 4);
  const raw = atob(padded.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

export default function AtivarPush() {
  const [estado, setEstado] = useState<Estado>("carregando");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    Promise.resolve().then(async () => {
      if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) { setEstado("sem suporte"); return; }
      if (Notification.permission === "denied") { setEstado("bloqueado"); return; }
      const reg = await navigator.serviceWorker.getRegistration("/sw.js");
      const sub = await reg?.pushManager.getSubscription();
      setEstado(sub ? "ativado" : "inativo");
    }).catch(() => setEstado("erro"));
  }, []);

  async function ativar() {
    setBusy(true);
    try {
      const permission = await Notification.requestPermission();
      if (permission === "denied") { setEstado("bloqueado"); return; }
      if (permission !== "granted") { setEstado("erro"); return; }
      const reg = await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
      const keyRes = await fetch("/api/push", { cache: "no-store" });
      if (!keyRes.ok) throw Error();
      const { publicKey } = await keyRes.json();
      if (!publicKey) throw Error();
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: chaveBytes(publicKey) as BufferSource });
      const saved = await fetch("/api/push", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(sub.toJSON()) });
      if (!saved.ok) throw Error();
      setEstado("ativado");
    } catch { setEstado("erro"); }
    finally { setBusy(false); }
  }

  async function desativar() {
    setBusy(true);
    try {
      const reg = await navigator.serviceWorker.getRegistration("/sw.js");
      const sub = await reg?.pushManager.getSubscription();
      if (sub) {
        await sub.unsubscribe();
        const response = await fetch("/api/push", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ endpoint: sub.endpoint }) });
        if (!response.ok) throw Error();
      }
      setEstado("inativo");
    } catch { setEstado("erro"); }
    finally { setBusy(false); }
  }

  if (estado === "carregando") return null;
  if (estado === "sem suporte") return <p role="status" className="text-sm text-muted">Este navegador não suporta avisos</p>;
  if (estado === "bloqueado") return <p role="status" className="text-sm text-muted">Notificações bloqueadas no navegador</p>;
  return <div className="flex flex-wrap items-center gap-2">
    {estado === "ativado" ? <><p role="status" className="text-sm text-muted">Avisos no celular ativados</p><button disabled={busy} onClick={desativar} className="rounded-lg bg-panel px-3 py-1.5 text-sm text-muted hover:text-ink disabled:opacity-50">Desativar</button></> :
      <button disabled={busy} onClick={ativar} className="rounded-lg bg-panel px-3 py-1.5 text-sm text-muted hover:text-ink disabled:opacity-50">{estado === "erro" ? "Não deu para ativar, tente de novo" : "Ativar avisos no celular"}</button>}
  </div>;
}
