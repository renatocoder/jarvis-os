"use client";

import { useId, useState } from "react";
import { toggleHabit } from "@/app/saude/actions";
import { Card, Marcador } from "./ui";

// Pausa guiada do dia: o vídeo expande no lugar; o iframe só carrega na 1ª abertura
// e depois fica montado, então recolher não reinicia o vídeo. O check usa o hábito "meditar".
export function Pausa({ date, nome, video, done, locked, linha }: { date: string; nome: string; video: string; done: boolean; locked: boolean; linha?: boolean }) {
  const [open, setOpen] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const videoId = useId();
  const toggle = () => { if (!open) setLoaded(true); setOpen(!open); };

  const body = (
    <>
      <div className={`flex items-center justify-between gap-3 ${linha ? "min-h-11 px-4 py-2.5" : ""}`}>
        <button type="button" onClick={toggle} aria-expanded={open} aria-controls={videoId}
          aria-label={open ? "Recolher o vídeo da Pausa" : "Abrir o vídeo da Pausa"}
          className={`flex min-h-11 flex-1 items-center gap-2 text-left ${linha ? "text-sm" : ""}`}>
          <svg viewBox="0 0 16 16" className={`h-3.5 w-3.5 shrink-0 text-muted transition-transform duration-200 motion-reduce:transition-none ${open ? "rotate-90" : ""}`}
            fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M6 3.5 10.5 8 6 12.5" />
          </svg>
          <div>
            {linha ? <p>Pausa · {nome}</p> : <>
              <h2 className="section">Pausa Guiada</h2>
              <p className="mt-1 text-sm text-muted">{nome}</p>
            </>}
          </div>
        </button>
        <form action={toggleHabit}>
          <input type="hidden" name="date" value={date} />
          <input type="hidden" name="key" value="meditar" />
          <Marcador type="submit" done={done} disabled={locked} aria-label={done ? "Desmarcar Pausa" : "Marcar Pausa"}
            title={locked ? "Marcado pela rotina do dia" : undefined} />
        </form>
      </div>
      <div id={videoId} className={`pausa-video grid transition-[grid-template-rows] duration-200 motion-reduce:transition-none ${open ? "grid-rows-[1fr]" : "grid-rows-[0fr]"}`}>
        <div className="overflow-hidden">
          {loaded && (
            <div className={linha ? "px-4 pb-4" : "pt-3"}>
              <div className="aspect-video overflow-hidden rounded-xl border border-line bg-bg">
                <iframe title={`Pausa guiada: ${nome}`} src={`https://www.youtube-nocookie.com/embed/${video}`}
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                  allowFullScreen className="h-full w-full" />
              </div>
            </div>
          )}
        </div>
      </div>
    </>
  );
  return linha ? <div>{body}</div> : <Card>{body}</Card>;
}
