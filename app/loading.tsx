import { Card } from "@/components/ui";

// Esqueleto no formato da página, no lugar de "Carregando…".
const bar = "skel rounded-md";

export default function Loading() {
  return (
    <div className="container-leitura min-w-0 space-y-8" aria-busy="true">
      <p role="status" className="sr-only">Carregando seu dia…</p>
      <div aria-hidden className="space-y-3">
        <div className={`${bar} h-4 w-1/3`} />
        <div className={`${bar} h-12 w-3/4`} />
      </div>
      <div aria-hidden className="card-hero space-y-4">
        <div className={`${bar} h-4 w-16`} />
        <div className={`${bar} h-4 w-1/4`} />
        <div className={`${bar} h-12 w-3/4`} />
      </div>
      {[0, 1].map((group) => <div key={group} aria-hidden className="space-y-3">
        <div className={`${bar} h-4 w-24`} />
        <Card className="lista-agrupada">
          {[0, 1, 2].map((row) => <div key={row} className="linha gap-3 py-4">
            <div className={`${bar} size-6 shrink-0 rounded-full`} />
            <div className={`${bar} h-4 w-2/3`} />
          </div>)}
        </Card>
      </div>)}
    </div>
  );
}
