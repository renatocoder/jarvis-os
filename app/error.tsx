"use client";

import { useEffect } from "react";
import { Card, Title } from "@/components/ui";

export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="container-leitura">
      <Card className="space-y-4">
        <div role="alert">
          <Title className="!mb-3">Não foi possível carregar esta página</Title>
          <p className="text-muted">Tente novamente para retomar de onde parou.</p>
        </div>
        <button type="button" className="btn-secondary" onClick={() => reset()}>
          Tentar de novo
        </button>
      </Card>
    </div>
  );
}
