"use client";
import { apagarTask } from "@/app/tarefas/actions";

export function ApagarTarefa({ file, name }: { file: string; name: string }) {
  return (
    <form action={apagarTask} className="shrink-0">
      <input type="hidden" name="file" value={file} />
      <button aria-label={`Apagar ${name}`} title="Apagar"
        onClick={(e) => { if (!confirm(`Apagar "${name}"? (tarefa do Moodle só é concluída)`)) e.preventDefault(); }}
        className="btn-ghost shrink-0" type="submit">
        <svg viewBox="0 0 24 24" className="size-5" fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5" />
        </svg>
      </button>
    </form>
  );
}
