import { Card, Linha, Title } from "@/components/ui";

export default function Loading() {
  return (
    <div className="container-leitura min-w-0">
      <Title>Trabalho</Title>
      <p role="status" className="mb-6 text-sm text-muted">Carregando o trabalho…</p>
      <div aria-busy="true" aria-label="Conteúdo do trabalho" className="space-y-8">
        <section aria-hidden="true" className="space-y-3">
          <div aria-hidden="true" className="skel h-4 w-1/2" />
          <Card className="lista-agrupada">
            {[0, 1, 2, 3, 4].map((dia) => (
              <Linha key={dia} className="flex-wrap">
                <div aria-hidden="true" className="skel h-4 w-12" />
                <div aria-hidden="true" className="skel h-4 w-1/3" />
                <div aria-hidden="true" className="skel ml-auto h-4 w-16" />
              </Linha>
            ))}
          </Card>
        </section>
        <section aria-hidden="true" className="space-y-3">
          <div aria-hidden="true" className="skel h-4 w-1/3" />
          <Card className="space-y-4">
            <div aria-hidden="true" className="skel h-11 w-3/4" />
            <div aria-hidden="true" className="skel h-11 w-full" />
          </Card>
        </section>
        {[0, 1].map((bloco) => (
          <section key={bloco} aria-hidden="true" className="space-y-3">
            <div aria-hidden="true" className="skel h-4 w-1/3" />
            <Card className="lista-agrupada">
              {[0, 1].map((linha) => (
                <Linha key={linha}>
                  <div className="w-full min-w-0 space-y-3 py-2">
                    <div aria-hidden="true" className="skel h-5 w-3/4" />
                    <div aria-hidden="true" className="skel h-4 w-1/2" />
                  </div>
                </Linha>
              ))}
            </Card>
          </section>
        ))}
      </div>
    </div>
  );
}
