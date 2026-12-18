import { connection } from "next/server";
import { activeAgents, agoraMs, flowTasks, history, lastLog, limiteClaude, limiteCodex, projects, readNotice, runningFlows, usoLLMs, usage7d } from "@/lib/ia";
import { AutoRefresh } from "@/components/AutoRefresh";
import { TerminalFlow } from "@/components/TerminalFlow";
import { IaGraficos, type ItemFlow } from "@/components/IaGraficos";
import { IaAcao } from "@/components/IaAcao";
import { PainelAgentes } from "@/components/PainelAgentes";
import { approve, create, editTask, reject, stopEverything } from "./actions";
import { Title } from "@/components/ui";
import { colunaTarefa, estadoTarefaPendente, montarKanban, statusAgente } from "@/lib/ia-painel";
import { lerCache, idadeMin } from "@/lib/ia-gemini";
import { UsoPizza } from "@/components/UsoPizza";

// IA: fila do flow de agentes (aprovar/recusar pelo SHA), uso dos últimos 7 dias e agentes ativos. Servidor local.
export default async function IA() {
  await connection();
  const tasks = flowTasks();
  const running = runningFlows();
  const agents = activeAgents();
  const { itens: hist, ruins, erro: erroHistorico } = history();
  const painel = montarKanban(running, tasks, hist.slice(0, 10));
  const status = Object.fromEntries((["claude", "codex", "gemini"] as const).map((nome) => [nome, statusAgente(nome, running, tasks, agents)])) as Record<"claude" | "codex" | "gemini", ReturnType<typeof statusAgente>>;
  const aviso = readNotice();
  const uso = usoLLMs();
  const codex = limiteCodex();
  const claude = limiteClaude();
  const geminiCache = lerCache();
  const gemini = geminiCache?.grupos.find((g) => g.nome === "Gemini");
  const renova = (ms: number) => new Date(ms).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  const itens: ItemFlow[] = [
    ...running.map((r) => ({ id: r.tid ?? r.dev, pedido: r.pedido, dev: r.dev, rodando: true, modo: "rodando" as const, fases: r.fases })),
    ...tasks.filter((t) => t.fases?.length).map((t) => ({ id: t.id, pedido: t.pedido, dev: t.dev, rodando: false, ...estadoTarefaPendente(t), fases: t.fases ?? [] })),
    ...hist.filter((h, i) => hist.findIndex((x) => x.id === h.id) === i && h.fases?.length).slice(0, 8).map((h) => ({ id: `${h.id}-${h.resultado}`, pedido: h.pedido, dev: h.dev, rodando: false, modo: colunaTarefa({ ...h, origem: "historico" }) === "aprovadas" ? "fim" as const : "falha" as const, falhaEm: "aprovação" as const, fases: h.fases ?? [] })),
  ];
  return (
    <div className="space-y-5">
      {/* A publicação não tem marcador rodando: acompanhar enquanto a página estiver visível. */}
      <AutoRefresh active seconds={10} />
      <Title actions={<form action={stopEverything}>
          <IaAcao variante="secundaria" pendente="Parando…">Parar tudo</IaAcao>
        </form>}>IA</Title>

      <div role="status" aria-live="polite">{aviso && <p className="card whitespace-pre-wrap break-words p-4 text-sm">{aviso}</p>}</div>

      <PainelAgentes colunas={painel} status={status} sessoesAbertas={agents.length} />

      <IaGraficos servidorAgora={agoraMs()} itens={itens} log={lastLog()} />

      <div className="pilha">
      <section className="card space-y-2 p-5">
        <h2 className="font-medium">Uso dos modelos de IA</h2>
        <div className="grid gap-3 text-sm sm:grid-cols-3">
          <div className="space-y-2">
            <p><span className="text-ink">Claude</span> · tokens locais: 5 h {uso.claude.h5.toLocaleString("pt-BR")} · 7 dias {uso.claude.d7.toLocaleString("pt-BR")}</p>
            {claude.estado !== "ok" && <p className="text-muted">sem leitura{claude.idadeMs !== undefined && claude.idadeMs > 3600_000 ? ` · há ${Math.floor(claude.idadeMs / 60000)} min` : ""}</p>}
            {claude.estado === "ok" && claude.janelas.map((j) => {
              const pct = Math.max(0, Math.min(100, j.usado));
              const janela = j.chave === "five_hour" ? "5 h" : "7 dias";
              return <UsoPizza key={j.chave} rotulo={`Claude · ${janela}`} usadoPct={pct} renovaTexto={renova(j.renovaEm)} />;
            })}
          </div>
          <div className="space-y-2">
            <p><span className="text-ink">Codex</span> · tokens locais: 5 h {uso.codex.h5.toLocaleString("pt-BR")} · 7 dias {uso.codex.d7.toLocaleString("pt-BR")}{codex?.plano && <span className="text-muted"> · plano {codex.plano}</span>}</p>
            {!codex && <p className="text-muted">sem leitura</p>}
            {codex?.janelas.map((j) => {
              const pct = Math.max(0, Math.min(100, j.usado));
              const janela = j.minutos % 1440 === 0 ? `${j.minutos / 1440} d` : `${(j.minutos / 60).toFixed(j.minutos % 60 ? 1 : 0)} h`;
              return <UsoPizza key={j.minutos} rotulo={`Codex · ${janela}`} usadoPct={pct} renovaTexto={renova(j.renovaEm)} />;
            })}
          </div>
          <div className="space-y-2">
            <p><span className="text-ink">Gemini</span> · limite semanal oficial</p>
            {gemini ? <UsoPizza rotulo="Gemini · 7 d" usadoPct={100 - gemini.restantePct} renovaTexto={renova(gemini.renovaEm)} /> : <p className="text-muted">Gemini: sem leitura</p>}
            {gemini && geminiCache && idadeMin(geminiCache) > 10 && <p className="text-xs text-muted">Leitura de há {idadeMin(geminiCache)} min</p>}
          </div>
        </div>
        </section>

      <section className="card space-y-3 p-5">
        <h2 className="font-medium">Nova tarefa</h2>
        <form action={create} className="space-y-3">
          <label htmlFor="ia-pedido" className="block text-sm">Pedido</label>
          <textarea id="ia-pedido" name="pedido" required minLength={5} maxLength={1500} rows={3} placeholder="O que o agente deve fazer?"
            className="w-full rounded-lg bg-panel p-3 text-sm" />
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <label htmlFor="ia-projeto" className="sr-only">Projeto</label>
            <select id="ia-projeto" name="projeto" defaultValue="jarvis" className="min-h-11 w-full rounded-lg bg-panel px-2 py-1.5 sm:w-auto">
              {projects().map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
            <label htmlFor="ia-nivel" className="sr-only">Nível</label>
            <select id="ia-nivel" name="nivel" defaultValue="auto" className="min-h-11 w-full rounded-lg bg-panel px-2 py-1.5 sm:w-auto">
              <option value="auto">Automático</option><option value="P">P · só gate</option><option value="M">M · + revisão cruzada</option><option value="G">G · + especificação do Opus</option>
            </select>
            <label htmlFor="ia-dev" className="sr-only">Agente</label>
            <select id="ia-dev" name="dev" defaultValue="auto" className="min-h-11 w-full rounded-lg bg-panel px-2 py-1.5 sm:w-auto">
              <option value="auto">Automático</option><option value="claude">Claude</option><option value="codex">Codex</option>
            </select>
            <IaAcao pendente="Iniciando…">Iniciar</IaAcao>
          </div>
        </form>
      </section>

      <section className="card space-y-2 p-5">
        <h2 className="font-medium">Em andamento</h2>
        {running.length === 0 && <p className="text-sm text-muted">Nenhuma tarefa em execução no Flow.</p>}
        {running.map((r) => (
          <div key={r.tid ?? r.dev} id={`tarefa-${r.tid ?? r.dev}`} className="min-w-0 scroll-mt-4 space-y-2">
            <p className="break-words text-sm text-muted">{r.dev}: {r.fase} · há {r.minutos} min · {r.pedido.slice(0, 80)}{r.automatico ? ` · automática (${r.reqId})` : ""}</p>
            {r.tid && <TerminalFlow tid={r.tid} destacar />}
          </div>
        ))}
        {running.length > 0 && <pre className="overflow-x-auto text-xs text-muted">{lastLog()}</pre>}
        {agents.length > 0 && <h3 className="pt-2 text-sm font-medium">Sessões do Claude Code abertas fora do Flow</h3>}
        {agents.map((a) => (
          <p key={a.name + a.cwd} className="text-sm text-muted">
            {a.state === "waiting" ? "⏸ aguardando sua ação" : a.state === "busy" ? "● trabalhando" : a.state} · {a.name} · {a.cwd.replace(/^\/home\/[^/]+\//, "~/")}
          </p>
        ))}
      </section>

      <section className="card space-y-3 p-5">
        <h2 className="font-medium">Tarefas e bloqueios</h2>
        {tasks.length === 0 && <p className="text-sm text-muted">Nenhuma tarefa aguardando aprovação. Crie uma tarefa com <code>npm run flow -- &quot;pedido&quot;</code>.</p>}
        {tasks.map((t) => (
          <article key={t.id} id={running.some((r) => r.tid === t.id) ? undefined : `tarefa-${t.id}`} className="scroll-mt-4 space-y-3 border-t border-line pt-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h3 className="font-medium">{t.pedido}</h3>
              <span className="text-xs text-muted">{t.projeto ?? "jarvis"} · nível {t.nivel} · {t.dev} · {t.sha}</span>
            </div>
            <p className="text-sm text-muted">
              Gate {t.gateOk ? "aprovado" : "reprovado"} · revisão {t.nivel === "P" ? "dispensada no nível P" : t.revisaoOk ? "aprovada" : "com problemas"} · {t.tokens}
            </p>
            {t.automatico && <p className="text-sm">Execução automática · {t.reqId}. Gate e revisão precisam aprovar o mesmo SHA antes de integrar.</p>}
            {t.bloqueio && <p role="status" className="text-sm">Bloqueada: {t.bloqueio}</p>}
            {t.baselineErro && <div role="status" className="border-l-2 border-down bg-panel p-3 text-sm">
              <p>Baseline da marca falhou (infraestrutura ou regressão):</p>
              <pre className="mt-2 whitespace-pre-wrap break-words text-xs">{t.baselineErro}</pre>
            </div>}
            <pre className="overflow-x-auto text-xs text-muted">{t.stat}</pre>
            <details>
              <summary className="hit cursor-pointer text-sm text-muted">Ver diff</summary>
              <pre className="mt-2 max-h-96 overflow-auto text-xs">{t.diff}</pre>
            </details>
            <div className="flex flex-wrap gap-2">
              {!t.automatico && <form action={approve}>
                <input type="hidden" name="id" value={t.id} /><input type="hidden" name="sha" value={t.sha} />
                <IaAcao disabled={!t.gateOk} pendente="Aprovando…">Aprovar {t.sha.slice(0, 7)}</IaAcao>
              </form>}
              <form action={reject}>
                <input type="hidden" name="id" value={t.id} />
                <IaAcao variante="secundaria" pendente="Recusando…">Recusar</IaAcao>
              </form>
              <details className="min-w-0 max-w-full">
                <summary className="btn-secondary cursor-pointer">Editar</summary>
                <form action={editTask} className="mt-3 space-y-2">
                  <input type="hidden" name="id" value={t.id} />
                  <label htmlFor={`ia-editar-${t.id}`} className="block text-sm">Pedido</label>
                  <textarea id={`ia-editar-${t.id}`} name="pedido" required minLength={5} defaultValue={t.pedido} maxLength={1500} rows={3}
                    className="w-full rounded-lg bg-panel p-3 text-sm" />
                  <IaAcao pendente="Salvando…">Salvar alterações</IaAcao>
                </form>
              </details>
            </div>
          </article>
        ))}
      </section>

      <section className="card space-y-2 p-5">
        <h2 className="font-medium">Histórico</h2>
        {ruins > 0 && <p role="status" className="text-sm text-muted">{ruins} registro(s) ilegível(is) ignorado(s).</p>}
        {erroHistorico && <p role="status" className="text-sm">{erroHistorico}</p>}
        {hist.length === 0 && !erroHistorico && <p className="text-sm text-muted">{ruins > 0 ? "Nenhum registro legível no histórico." : "Nenhuma tarefa no histórico."}</p>}
        {hist.filter((h, i) => hist.findIndex((x) => x.id === h.id) === i).map((h) => ( // uma linha por tarefa: a mais recente (aprovada → publicada)
          <p key={h.id + h.resultado} id={running.some((r) => r.tid === h.id) || tasks.some((t) => t.id === h.id) ? undefined : `tarefa-${h.id}`} className="scroll-mt-4 text-sm text-muted">
            {h.em.slice(5, 10)} · {h.resultado} · {h.projeto ?? "jarvis"} · {h.nivel}/{h.dev} · {h.pedido} · {h.tokens}
            {h.automatico && <span className="break-all"> · automática ({h.reqId})</span>}
          </p>
        ))}
      </section>

      <section className="card space-y-2 p-5">
        <h2 className="font-medium">Uso nos últimos 7 dias</h2>
        <pre className="overflow-x-auto text-xs text-muted">{usage7d() || "Sem dados disponíveis."}</pre>
      </section>
      </div>
    </div>
  );
}
