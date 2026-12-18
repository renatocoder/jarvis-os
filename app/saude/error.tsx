"use client";

import { Card, Title } from "@/components/ui";

export default function Error({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="container-leitura">
      <Title>Saúde</Title>
      <Card className="space-y-4 text-fg">
        <div role="alert" className="space-y-2">
          <h2 className="section">Não foi possível carregar Saúde</h2>
          <p className="text-muted">Tente carregar os registros novamente para continuar.</p>
        </div>
        <button type="button" className="btn-secondary" onClick={() => reset()}>Tentar de novo</button>
      </Card>
    </div>
  );
}
