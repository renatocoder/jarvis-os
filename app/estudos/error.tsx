"use client";

import { Card, Title } from "@/components/ui";

export default function Error({ reset }: { reset: () => void }) {
  return (
    <div className="container-leitura min-w-0 [overflow-wrap:anywhere]">
      <Title>Estudos</Title>
      <Card className="space-y-4">
        <div role="alert" className="space-y-2 text-fg">
          <h2 className="text-lg font-semibold">Não foi possível carregar seus estudos.</h2>
          <p className="text-sm text-muted">Tente de novo para retomar seus checklists, sessões, livros e notas.</p>
        </div>
        <button type="button" className="btn-secondary" onClick={() => reset()}>Tentar de novo</button>
      </Card>
    </div>
  );
}
