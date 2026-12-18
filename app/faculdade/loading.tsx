import { Linha, Title } from "@/components/ui";

export default function Loading() {
  return (
    <div className="container-leitura min-w-0">
      <Title>Faculdade</Title>
      <p role="status" className="mb-6 text-sm text-muted">Carregando a faculdade…</p>
      <div aria-busy="true" aria-label="Conteúdo da faculdade" className="space-y-8">
        {[0, 1, 2].map((bloco) => (
          <section key={bloco} aria-hidden="true" className="space-y-3">
            <div className="skel h-4 w-1/2 rounded-xl" />
            <div className="card lista-agrupada">
              {[0, 1, 2].map((linha) => (
                <Linha key={linha}>
                  <div className="w-full space-y-3 py-4">
                    <div className="skel h-5 w-3/4 rounded-xl" />
                    <div className="skel h-4 w-1/2 rounded-xl" />
                  </div>
                </Linha>
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
