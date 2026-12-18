import { Title } from "@/components/ui";

export default function Loading() {
  return (
    <div className="container-leitura min-w-0 space-y-8" aria-busy="true">
      <Title>Email</Title>
      <p role="status" className="text-sm text-muted">Carregando emails…</p>
      <div aria-hidden="true" className="skel h-14 w-full max-w-sm rounded-[var(--radius-card)]" />
      <div aria-hidden="true" className="card space-y-6">
        {[0, 1, 2].map((i) => (
          <div key={i} className="space-y-3">
            <div className="skel h-5 w-1/3 rounded-xl" />
            <div className="skel h-5 w-full rounded-xl" />
            <div className="skel h-4 w-2/3 rounded-xl" />
          </div>
        ))}
      </div>
    </div>
  );
}
