import { connection } from "next/server";
import { Title } from "@/components/ui";
import { AutoRefresh } from "@/components/AutoRefresh";
import { projetosCentral } from "@/lib/projetos";

export default async function Projetos() {
  await connection();
  const projetos = await projetosCentral();
  return (
    <div className="min-w-0 space-y-6">
      <AutoRefresh active={projetos.some((p) => p.tarefas.some((t) => t.estado === "rodando"))} />
      <Title sub="Tarefas do Flow, último commit e gate de cada projeto">Projetos</Title>
      {projetos.length ? projetos.map((p, i) => <section key={p.nome} aria-labelledby={`projeto-${i}`} className="min-w-0 space-y-4 border-b border-line pb-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id={`projeto-${i}`} className="break-all text-lg font-medium text-fg">{p.nome}</h2>
          <p className={`text-sm ${p.gate === "falhou" ? "text-down" : p.gate === "ok" ? "text-up" : "text-muted"}`}>Gate: {p.gate}</p>
        </div>
        <div className="space-y-1">
          <h3 className="section">Último commit</h3>
          {p.commit ? <>
            <p className="break-words text-sm text-fg">{p.commit.assunto}</p>
            <p className="break-words text-xs text-muted">{p.commit.sha} · <time dateTime={p.commit.data}>{new Date(p.commit.data).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" })}</time></p>
          </> : <p className="text-sm text-muted">Commit indisponível.</p>}
        </div>
        <div>
          <h3 className="section">Tarefas do Flow</h3>
          {p.tarefas.length ? <ul className="divide-y divide-line">{p.tarefas.map((t) => <li key={t.id} className="min-w-0 space-y-1 py-3">
            <p className="break-words text-sm text-fg">{t.resumo}</p>
            <p className="break-words text-xs text-muted">{t.estado} · {t.idadeMin === null ? "idade indisponível" : `há ${t.idadeMin} min`}</p>
            <p className="break-all text-xs text-muted">{t.id}</p>
          </li>)}</ul> : <p className="mt-2 text-sm text-muted">Nenhuma tarefa neste projeto.</p>}
        </div>
      </section>) : <p className="text-sm text-muted">Nenhum projeto disponível.</p>}
    </div>
  );
}
