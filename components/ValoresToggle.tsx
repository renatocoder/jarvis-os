"use client";
import { useSyncExternalStore } from "react";
import { IconEye, IconEyeOff } from "./Icons";

const iconBtn = "hit grid size-11 shrink-0 place-items-center rounded-full text-muted transition-colors hover:bg-raised hover:text-fg";
const assinantes = new Set<() => void>();
let observer: MutationObserver | undefined;

function revelar(event: MouseEvent) {
  if (document.documentElement.dataset.valores !== "ocultos") return;
  if (event.target instanceof Element) event.target.closest(".valor")?.classList.add("revelado");
}

function subscribe(notificar: () => void) {
  assinantes.add(notificar);
  if (assinantes.size === 1) {
    observer = new MutationObserver(() => assinantes.forEach((fn) => fn()));
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["data-valores"] });
    document.addEventListener("click", revelar);
  }
  return () => {
    assinantes.delete(notificar);
    if (!assinantes.size) {
      observer?.disconnect();
      document.removeEventListener("click", revelar);
    }
  };
}

const getSnapshot = () => document.documentElement.dataset.valores !== "visiveis";
const getServerSnapshot = () => true;

export default function ValoresToggle({ comRotulo = false }: { comRotulo?: boolean }) {
  const ocultos = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
  const rotulo = ocultos ? "Mostrar valores" : "Ocultar valores";

  function alternar() {
    const proximo = getSnapshot() ? "visiveis" : "ocultos";
    if (proximo === "ocultos") {
      document.querySelectorAll(".valor.revelado").forEach((el) => el.classList.remove("revelado"));
    }
    document.documentElement.dataset.valores = proximo;
    try { localStorage.setItem("jarvis_valores", proximo); } catch {}
  }

  return (
    <button type="button" onClick={alternar} aria-label={rotulo}
      className={comRotulo ? "flex min-h-11 w-full items-center gap-3 px-3 py-2 text-sm text-muted transition-colors hover:bg-raised hover:text-fg" : iconBtn}>
      <IconEye className="when-shown size-[18px]" />
      <IconEyeOff className="when-hidden size-[18px]" />
      {comRotulo && <span>{rotulo}</span>}
    </button>
  );
}
