import { Linha, Title } from "@/components/ui";

export default function Loading() {
  return (
    <div className="container-leitura min-w-0">
      <Title>Estudos</Title>
      <p role="status" className="mb-6 text-sm text-muted">Carregando seus estudos…</p>
      <div aria-busy="true" aria-label="Conteúdo de estudos" className="space-y-8">
        <div aria-hidden="true" className="card space-y-4">
          <div className="skel h-4 w-1/3 rounded-xl" />
          <div className="skel h-10 w-1/2 rounded-xl" />
          <div className="skel h-2 w-full rounded-xl" />
        </div>
        {[0, 1, 2].map((bloco) => (
          <section key={bloco} aria-hidden="true" className="space-y-3">
            <div className="skel h-4 w-1/3 rounded-xl" />
            <div className="card lista-agrupada">
              {[0, 1, 2].map((linha) => (
                <Linha key={linha}>
                  <div className="w-full space-y-3 py-3">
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
