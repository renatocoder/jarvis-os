import { corPonto, type ColunaKanban, type StatusAgente } from "@/lib/ia-painel";
import Link from "next/link";

type Props = {
  colunas: ColunaKanban[];
  status: Record<"claude" | "codex" | "gemini", StatusAgente>;
  sessoesAbertas: number;
};

const agentes = [
  ["claude", "Claude"], ["codex", "Codex"], ["gemini", "Gemini"],
] as const;

export function PainelAgentes({ colunas, status, sessoesAbertas }: Props) {
  return <section className="space-y-4" aria-label="Painel de agentes e tarefas">
    <div className="grid min-w-0 gap-3 sm:grid-cols-3">
      {agentes.map(([id, nome]) => {
        const estado = status[id];
        return <article key={id} className="card min-w-0 space-y-2 p-4">
          <h3 className="font-medium">{nome}</h3>
          <p className="flex items-center gap-2 text-sm text-muted">
            <span aria-hidden="true" className="size-2 shrink-0 rounded-full" style={{ backgroundColor: corPonto(estado) }} />{estado}
          </p>
        </article>;
      })}
    </div>

    <p className="text-sm text-muted">{sessoesAbertas} {sessoesAbertas === 1 ? "sessão aberta" : "sessões abertas"}</p>

    <div className="grid min-w-0 gap-3 lg:grid-cols-5">
      {colunas.map((coluna) => <section key={coluna.id} className="min-w-0 space-y-2" aria-label={coluna.rotulo}>
        <h3 className="border-t border-line pt-3 text-sm font-medium">{coluna.rotulo} <span className="text-muted">· {coluna.tarefas.length}</span></h3>
        {coluna.tarefas.length === 0 ? <p className="py-2 text-sm text-muted">Nada aqui</p> : <ul className="min-w-0 space-y-2">
          {coluna.tarefas.map((tarefa, i) => <li key={`${tarefa.id}-${i}`} className="min-w-0">
            <Link href={`/ia#tarefa-${encodeURIComponent(tarefa.id)}`} className="card block min-h-11 break-words p-3 focus-visible:outline-2 focus-visible:outline-offset-2 [overflow-wrap:anywhere]">
            <p className="text-xs text-muted">{tarefa.id} · nível {tarefa.nivel} · {tarefa.dev}</p>
            <p className="mt-1 text-sm">{tarefa.pedido}</p>
            </Link>
          </li>)}
        </ul>}
      </section>)}
    </div>
  </section>;
}
