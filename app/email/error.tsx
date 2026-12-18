"use client";

import { Card, Title } from "@/components/ui";

export default function Error({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="container-leitura min-w-0 [overflow-wrap:anywhere] motion-reduce:[&_*]:!transition-none">
      <Title>Email</Title>
      <Card className="space-y-4 text-fg">
        <div role="alert" className="space-y-2">
          <h2 className="section">Não foi possível carregar os emails</h2>
          <p className="text-muted">Tente carregar a caixa novamente para continuar.</p>
        </div>
        <button type="button" className="btn-secondary" onClick={() => reset()}>Tentar de novo</button>
      </Card>
    </div>
  );
}
