import { connection } from "next/server";
import Link from "next/link";
import { abertas, courses, ehProva, provasAbertas, tasks, today, when, type When } from "@/lib/life";
import { ago, dateLabel, openClose } from "@/lib/format";
import { googleConnected, googleReady, googleState } from "@/lib/google";
import { AutoForm } from "@/components/Client";
import { Card, Linha, Marcador, Title } from "@/components/ui";
import { ApagarTarefa } from "@/components/ApagarTarefa";
import { addTask, setDone, syncGoogleNow } from "./actions";
import { isDate } from "@/lib/life";
import { CalendarioMes } from "@/components/CalendarioMes";
import { Calendar, monday } from "@/components/Calendar";
import { DragTask } from "@/components/DragSlot";
import { calendarTasks, chipInfo } from "@/components/prova";

const ORDER: When[] = ["Atrasadas", "Hoje", "Próximos 7 dias", "Mais adiante", "Sem prazo"];
const one = (v: string | string[] | undefined) => (typeof v === "string" && v ? v : undefined);

export default async function Tarefas({ searchParams }: PageProps<"/tarefas">) {
  await connection();
  const sp = await searchParams;
  const course = one(sp.materia);
  const all = tasks().filter((t) => !course || t.course === course);
  const open = abertas(all);
  const exams = provasAbertas(all);
  const done = all.filter((t) => t.done && !ehProva(t));
  const groups = ORDER.map((w) => [w, open.filter((t) => when(t) === w)] as const).filter(([, xs]) => xs.length);
  const names = courses().map((c) => c.name);
  const list = sp.ver === "lista";
  const dataQ = one(sp.data) ?? one(sp.semana);
  const data = dataQ && isDate(dataQ) ? dataQ : today();
  const vista = list ? "lista" : sp.vista === "dia" || sp.vista === "mes" ? sp.vista : "semana";
  const week = vista === "dia" ? data : monday(data);
  const base = `/tarefas${course ? `?materia=${encodeURIComponent(course)}` : ""}`;
  const view = (v: "lista" | "dia" | "semana" | "mes") => `/tarefas?${new URLSearchParams({ ...(course ? { materia: course } : {}), ...(v === "lista" ? { ver: "lista" } : { vista: v }) })}`;
  const late = open.filter((t) => when(t) === "Atrasadas");
  const undated = open.filter((t) => !t.due);
  const undatedExams = exams.filter((t) => !t.due);
  const g = googleState();

  return (
    <>
      <Title sub={`${open.length} abertas · ${done.length} feitas`}>Tarefas</Title>

      <details className="mb-6">
        <summary className="btn-primary w-fit cursor-pointer list-none [&::-webkit-details-marker]:hidden" aria-label="Nova tarefa">+ Nova tarefa</summary>
        <form action={addTask} className="card mt-4 flex flex-wrap items-end gap-4">
          <label className="flex min-w-0 flex-[2_1_14rem] flex-col gap-2 text-sm text-muted">
            Tarefa
            <input id="nova-tarefa" name="title" placeholder="Nova tarefa" aria-label="Nova tarefa" className="w-full" autoComplete="off" required />
          </label>
          <label className="flex min-w-0 flex-[1_1_9rem] flex-col gap-2 text-sm text-muted">
            Prazo
            <input name="due" type="date" aria-label="Prazo" className="w-full" />
          </label>
          <label className="flex min-w-0 flex-[1_1_10rem] flex-col gap-2 text-sm text-muted">
            Hora do aviso (com prazo)
            <input name="time" type="time" aria-label="Hora do aviso (precisa de prazo)" className="w-full" />
          </label>
          <label className="flex min-w-0 flex-[1_1_12rem] flex-col gap-2 text-sm text-muted">
            Matéria
            <select name="course" aria-label="Matéria" defaultValue={course ?? ""} className="w-full">
              <option value="">Sem matéria</option>
              {names.map((n) => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
          <button className="btn-secondary">Adicionar</button>
        </form>
      </details>

      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <AutoForm className="min-w-0 max-w-full">
          {list && <input type="hidden" name="ver" value="lista" />}
          <select name="materia" defaultValue={course ?? ""} aria-label="Filtrar por matéria" className="max-w-full">
            <option value="">Todas as tarefas</option>
            {names.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </AutoForm>
        <nav className="segmentado" aria-label="Visualização">
          {(["dia", "semana", "mes", "lista"] as const).map((v) => (
            <Link key={v} href={view(v)} aria-current={vista === v ? "page" : undefined} className="chip">{{ dia: "Hoje", semana: "Semana", mes: "Mês", lista: "Lista" }[v]}</Link>
          ))}
        </nav>
      </div>

      {!list ? (
        <div className="min-w-0 space-y-8">
          {late.length > 0 && (
            <section className="container-leitura">
              <h2 className="section mb-3 !text-muted">Atrasadas</h2>
              <Card className="lista-agrupada"><ul>{late.map((t) => <Row key={t.file} t={t} late drag />)}</ul></Card>
            </section>
          )}
          {vista === "mes"
            ? <CalendarioMes ym={data.slice(0, 7)} tasks={calendarTasks(all, today())} events={g.events ?? []} base={base} />
            : <Calendar week={week} n={vista === "dia" ? 1 : 7} tasks={calendarTasks(all, today())} events={g.events ?? []} base={base} />}
          {(undated.length > 0 || undatedExams.length > 0) && (
            <p className="text-sm text-muted">
              <Link href={view("lista")} className="underline-offset-4 hover:text-fg hover:underline">{undated.length + undatedExams.length} sem prazo</Link> não aparecem no calendário.{undatedExams.length > 0 && ` (${undatedExams.length} delas provas)`}
            </p>
          )}
          {exams.length > 0 && <section className="container-leitura"><h2 className="section mb-3 !text-muted">Provas</h2><Card className="lista-agrupada"><ul>{exams.map((t) => <Row key={t.file} t={t} />)}</ul></Card></section>}
          <GoogleBar />
        </div>
      ) : (
      <div className="container-leitura space-y-8">
        <div className="pilha">
          {groups.map(([w, xs]) => (
            <section key={w} className="card lista-agrupada">
              <h2 className="section !text-muted px-4 pb-2 pt-4">{w}</h2>
              <ul>{xs.map((t) => <Row key={t.file} t={t} late={w === "Atrasadas"} />)}</ul>
            </section>
          ))}
          {!open.length && <section className="card space-y-3">
            <h2 className="text-base font-semibold">Nada aberto</h2>
            <p className="text-sm text-muted">Crie uma tarefa para organizar o próximo passo.</p>
            <a href="#nova-tarefa" className="btn-secondary">Nova tarefa</a>
          </section>}
          {exams.length > 0 && <section className="card lista-agrupada"><h2 className="section !text-muted px-4 pb-2 pt-4">Provas</h2><ul>{exams.map((t) => <Row key={t.file} t={t} />)}</ul></section>}
        </div>
        {done.length > 0 && (
          <details className="group">
            <summary className="section flex min-h-11 cursor-pointer items-center text-muted hover:text-fg">Feitas ({done.length})</summary>
            <Card className="lista-agrupada mt-3"><ul>{done.map((t) => <Row key={t.file} t={t} />)}</ul></Card>
          </details>
        )}
      </div>
      )}
    </>
  );
}

// Linha do Google: chave faltando → onde configurar; sem conexão → conectar (pelo PC); conectado → status e sincronizar.
function GoogleBar() {
  if (!googleReady()) return <section className="card space-y-3" aria-label="Google Agenda">
    <h2 className="text-base font-semibold">Google Agenda indisponível</h2>
    <p className="text-sm text-muted">A conexão com o Google ainda precisa ser configurada no computador.</p>
    <details>
      <summary className="btn-secondary cursor-pointer">Como conectar</summary>
      <p className="mt-3 break-words text-sm text-muted">No computador, configure as credenciais OAuth do Google no arquivo .env.local do Jarvis. Depois, volte aqui para conectar sua agenda.</p>
    </details>
  </section>;
  if (!googleConnected()) return (
    <section className="card space-y-3" aria-label="Google Agenda">
      <h2 className="text-base font-semibold">Conecte sua agenda</h2>
      <p className="text-sm text-muted">Veja seus eventos aqui e envie tarefas com prazo ao Google Agenda. Conecte pelo computador.</p>
      <a href="/api/google" className="btn-secondary">Conectar Google Agenda</a>
    </section>
  );
  const g = googleState();
  return (
    <form action={syncGoogleNow} className="card flex flex-wrap items-center justify-between gap-4 text-sm">
      <span role={g.error ? "alert" : undefined} className={g.error ? "min-w-0 break-words text-fg" : "text-muted"}>
        {g.error ? `Google: ${g.error}` : "Google Agenda conectado"}{g.okAt && ` · atualizado ${ago(g.okAt)}`}
        {/* Em modo de teste o Google derruba a conexão a cada 7 dias: um clique reconecta (pelo PC). */}
        {g.error && <a href="/api/google" className="btn-secondary mt-3">Reconectar</a>}
      </span>
      <button className="btn-secondary">Sincronizar Google</button>
    </form>
  );
}

// Atrasadas (na Semana) dá pra arrastar até um dia do calendário: muda o prazo.
function Row({ t, late, drag }: { t: ReturnType<typeof tasks>[number]; late?: boolean; drag?: boolean }) {
  const info = chipInfo(t);
  const cls = "flex w-full min-w-0 items-center gap-2 py-1";
  const body = <>
    {info.mostraCirculo ? (
      <form action={setDone} className="shrink-0">
        <input type="hidden" name="file" value={t.file} />
        <input type="hidden" name="done" value={t.done ? "0" : "1"} />
        <Marcador type="submit" done={t.done} aria-label={t.done ? `Reabrir ${t.name}` : `Concluir ${t.name}`} />
      </form>
    ) : <span className="shrink-0 text-xs text-muted">{info.selo}</span>}
    <div className="min-w-0 flex-1">
      <div className={`break-words text-base ${t.done ? "text-muted line-through" : ""}`}>{t.name}</div>
      {(t.course || t.closes) && <div className="break-words text-sm text-muted">{[t.course, openClose(t)].filter(Boolean).join(" · ")}</div>}
      {late && info.mostraCirculo && !t.done && <span className="selo mt-2" data-estado="atrasado">Atrasado</span>}
      {t.due && <div className="mt-1 text-sm text-muted">{info.dataComDia ?? dateLabel(t.due)}{t.time ? ` · ${t.time}` : ""}</div>}
    </div>
    <ApagarTarefa file={t.file} name={t.name} />
  </>;
  return <Linha as="li">{drag ? <DragTask file={t.file} className={`${cls} cursor-grab`}>{body}</DragTask> : <div className={cls}>{body}</div>}</Linha>;
}
