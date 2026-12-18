import Link from "next/link";
import { connection } from "next/server";
import { Title, Linha } from "@/components/ui";
import { brl } from "@/lib/format";
import { tarefasUltron } from "@/lib/ultron-flow";
import { listarDemos, sincronizarFunil } from "@/lib/ultron-demos";
import { briefingUltron } from "@/lib/ultron-briefing";
import { TerminalFlow } from "@/components/TerminalFlow";
import { AutoRefresh } from "@/components/AutoRefresh";
import { Demos } from "./Demos";

export default async function Ultron() {
  await connection();
  const demos = listarDemos();
  const u = sincronizarFunil(), tarefas = tarefasUltron();
  const briefing = briefingUltron(undefined, { ultron: u, leads: demos, tarefas });
  const parada = `${u.parada.slice(8, 10)}/${u.parada.slice(5, 7)}`;
  const numeros = [
    ["Leads", u.funil.leads], ["Demos", u.funil.demos], ["Contatados", u.funil.contatados],
    ["Respostas", u.funil.respostas], ["Vendas", u.funil.vendas], ["Receita", brl(u.funil.receita)],
  ] as const;
  return (
    <div className="min-w-0 space-y-6">
      <AutoRefresh active={tarefas.some((t) => t.estado === "rodando")} />
      <Title sub="Ultron · demos para barbearias em Brasília + clips"
        aside={<span className={`text-xs ${u.estado === "parado" ? "text-down" : "text-fg"}`}>{u.estado}</span>}>
        Dia {u.dia} de {u.prazo}
      </Title>
      <section className="border-b border-line pb-5" aria-labelledby="ultron-briefing">
        <h2 id="ultron-briefing" className="section mb-3">Briefing</h2>
        <div className="space-y-1 break-words text-sm text-fg">
          {briefing.texto.map((linha) => <p key={linha}>{linha}</p>)}
        </div>
        {briefing.alertas.length ? <ul className="mt-3 space-y-1 break-words text-sm text-down" aria-label="Alertas de pipeline">
          {briefing.alertas.map((alerta) => <li key={`${alerta.tipo}-${alerta.slug ?? alerta.id ?? "parada"}`}>{alerta.texto}</li>)}
        </ul> : <p className="mt-3 text-sm text-muted">Sem alertas de pipeline.</p>}
      </section>
      <section className="space-y-1 border-b border-line pb-5" aria-label="Prazo do plano">
        <p className="text-sm text-fg">Sem venda até <time dateTime={u.parada}>{parada}</time> → parar.</p>
        <p className="text-sm text-muted">{u.restantes} {u.restantes === 1 ? "dia restante" : "dias restantes"} · Meta: {u.meta_demos} demos</p>
      </section>
      <section aria-labelledby="ultron-funil">
        <h2 id="ultron-funil" className="section mb-3">Funil</h2>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-5 sm:grid-cols-3">
          {numeros.map(([rotulo, numero]) => <div key={rotulo} className="min-w-0">
            <dt className="text-sm text-muted">{rotulo}</dt>
            <dd className={`mt-1 break-words text-xl font-medium tabular-nums ${rotulo === "Receita" && u.funil.receita > 0 ? "text-up" : "text-fg"}`}>{rotulo === "Receita" && u.funil.receita > 0 ? "+" : ""}{numero}</dd>
          </div>)}
        </dl>
      </section>
      <Demos demos={demos} />
      <section aria-labelledby="ultron-flow" className="border-t border-line pt-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="ultron-flow" className="section">Tarefas do Flow</h2>
          <Link href="/ia" className="inline-flex min-h-11 items-center text-sm text-muted underline underline-offset-4">Abrir Flow</Link>
        </div>
        {tarefas.length ? <ul>{tarefas.map((t) => <Linha as="li" key={t.id} className="!block space-y-1 py-3">
          <p className="break-words text-sm text-fg">{t.resumo}</p>
          <p className="break-words text-xs text-muted">{t.projeto} · {t.estado} · {t.idadeMin == null ? "idade indisponível" : `há ${t.idadeMin} min`}</p>
          <p className="break-all text-xs text-muted">{t.id}</p>
          {t.tid && <TerminalFlow tid={t.tid} compacto destacar />}
        </Linha>)}</ul> : <p className="mt-2 text-sm text-muted">Nenhuma tarefa dos projetos ultron-lp e ultron-videos.</p>}
      </section>
    </div>
  );
}
