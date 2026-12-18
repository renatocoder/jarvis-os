import Link from "next/link";
import { connection } from "next/server";
import { abertas, courses, dayName, ehProva, proximaProva, provasAbertas, tasks, today, when } from "@/lib/life";
import { ago, dateLabel, openClose } from "@/lib/format";
import { moodleAuth } from "@/lib/moodle";
import { faculStatus } from "@/lib/facul-sync";
import { connect, connectEspaco, syncEspaco, syncNow } from "./actions";
import { eaConnected, eaState } from "@/lib/espaco-aluno";
import { CopyButton } from "@/components/Client";
import { FaltasBar, Mencoes, Rooms, slug } from "@/components/Facul";
import { Card, Linha, Title } from "@/components/ui";

export default async function Faculdade() {
  await connection();
  const now = today();
  const weekday = new Date(`${now}T12:00:00`).getDay();
  const cs = courses().filter((c) => c.active);
  const allTasks = tasks().filter((t) => t.course);
  const open = abertas(allTasks);
  const exams = provasAbertas(allTasks);
  const next = [...open.filter((t) => t.due && t.due >= now), ...exams.filter((t) => t.due)].sort((a,b) => (a.due ?? "").localeCompare(b.due ?? "")).slice(0, 6);
  const semester = cs[0]?.semester;
  const { moodle, ea } = faculStatus();
  const boletos = eaConnected() ? eaState().boletos ?? [] : [];

  return (
    <div className="container-leitura min-w-0 [overflow-wrap:anywhere]">
      <Title sub={semester ? `Semestre ${semester} · ${cs.length} matérias` : undefined}>Faculdade</Title>

      <section className="mb-8">
        <h2 className="section mb-3">Próximas entregas e provas</h2>
        {next.length ? (
          <ul className="card lista-agrupada">
            {next.map((t) => (
              <Linha as="li" key={t.file} className="flex-wrap py-4">
                <div className="min-w-0 flex-1 basis-48">
                  <div className="flex flex-wrap items-center gap-2 text-base font-medium">{ehProva(t) && <span className="selo">Prova</span>}{t.name}</div>
                  <div className="mt-1 text-sm text-muted">{[t.course, ehProva(t) && t.due ? new Date(`${t.due}T12:00:00`).toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit" }) : openClose(t)].filter(Boolean).join(" · ")}</div>
                </div>
                <span className={`shrink-0 text-sm ${when(t) === "Hoje" ? "text-ink" : "text-muted"}`}>
                  {when(t) === "Hoje" ? `hoje${t.closes ? ` ${t.closes.slice(11, 16)}` : ""}` : dateLabel(t.due!)}
                </span>
              </Linha>
            ))}
          </ul>
        ) : (
          <Card className="space-y-3">
            <p className="font-medium text-fg">Nenhuma prova ou entrega com prazo marcado.</p>
            <p className="text-sm text-muted">Sincronize para buscar os prazos mais recentes do Moodle.</p>
            {moodleAuth() ? <form action={syncNow}><button className="btn-secondary">Sincronizar faculdade</button></form> : <Link href="#conexoes" className="btn-secondary">Abrir Conexões</Link>}
          </Card>
        )}
      </section>

      <section className="mb-8">
        <h2 className="section mb-3">Aulas da semana</h2>
        <div className="card lista-agrupada grid grid-cols-1 md:grid-cols-5">
          {[1, 2, 3, 4, 5].map((d) => {
            const day = cs.filter((c) => c.day === d);
            return (
              <Linha key={d} className="min-w-0 md:[&::before]:hidden">
                <div className={`w-full min-w-0 rounded-xl p-2 ${d === weekday ? "bg-raised" : ""}`}>
                  <div className={`mb-2 text-sm first-letter:uppercase ${d === weekday ? "font-medium text-ink" : "text-muted"}`}>{dayName(d)}{d === weekday && " · hoje"}</div>
                  {day.length ? day.map((c) => (
                    <Link key={c.file} href={`/faculdade/${slug(c.name)}`} className="block min-h-11 py-2 hover:text-ink">
                      <div className="text-xs text-muted">{c.time}</div>
                      <div className="text-sm leading-snug">{c.name}</div>
                      <div className="mt-0.5"><Rooms c={c} compact /></div>
                    </Link>
                  )) : <p className="text-sm text-muted">Sem aula</p>}
                </div>
              </Linha>
            );
          })}
        </div>
        {cs.some((c) => c.day == null) && (
          <p className="mt-2 text-sm text-muted">Virtual: {cs.filter((c) => c.day == null).map((c) => c.name).join(", ")}</p>
        )}
      </section>

      <h2 className="section mb-3">Matérias</h2>
      <div className="card lista-agrupada mb-8">
        {cs.map((c) => {
          const isToday = c.day === weekday;
          const mine = open.filter((t) => t.course === c.name);
          const mineExams = exams.filter((t) => t.course === c.name);
          const nextDue = mine.find((t) => t.due && t.due >= now);
          const nextExam = proximaProva(mineExams, now);
          return (
            <Linha key={c.file}>
              <Link href={`/faculdade/${slug(c.name)}`} className="min-h-11 min-w-0 flex-1 space-y-4 py-4 hover:bg-raised">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-[1.0625rem] font-semibold text-ink">{c.name}</div>
                    <div className="mt-0.5 text-sm text-muted">{c.teacher}</div>
                    <div className="mt-0.5 text-sm text-muted first-letter:uppercase">{c.day != null ? `${dayName(c.day)} ${c.time}` : c.time}</div>
                    <div className="mt-1.5"><Rooms c={c} /></div>
                  </div>
                  {isToday && <span className="selo">Hoje</span>}
                </div>
                <FaltasBar c={c} />
                <Mencoes c={c} />
                <div aria-hidden="true" className="h-px bg-line" />
                <div className="text-sm text-muted">
                  {nextDue ? <>Próxima entrega: <span className="text-fg">{nextDue.name}</span> · {dateLabel(nextDue.due!)}</> : "Nenhuma entrega pendente"}
                  {nextExam && <div>Próxima prova: <span className="text-fg">{nextExam.name}</span> · {dateLabel(nextExam.due!)}</div>}
                  {mine.length > 0 && <div>{mine.length === 1 ? "1 aberta" : `${mine.length} abertas`}</div>}
                </div>
              </Link>
            </Linha>
          );
        })}
        {!cs.length && <Linha><div className="space-y-3 py-4"><p className="font-medium text-fg">Nenhuma matéria conectada.</p><p className="text-sm text-muted">Abra Conexões e sincronização abaixo para conectar a faculdade.</p><Link href="#conexoes" className="btn-secondary">Abrir Conexões</Link></div></Linha>}
      </div>
      {boletos.length > 0 && (
        <section className="mb-8">
          <h2 className="section mb-2">Mensalidade</h2>
          <ul className="card lista-agrupada">
            {boletos.map((b) => (
              <Linha as="li" key={b.id} className="flex-wrap justify-between py-4">
                <div className="min-w-0">
                  <div className="text-base">{b.month} · <span className="valor tabular-nums text-ink">{b.value}</span></div>
                  <div className={`text-xs ${b.due < now ? "text-down" : b.due === now ? "text-ink" : "text-muted"}`}>
                    {b.due < now ? `venceu ${dateLabel(b.due)}` : b.due === now ? "vence hoje" : `vence ${dateLabel(b.due)}`}
                  </div>
                </div>
                {b.barcode && <div className="[&>button]:min-h-11 [&>button]:min-w-11"><CopyButton text={b.barcode}>Copiar código</CopyButton></div>}
              </Linha>
            ))}
          </ul>
        </section>
      )}

      <details id="conexoes" className="mt-8">
        <summary className="hit min-h-11 cursor-pointer py-3 text-sm font-medium">Conexões e sincronização</summary>
        <div className="pilha mb-6">
        {moodleAuth() ? (
          <form action={syncNow} className="card flex flex-wrap items-center justify-between gap-4 text-sm">
            {moodle?.error ? <p role="alert" className="text-fg">Moodle: {moodle.error}{moodle?.okAt && ` · atualizado ${ago(moodle.okAt)}`}</p> : <p className="text-muted">Conectado: {moodleAuth()!.map((a) => new URL(a.site).hostname.split(".")[0] === "salaonline" ? "Sala Online" : "Campus Online").join(" e ")}{moodle?.okAt && ` · atualizado ${ago(moodle.okAt)}`}</p>}
            <button className="btn-secondary">{moodle?.error ? "Tentar de novo" : "Sincronizar faculdade"}</button>
          </form>
        ) : (
          <form action={connect} className="card flex flex-wrap items-end gap-4">
            <p className="w-full text-sm text-muted">Conecte o Moodle da instituição para trazer prazos, entregas e notas. A senha vira um token e não é gravada.</p>
            {moodle?.error && <p role="alert" className="w-full text-sm text-fg">{moodle.error}</p>}
            <div className="min-w-0 flex-[1_1_12rem] space-y-2">
              <label htmlFor="moodle-user" className="block text-sm text-muted">Usuário do Moodle (RA)</label>
              <input id="moodle-user" name="user" autoComplete="username" className="min-h-11 w-full" required />
            </div>
            <div className="min-w-0 flex-[1_1_12rem] space-y-2">
              <label htmlFor="moodle-pass" className="block text-sm text-muted">Senha do Moodle</label>
              <input id="moodle-pass" name="pass" type="password" autoComplete="current-password" className="min-h-11 w-full" required />
            </div>
            <button className={moodle?.error ? "btn-secondary" : "btn-primary"}>{moodle?.error ? "Tentar de novo" : "Conectar"}</button>
          </form>
        )}

        {eaConnected() && !ea?.error ? (
          <form action={syncEspaco} className="card flex flex-wrap items-center justify-between gap-4 text-sm">
            <span className="text-muted">Espaço Aluno conectado{ea?.okAt && ` · atualizado ${ago(ea.okAt)}`}</span>
            <button className="btn-secondary">Sincronizar Espaço Aluno</button>
          </form>
        ) : (
          <form action={connectEspaco} className="card flex flex-wrap items-center justify-between gap-4 text-sm">
            {ea?.error ? <p role="alert" className="text-fg">Espaço Aluno: {ea.error}</p> : <p className="text-muted">Espaço Aluno: horário, faltas, menções e boletos. Abre uma janela no PC pra você entrar.</p>}
            <button className="btn-secondary">
              {ea?.error ? "Tentar de novo" : "Conectar Espaço Aluno"}
            </button>
          </form>
        )}
        </div>
      </details>
    </div>
  );
}
