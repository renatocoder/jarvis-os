import { connection } from "next/server";
import { abertas, ehProva, nowHM, provasAbertas, tasks, today } from "@/lib/life";
import { dateLabel } from "@/lib/format";
import { job, journal, nextPresencial, openQuestions, queries, SECTIONS, status, terms, weekSummary, workWeek, type Item } from "@/lib/trabalho";
import { Copy, Reference } from "@/components/Trabalho";
import { addTask, setDone } from "../tarefas/actions";
import { addEntry, addQuery, addTerm, toggleItem } from "./actions";
import { Card, Linha, Marcador, Title } from "@/components/ui";

const DOW = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"];
const dow = (d: string) => DOW[new Date(`${d}T12:00:00`).getDay()];
const resumo = "min-h-11 min-w-11 cursor-pointer py-3 text-sm text-muted hover:text-fg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
// O que evita entregar número errado: conferir antes de mandar resultado pra alguém.
const PREFLIGHT = [
  "Contar linhas antes e depois de cada JOIN: se cresceu, a chave repete",
  "A chave que eu acho única é única? (consulta “Chave duplicada”)",
  "NULL nas colunas do filtro e do JOIN somem com linhas sem avisar",
  "Filtro de data/partição: o período certo, com fuso e fim do intervalo",
  "Rodar em DEV/HML antes de PROD, e nada de UPDATE/DELETE sem WHERE",
];
const KINDS = [["fiz", "Fiz"], ["aprendi", "Aprendi"], ["duvida", "Dúvida"]] as const;

// Trabalho: a semana do estágio, o diário (vira resumo pra mandar), dúvidas pra levar, consultas e glossário à mão.
export default async function Trabalho() {
  await connection();
  const now = today();
  const hm = nowHM();
  const j = job();
  const week = workWeek(now, j);
  const days = journal(8);
  const todayNote = days.find((d) => d.date === now);
  const past = days.filter((d) => d.date !== now).slice(0, 7);
  const summary = weekSummary(now);
  const qs = openQuestions();
  const take = nextPresencial(now, hm, j);
  const all = tasks().filter((t) => t.area === "trabalho");
  const open = [...abertas(all), ...provasAbertas(all)];
  const boss = j.boss.split(" ")[0];

  return (
    <div className="container-leitura min-w-0 space-y-8 [overflow-wrap:anywhere]">
      <Title sub={status(now, hm, j)}>Trabalho</Title>

      {j.start && (
        <section className="space-y-3">
          <h2 className="section">Semana do estágio</h2>
          <Card className="lista-agrupada">
            <ol aria-label="Semana do estágio">
              {week.map(({ date, w }) => {
                const isToday = date === now;
                return (
                  <Linha key={date} as="li" className={`flex-wrap ${isToday ? "font-semibold text-fg" : "text-muted"}`}>
                    <span aria-current={isToday ? "date" : undefined} className="flex w-16 shrink-0 items-baseline gap-1.5 text-sm">
                      {dow(date)} <span className={isToday ? "text-xs text-fg" : "text-xs text-muted"}>{date.slice(8, 10)}</span>
                    </span>
                    {w ? (
                      <>
                        <span aria-hidden className={`size-2 shrink-0 rounded-full ${w.presencial ? "bg-fg" : "ring-1 ring-inset ring-muted"}`} />
                        <span className={`min-w-0 flex-1 text-sm ${isToday ? "text-fg" : "text-muted"}`}>{w.presencial ? `Presencial${w.local ? ` · ${w.local}` : ""}` : "Remoto"}</span>
                        <span className="text-xs text-muted">{w.from}–{w.to}</span>
                      </>
                    ) : <span className="text-sm text-muted">—</span>}
                  </Linha>
                );
              })}
            </ol>
          </Card>
        </section>
      )}

      <section className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="section">Diário de hoje</h2>
          {summary && <Copy text={summary} label="Copiar resumo da semana" />}
        </div>
        <div className="pilha">
        <Card className="space-y-4">
          <form action={addEntry} className="space-y-4">
            <input type="hidden" name="date" value={now} />
            <fieldset className="segmentado flex-wrap">
              <legend className="sr-only">Tipo</legend>
              {KINDS.map(([k, l]) => (
                <label key={k} className="chip cursor-pointer has-[:checked]:bg-accent! has-[:checked]:text-on-accent! has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent">
                  <input type="radio" name="kind" value={k} defaultChecked={k === "fiz"} className="sr-only" />{l}
                </label>
              ))}
            </fieldset>
            <div className="flex flex-wrap items-end gap-3">
              <label className="min-w-0 flex-[1_1_14rem] space-y-2">
                <span className="block text-sm text-muted">Anotação</span>
                <input name="text" placeholder="Uma linha sobre o que rolou" aria-label="Texto" className="w-full" autoComplete="off" required maxLength={500} />
              </label>
              <button className="btn-primary">Anotar</button>
            </div>
          </form>

          {!todayNote && !past.length && (
            <div className="space-y-2 text-sm leading-relaxed">
              <p className="font-medium text-fg">Seu diário começa com uma linha.</p>
              <p className="text-muted">Anote o que fez, aprendeu ou quer perguntar. No fim da semana o resumo sai pronto pra mandar{boss && ` pro ${boss}`} ou levar na conversa de feedback.</p>
            </div>
          )}
        </Card>
        {todayNote && <Entries sections={todayNote.sections} />}
        {past.length > 0 && (
          <Card className="lista-agrupada">
            <details>
              <summary className={`${resumo} px-4`}>Dias anteriores ({past.length})</summary>
              <div>
                {past.map((d) => (
                  <Linha key={d.date}>
                    <div className="w-full min-w-0 space-y-3 py-2">
                      <h3 className="text-sm font-medium text-fg">{dow(d.date)}, {dateLabel(d.date)}</h3>
                      <Entries sections={d.sections} compact />
                    </div>
                  </Linha>
                ))}
              </div>
            </details>
          </Card>
        )}
        </div>
      </section>

      <section className="space-y-3">
        <div className="flex items-baseline justify-between">
          <h2 className="section">Tarefas</h2>
          <span className="text-sm text-muted">{open.length || ""}</span>
        </div>
        {all.length > 0 && (
          <Card className="lista-agrupada">
            <ul>
              {[...open, ...all.filter((t) => t.done && !ehProva(t)).slice(0, 3)].map((t) => (
                <Linha key={t.file} as="li" className={`flex-wrap ${t.done ? "opacity-95" : ""}`}>
                  {ehProva(t) ? <span className="selo">Prova</span> : (
                    <form action={setDone} className="shrink-0">
                      <input type="hidden" name="file" value={t.file} />
                      <input type="hidden" name="done" value={t.done ? "0" : "1"} />
                      <Marcador type="submit" done={t.done} aria-label={t.done ? `Reabrir ${t.name}` : `Concluir ${t.name}`} />
                    </form>
                  )}
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className={`text-sm ${t.done ? "text-muted line-through" : "text-fg"}`}>{t.name}</p>
                    {t.due && <div className="flex flex-wrap items-center gap-2">
                      <span className={`text-xs ${!ehProva(t) && !t.done && t.due < now ? "text-down" : "text-muted"}`}>{ehProva(t) ? new Date(`${t.due}T12:00:00`).toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit" }) : dateLabel(t.due)}</span>
                      {!ehProva(t) && !t.done && t.due < now && <span className="selo" data-estado="atrasado">Atrasado</span>}
                    </div>}
                  </div>
                </Linha>
              ))}
            </ul>
          </Card>
        )}
        {all.length === 0 && <Card className="space-y-2 text-sm">
          <p className="font-medium text-fg">Nenhuma tarefa.</p>
          <p className="text-muted">Use o formulário abaixo para anotar o próximo passo do estágio.</p>
        </Card>}
        <form action={addTask} className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,10rem)]">
          <input type="hidden" name="area" value="trabalho" />
          <label className="min-w-0 space-y-2">
            <span className="block text-sm text-muted">Nova tarefa</span>
            <input name="title" placeholder="Nova tarefa" aria-label="Nova tarefa do trabalho" className="w-full" autoComplete="off" required />
          </label>
          <label className="min-w-0 space-y-2">
            <span className="block text-sm text-muted">Prazo</span>
            <input name="due" type="date" aria-label="Prazo" className="w-full" />
          </label>
          <button className="btn-secondary justify-self-start sm:col-span-2">Adicionar</button>
        </form>
      </section>

      <section className="space-y-3">
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="section">Dúvidas pra levar</h2>
          <span className="text-sm text-muted">{qs.length || ""}</span>
        </div>
        {take && qs.length > 0 && <p className="text-sm text-muted">Próxima presencial: {take === now ? "hoje" : `${dow(take)}, ${dateLabel(take)}`}{boss && ` · com o ${boss}`}</p>}
        {qs.length ? (
          <Card className="lista-agrupada">
            <ul>
              {qs.map((q) => <Toggle key={`${q.file}:${q.line}`} x={q} sub={q.date === now ? undefined : dateLabel(q.date)} />)}
            </ul>
          </Card>
        ) : <Card className="space-y-2 text-sm">
          <p className="font-medium text-fg">Nenhuma dúvida aberta.</p>
          <p className="text-muted">Anote no diário como “Dúvida” e ela aparece aqui até você marcar.</p>
        </Card>}
      </section>

      <section className="space-y-3">
        <h2 className="section">Referência</h2>
        <Card>
          <details>
            <summary className={resumo}>Ver tudo: referência, consultas e glossário</summary>
            <div className="min-w-0 space-y-8 pt-4">
              <Reference queries={queries()} terms={terms()} />
              <details>
                <summary className={resumo}>Antes de mandar uma consulta</summary>
                <Card className="lista-agrupada mt-3">
                  <ol aria-label="Antes de mandar uma consulta">
                    {PREFLIGHT.map((x, i) => <Linha key={x} as="li"><span className="text-sm text-fg">{i + 1}. {x}</span></Linha>)}
                  </ol>
                </Card>
              </details>
              <div className="grid min-w-0 gap-6">
                <details className="min-w-0">
                  <summary className={resumo}>Salvar consulta</summary>
                  <form action={addQuery} className="mt-3 space-y-4">
                    <label className="block space-y-2">
                      <span className="block text-sm text-muted">Nome da consulta</span>
                      <input name="title" placeholder="Nome (ex.: vendas por cliente no mês)" aria-label="Nome da consulta" className="w-full" required maxLength={80} autoComplete="off" />
                    </label>
                    <label className="block space-y-2">
                      <span className="block text-sm text-muted">Pra que serve (opcional)</span>
                      <input name="note" placeholder="Pra que serve (opcional)" aria-label="Pra que serve" className="w-full" maxLength={300} autoComplete="off" />
                    </label>
                    <label className="block space-y-2">
                      <span className="block text-sm text-muted">SQL</span>
                      <textarea name="sql" placeholder="SELECT …" aria-label="SQL" required rows={5} spellCheck={false}
                        className="min-h-11 w-full max-w-full border border-muted bg-panel px-3 py-2.5 font-sans text-base text-fg transition-colors placeholder:text-muted focus:border-accent [border-radius:var(--radius-card)]" />
                    </label>
                    <button className="btn-secondary">Salvar</button>
                  </form>
                </details>
                <details className="min-w-0">
                  <summary className={resumo}>Novo termo</summary>
                  <form action={addTerm} className="mt-3 space-y-4">
                    <label className="block space-y-2">
                      <span className="block text-sm text-muted">Termo</span>
                      <input name="term" placeholder="Sigla, tabela ou sistema" aria-label="Termo" className="w-full" required maxLength={60} autoComplete="off" />
                    </label>
                    <label className="block space-y-2">
                      <span className="block text-sm text-muted">Significado</span>
                      <input name="meaning" placeholder="O que é" aria-label="Significado" className="w-full" required maxLength={300} autoComplete="off" />
                    </label>
                    <button className="btn-secondary">Adicionar</button>
                  </form>
                </details>
              </div>
            </div>
          </details>
        </Card>
      </section>
    </div>
  );
}

function Entries({ sections, compact }: { sections: Record<string, Item[]>; compact?: boolean }) {
  const groups = Object.values(SECTIONS).filter((s) => sections[s]?.length);
  if (!groups.length) return null;
  const entries = (
    <ul className={compact ? "min-w-0 space-y-4" : ""}>
      {groups.map((s) => (
        <li key={s} className={compact ? "min-w-0" : "linha"}>
          <div className="min-w-0 space-y-2 py-2">
            <h3 className="text-sm font-medium text-fg">{s}</h3>
            <ul className="space-y-1 text-sm leading-relaxed">
              {sections[s].map((x) => <li key={x.line} className={x.done ? "text-muted line-through" : "text-fg"}>{x.text}</li>)}
            </ul>
          </div>
        </li>
      ))}
    </ul>
  );
  return compact ? entries : <Card className="lista-agrupada">{entries}</Card>;
}

function Toggle({ x, sub }: { x: Item; sub?: string }) {
  return (
    <Linha as="li" className="flex-wrap">
      <form action={toggleItem} className="shrink-0">
        <input type="hidden" name="file" value={x.file} />
        <input type="hidden" name="line" value={x.line} />
        <input type="hidden" name="text" value={x.text} />
        <Marcador type="submit" done={!!x.done} aria-label={x.done ? `Desmarcar ${x.text}` : `Marcar ${x.text}`} />
      </form>
      <span className={`min-w-0 flex-1 text-sm ${x.done ? "text-muted" : "text-fg"}`}>{x.text}</span>
      {sub && <span className="text-xs text-muted">{sub}</span>}
    </Linha>
  );
}
