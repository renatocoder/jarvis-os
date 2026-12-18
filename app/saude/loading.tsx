import { Card, Title } from "@/components/ui";

export default function Loading() {
  return (
    <div className="container-leitura min-w-0" aria-busy="true">
      <Title>Saúde</Title>
      <p role="status" className="sr-only">Carregando Saúde…</p>
      <div className="space-y-6">
        {[3, 1, 3, 4, 3, 7].map((rows, group) => (
          <Card key={group} className="space-y-4">
            <div aria-hidden="true" className="skel h-5 w-1/3" />
            {Array.from({ length: rows }, (_, row) => (
              <div key={row} aria-hidden="true" className="skel h-12 w-full" />
            ))}
          </Card>
        ))}
      </div>
    </div>
  );
}
