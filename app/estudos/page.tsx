import { connection } from "next/server";
import Link from "next/link";
import { BOOK_SECTIONS, bookInfos, books, clean, LIVROS, LIVROS_DIR, nextSql, noteFile, progress, SOURCES, studyNotes, studyWeek, topics } from "@/lib/estudos";
import { obsidianUrl } from "@/lib/grafo";
import { today } from "@/lib/life";
import { Card, Hero, Linha, Marcador, Title } from "@/components/ui";
import { bookPage, logSession, moveBookAction, newNote, toggleTopic, undoSession } from "./actions";

const btn = "btn-primary";
const small = "btn-secondary hit";
const h = (min: number) => `${Math.floor(min / 60)}h${String(min % 60).padStart(2, "0")}`;
// Próximo passo de cada seção de livros: [rótulo do botão, seção de destino].
const NEXT: Record<string, [string, string] | undefined> = { "Próxima leitura": ["Começar", "Lendo"], "Quero ler": ["Começar", "Lendo"], Lendo: ["Terminei", "Li"] };

// Estudos: o que já domino e o que falta, marcado direto nos checklists do Obsidian.
export default async function Estudos({ searchParams }: PageProps<"/estudos">) {
  await connection();
  const q = String((await searchParams).q ?? "");
  const found = studyNotes(q);
  const infos = bookInfos();
  const groups = topics();
  const next = nextSql();
  const wk = studyWeek(today());
  const shelf = books();
  const pct = Math.min(100, Math.round((wk.minutes / wk.goal) * 100));

  return (
    <div className="container-leitura min-w-0 [overflow-wrap:anywhere]">
      <Title sub={next ? `Próximo em SQL: ${next.text}` : "SQL em dia"}>Estudos</Title>

      <section className="mb-8 space-y-4" aria-labelledby="semana-estudos">
        <div className="card-hero space-y-4">
          <h2 id="semana-estudos" className="section">Esta semana</h2>
          <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <Hero className="text-3xl sm:text-4xl">{h(wk.minutes)}</Hero>
            <span className="text-sm text-muted">de {h(wk.goal)}</span>
          </div>
          <progress className="progresso" value={pct} max={100} aria-label="Meta da semana" />
          <p className="text-sm text-muted">{wk.days} {wk.days === 1 ? "dia" : "dias"} com estudo{wk.streak > 1 ? ` · ${wk.streak} seguidos` : ""}</p>
        </div>
        <div className="pilha">
        {wk.recent.length > 0 ? (
          <ul className="card lista-agrupada text-sm" aria-label="Sessões recentes">
            {wk.recent.map((x, i) => (
              <Linha as="li" key={i} className="flex-wrap justify-between">
                <span className="min-w-0 flex-1 basis-40">{x.topic}</span>
                <div className="flex flex-wrap items-center gap-1 text-muted">
                  <span className="tabular-nums">{x.date.slice(8)}/{x.date.slice(5, 7)} · {x.min} min</span>
                  <form action={undoSession}>
                    <input type="hidden" name="date" value={x.date} /><input type="hidden" name="min" value={x.min} /><input type="hidden" name="topic" value={x.topic} />
                    <button aria-label={`Desfazer ${x.topic}, ${x.min} min`} title="Desfazer" className="btn-ghost hit grid min-h-[var(--hit)] min-w-[var(--hit)] place-items-center">
                      <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden><path d="M6 6l12 12M18 6L6 18" /></svg>
                    </button>
                  </form>
                </div>
              </Linha>
            ))}
          </ul>
        ) : (
          <Card className="space-y-2">
            <p className="font-medium text-fg">Nenhuma sessão recente.</p>
            <p className="text-sm text-muted">Abra “Registrar sessão” abaixo para registrar o que estudou e acompanhar sua meta.</p>
          </Card>
        )}
        <details className="card">
          <summary className="hit min-h-11 flex cursor-pointer items-center text-sm">+ Registrar sessão</summary>
          <form action={logSession} className="mt-3 flex flex-wrap items-end gap-3">
            <label className="min-w-0 flex-1 basis-40 space-y-2 text-sm text-muted">
              <span className="block">Assunto</span>
              <input name="topic" placeholder="O que estudou?" className="w-full min-w-0" autoComplete="off" required maxLength={80} />
            </label>
            <label className="min-w-0 space-y-2 text-sm text-muted">
              <span className="block">Duração</span>
              <select name="min" defaultValue="60" className="w-full min-w-0">
                {[20, 30, 45, 60, 90, 120, 180].map((m) => <option key={m} value={m}>{m} min</option>)}
              </select>
            </label>
            <button className={btn}>Registrar</button>
          </form>
        </details>
        </div>
      </section>

      <section className="mb-8">
        <h2 className="section mb-3">Livros</h2>
        {BOOK_SECTIONS.every((s) => !shelf[s].length) && (
          <Card className="space-y-3">
            <p className="font-medium text-fg">Nenhum livro na estante.</p>
            <p className="text-sm text-muted">Adicione uma leitura à sua lista para acompanhar as páginas por aqui.</p>
            <a href={obsidianUrl(LIVROS)} className="btn-secondary">Adicionar no Obsidian</a>
          </Card>
        )}
        <div className="pilha">
          {BOOK_SECTIONS.map((sec) => {
            const list = shelf[sec];
            if (!list.length) return null;
            const step = NEXT[sec];
            return (
              <details key={sec} open={sec === "Lendo" || undefined} className="card lista-agrupada">
                <summary className="hit min-h-11 flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-base font-medium">
                  <span>{sec}</span><span className="selo">{list.length}</span>
                </summary>
                <ul>
                  {list.map((b, i) => {
                    const info = infos.get(clean(b.title));
                    const total = b.total ?? info?.paginas ?? null;
                    return (
                    <Linha as="li" key={b.line} className="flex flex-wrap items-center gap-2 py-2.5">
                      <span className="min-w-0 flex-1 basis-40 text-base">
                        <Link href={`/estudos/nota?f=${encodeURIComponent(noteFile(LIVROS_DIR, b.title))}`} className="hit hover:underline">{b.title}</Link>
                        {info?.autor && <span className="text-muted"> · {info.autor}</span>}
                        {b.page != null && <span className="text-muted"> · pág. {b.page}{total ? `/${total}` : ""}</span>}
                        {sec === "Lendo" && b.page != null && total ? <progress className="progresso mt-2" value={Math.min(100, Math.round((b.page / total) * 100))} max={100} aria-label={`Progresso de ${b.title}`} /> : null}
                      </span>
                      {sec === "Lendo" && (
                        <form action={bookPage} className="flex min-w-0 flex-wrap items-end gap-2">
                          <input type="hidden" name="line" value={b.line} /><input type="hidden" name="text" value={b.text} />{total ? <input type="hidden" name="total" value={total} /> : null}
                          <label className="min-w-0 space-y-2 text-sm text-muted">
                            <span className="block">Página atual</span>
                            <input name="page" type="number" min={0} max={5000} placeholder="pág." aria-label={`Página atual de ${b.title}`} className="w-20 max-w-full" required />
                          </label>
                          <button className={small}>Salvar</button>
                        </form>
                      )}
                      {i > 0 && (sec === "Próxima leitura" || sec === "Quero ler") && (
                        <form action={moveBookAction}>
                          <input type="hidden" name="line" value={b.line} /><input type="hidden" name="text" value={b.text} /><input type="hidden" name="to" value={sec} /><input type="hidden" name="top" value="1" />
                          <button className={small} aria-label={`Passar ${b.title} pra frente da fila`}>Pra frente</button>
                        </form>
                      )}
                      {step && (
                        <form action={moveBookAction}>
                          <input type="hidden" name="line" value={b.line} /><input type="hidden" name="text" value={b.text} /><input type="hidden" name="to" value={step[1]} />
                          <button className={small}>{step[0]}</button>
                        </form>
                      )}
                    </Linha>
                    );
                  })}
                </ul>
              </details>
            );
          })}
        </div>
      </section>

      <section className="mb-8">
        <h2 className="section mb-3 flex flex-wrap items-center gap-2">Notas {found.length > 0 && <span className="selo">{found.length}</span>}</h2>
        <form className="mb-4 flex flex-wrap items-end gap-3" role="search">
          <label className="min-w-0 flex-1 basis-40 space-y-2 text-sm text-muted">
            <span className="block">Buscar nas notas</span>
            <input name="q" defaultValue={q} placeholder="Assunto ou trecho" type="search" className="w-full min-w-0" autoComplete="off" />
          </label>
          <button className={small}>Buscar</button>
        </form>
        <div className="pilha">
        {found.length > 0 && (
          <ul className="card lista-agrupada">
            {found.map((n) => (
              <Linha as="li" key={n.file}>
                <Link href={`/estudos/nota?f=${encodeURIComponent(n.file)}`} className="hit block min-w-0 flex-1 py-3">
                  <span className="block text-base">{n.name}</span>
                  {n.preview && <span className="mt-1 block text-sm text-muted">{n.preview}</span>}
                </Link>
              </Linha>
            ))}
          </ul>
        )}
        {found.length === 0 && (
          <Card className="space-y-3">
            <p className="font-medium text-fg">{q ? "Nenhuma nota com isso." : "Nenhuma nota ainda."}</p>
            <p className="text-sm text-muted">{q ? "Busque outro assunto ou limpe a busca para ver todas as notas." : "Abra “Criar nota” abaixo para guardar um assunto que quer estudar."}</p>
            {q && <Link href="/estudos" className="btn-secondary">Limpar busca</Link>}
          </Card>
        )}
        <details className="card">
          <summary className="hit min-h-11 flex cursor-pointer items-center text-sm">+ Criar nota</summary>
          <form action={newNote} className="mt-3 flex flex-wrap items-end gap-3">
            <label className="min-w-0 flex-1 basis-40 space-y-2 text-sm text-muted">
              <span className="block">Assunto da nova nota</span>
              <input name="title" placeholder="Nova nota (assunto)" className="w-full min-w-0" autoComplete="off" required maxLength={80} />
            </label>
            <button className="btn-secondary">Criar</button>
          </form>
        </details>
        </div>
      </section>

      <div className="space-y-8">
        {SOURCES.map((src) => {
          const mine = groups.filter((g) => g.source === src.title);
          const all = progress(mine.flatMap((g) => g.items));
          return (
            <section key={src.file}>
              <h2 className="section mb-3 flex flex-wrap items-center gap-2">{src.title} <span className="selo">{all.done}/{all.total}</span></h2>
              {mine.length === 0 && (
                <Card className="space-y-3">
                  <p className="font-medium text-fg">Nenhum tópico de estudo.</p>
                  <p className="text-sm text-muted">Adicione tópicos à lista de {src.title} para marcar o que já domina.</p>
                  <a href={obsidianUrl(src.file)} className="btn-secondary">Adicionar tópicos no Obsidian</a>
                </Card>
              )}
              <div className="pilha">
                {mine.map((g) => {
                  const p = progress(g.items);
                  return (
                    <details key={g.section} open={src.title === "SQL" || undefined} className="card lista-agrupada">
                      <summary className="hit min-h-11 flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-base font-medium">
                        <span>{g.section}</span>
                        <span className="selo shrink-0">{p.done}/{p.total}</span>
                      </summary>
                      <ul>
                        {g.items.map((x) => (
                          <Linha as="li" key={x.line}>
                            <form action={toggleTopic} className="flex min-h-11 w-full items-center gap-3">
                              <input type="hidden" name="file" value={x.file} />
                              <input type="hidden" name="line" value={x.line} />
                              <input type="hidden" name="text" value={x.text} />
                              <Marcador type="submit" done={x.done} aria-label={x.done ? `Desmarcar ${x.text}` : `Marcar ${x.text}`} />
                              <span className={`min-w-0 text-base ${x.done ? "text-muted line-through" : "text-fg"}`}>{x.text}</span>
                            </form>
                          </Linha>
                        ))}
                      </ul>
                    </details>
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
