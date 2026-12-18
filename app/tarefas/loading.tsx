import { Title } from "@/components/ui";

export default function Loading() {
  return (
    <div className="min-w-0 space-y-8" aria-busy="true">
      <Title>Tarefas</Title>
      <p role="status" className="text-sm text-muted">Carregando tarefas…</p>
      <div aria-hidden="true" className="skel h-11 w-40 rounded-[var(--radius-card)]" />
      <div aria-hidden="true" className="card space-y-4">
        <div className="skel h-11 w-full max-w-sm rounded-[var(--radius-card)]" />
        <div className="skel h-80 w-full rounded-[var(--radius-card)]" />
      </div>
    </div>
  );
}
