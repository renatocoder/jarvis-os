"use client";
import { useEffect, useState, useTransition } from "react";
import { tomadaEstado, toggleTomada } from "@/app/actions";

export default function TomadaControles() {
  const [on, setOn] = useState<boolean | null>(null);
  const [semResposta, setSemResposta] = useState(false);
  const [pending, start] = useTransition();
  const aplica = (r: { on: boolean } | null) => { setSemResposta(!r); if (r) setOn(r.on); };
  useEffect(() => { void tomadaEstado().then(aplica).catch(() => setSemResposta(true)); }, []);
  const toggle = () => start(async () => { try { aplica(await toggleTomada()); } catch { setSemResposta(true); } });
  return <section aria-label="Controle da tomada" className="border-t border-line pt-4">
    <div className="flex items-center justify-between"><h2 className="font-medium text-ink">Tomada</h2>
      <button disabled={pending || on === null} onClick={toggle} aria-pressed={on ?? false} className="btn-secondary disabled:opacity-50">{on ? "Desligar" : "Ligar"}</button></div>
    {(on === null || semResposta) && <p role="status" className="mt-3 text-sm text-muted">{semResposta ? "sem resposta da tomada" : "Conectando…"}</p>}
  </section>;
}
