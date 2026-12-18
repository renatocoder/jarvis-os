import Link from "next/link";
import { connection } from "next/server";
import { accounts, cardBills, totals } from "@/lib/data";
import { abertas, addDays, classesOn, ehProva, hourNow, nowHM, provasAbertas, routine, tasks, today, when } from "@/lib/life";
import { dateLabel } from "@/lib/format";
import { googleCanWrite, googleConnected, googleState } from "@/lib/google";
import { EventDialog, NewEventButton } from "@/components/EventDialog";
import { Card, Figure, Hero, Linha, Marcador, Title } from "@/components/ui";
import { Rooms } from "@/components/Facul";
import { HabitChips } from "@/components/Habits";
import { Pausa } from "@/components/Pausa";
import { pausaProps } from "@/lib/pausa";
import { dayPlan, habits, load } from "@/lib/saude";
import { workOn } from "@/lib/trabalho";
import { agendaHoje, type ItemHoje } from "@/lib/hoje";
import { setDone } from "./tarefas/actions";
import { generateRoutine, toggleBlock } from "./actions";

// Hoje: o que importa agora, de todas as áreas. Cada bloco leva para a área completa.
export default async function Hoje() {
  await connection();
  const now = today();
  const date = new Date(`${now}T12:00:00`).toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" });
  const hour = hourNow();
  const hello = hour < 12 ? "Bom dia" : hour < 18 ? "Boa tarde" : "Boa noite";

  const classes = classesOn(now);
  const work = workOn(now);
  const day = routine(now);
  const hm = nowHM();
  const events = (googleState().events ?? []).filter((e) => e.day === now);
  const dueToday = tasks().filter((x) => x.due === now && (!ehProva(x) || !x.done));
  const itens: ItemHoje[] = [
    ...(day ?? []).map((b): ItemHoje => ({ id: `r${b.line}`, tipo: "rotina", inicio: b.start, fim: b.end, titulo: b.text, feito: b.done, ref: b.line })),
    ...dueToday.map((t): ItemHoje => ({ id: t.file, tipo: ehProva(t) ? "prova" : "tarefa", inicio: t.time, fim: null, titulo: t.name, feito: t.done, ref: t.file })),
    ...events.map((e): ItemHoje => ({ id: e.id, tipo: "evento", inicio: e.start, fim: e.end, titulo: e.title, feito: false, ref: e.id })),
  ];
  const agenda = agendaHoje(itens, hm);
  const hs = habits(now, load());
  const dp = dayPlan(now);
  const allTasks = tasks();
  const ordinaryOpen = abertas(allTasks);
  const open = [...ordinaryOpen, ...provasAbertas(allTasks, now)];
  const urgent = open.filter((t) => ["Atrasadas", "Hoje", "Próximos 7 dias"].includes(when(t, now)));

  const hasBank = accounts().length > 0;
  const t = hasBank ? totals() : null;
  const in7 = addDays(now, 7);
  const bills = hasBank ? accounts().filter((a) => a.type === "CREDIT").flatMap((a) => cardBills(a.id)) : [];
  // Fatura aparece aqui só quando pede ação: vencida, fechada, ou aberta vencendo em até 7 dias.
  const bill = bills.find((b) => b.status === "Vencida") ?? bills.find((b) => b.status === "Fechada")
    ?? bills.find((b) => b.status === "Aberta" && b.due <= in7);

  return (
    <div className="container-leitura min-w-0">
      <div className="mb-8 md:mb-10">
        <p className="text-sm text-muted first-letter:uppercase">{date}</p>
        <Title className="!mb-0 mt-1">{hello}</Title>
      </div>

      <div className="space-y-8">
        {googleConnected() && <EventDialog canWrite={googleCanWrite()} />}
        {/* INICIO AGORA */}
        {agenda.agora && (
          <section className="card-hero">
            <h2 className="section mb-3">Agora</h2>
            <p className="text-sm tabular-nums text-muted">{agenda.agora.inicio}{agenda.agora.fim && `–${agenda.agora.fim}`}</p>
            <div className="flex items-center gap-3">
              <Hero className="min-w-0 flex-1 break-words text-3xl md:text-4xl">{agenda.agora.titulo}</Hero>
              <AgendaMarcador item={agenda.agora} date={now} />
            </div>
            {agenda.agora.feito && <p className="mt-2 text-sm text-muted">Feito</p>}
          </section>
        )}
        {/* FIM AGORA */}
        <section>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
            <h2 className="section">Próximos</h2>
            {googleConnected() && <span className="[&_button]:min-h-11 [&_button]:min-w-11 [&_button]:rounded-xl"><NewEventButton day={now} /></span>}
          </div>
          <Card className="lista-agrupada">
          <ul>
            {agenda.proximos.map((item) => (
              <Linha as="li" key={item.id} className="flex-wrap">
                <AgendaMarcador item={item} date={now} />
                <span className="min-w-0 flex-1 basis-1/2 break-words">{item.titulo}</span>
                {item.tipo === "prova" && <span className="selo">Prova</span>}
                <span className="shrink-0 text-sm tabular-nums text-muted">{item.inicio ?? "Sem horário"}</span>
              </Linha>
            ))}
          </ul>
          {!agenda.proximos.length && <div className="space-y-1 p-4">
            <p className="text-fg">Nada mais na agenda de hoje.</p>
            <p className="text-sm text-muted">Veja seus compromissos em Tarefas ou aproveite este tempo livre.</p>
            <Link href="/tarefas" className="btn-ghost">Abrir Tarefas</Link>
          </div>}
          </Card>
          {!day?.length && <form action={generateRoutine} className="mt-3">
            <input type="hidden" name="date" value={now} />
            <button className="btn-secondary">Gerar rotina</button>
          </form>}
          {agenda.restantes > 0 && <Link href="/tarefas" className="btn-ghost">Ver tudo ({agenda.restantes + agenda.proximos.length})</Link>}
        </section>
        <section>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
            <h2 className="section">Hábitos</h2>
            <Link href="/saude" className="btn-ghost" aria-label={`${hs.filter((h) => h.done).length} de ${hs.length} hábitos concluídos. Ver Saúde`}><span className="selo">{hs.filter((h) => h.done).length} de {hs.length}</span></Link>
          </div>
          <Card className="lista-agrupada">
          {(dp.lifts || dp.jiu) && <Linha><Link href="/saude" className="flex min-h-11 min-w-11 items-center break-words">Treino de hoje: {[dp.lifts?.name, dp.jiu && "Jiu-jitsu"].filter(Boolean).join(" + ")}</Link></Linha>}
          <HabitChips date={now} list={hs} />
          <Pausa date={now} {...pausaProps(now, hs)} linha />
          {!day?.length && <Linha>
            <div className="min-w-0 flex-1">
              <Link href="/faculdade" className="flex min-h-11 min-w-11 items-center">Aulas de hoje</Link>
              {classes.length ? classes.map((c) => <div key={c.file} className="py-2"><span>{c.name} · {c.time}</span><Rooms c={c} compact /></div>) : <p className="text-sm text-muted">Sem aula hoje.</p>}
              {work && <Link href="/trabalho" className="flex min-h-11 min-w-11 items-center break-words text-sm text-muted">Estágio {work.from}–{work.to} · {work.presencial ? `presencial${work.local ? ` (${work.local})` : ""}` : "remoto"}</Link>}
            </div>
          </Linha>}
          </Card>
        </section>
        <section>
          <h2 className="section mb-3">Tarefas</h2>
          <Card className="lista-agrupada">
            <Linha className="flex-wrap"><span className="min-w-0 flex-1">Atrasadas</span>
              {urgent.some((t) => when(t, now) === "Atrasadas")
                ? <span className="selo" data-estado="atrasado">Atrasado · {urgent.filter((t) => when(t, now) === "Atrasadas").length}</span>
                : <span className="text-sm text-muted">Nenhuma</span>}
            </Linha>
            <Linha><span className="min-w-0 flex-1">Para esta semana</span><span className="selo">{urgent.filter((t) => when(t, now) !== "Atrasadas").length}</span></Linha>
          </Card>
          <Link href="/tarefas" className="btn-ghost">Ver tudo ({open.length})</Link>
        </section>
        <section>
          <h2 className="section mb-3">Financeiro</h2>
          {t && (
            <Link href="/financeiro" className="card grid min-h-11 min-w-11 gap-6 break-words transition-colors hover:border-muted sm:grid-cols-2">
              <Figure label="Saldo em conta" value={t.bank} />
              {bill ? (
                <Figure label={bill.status === "Vencida" ? "Fatura vencida" : "Fatura a pagar"} value={bill.total}
                  sub={`vence ${dateLabel(bill.due)}`} alert={bill.status === "Vencida"} />
              ) : <Figure label="Patrimônio" value={t.net} />}
            </Link>
          )}
          {!hasBank && <Card className="space-y-2">
            <p className="text-fg">Nenhum banco conectado.</p>
            <p className="text-sm text-muted">Conecte uma conta para acompanhar seu saldo e suas faturas.</p>
            <Link className="btn-ghost" href="/financeiro">Abrir Financeiro</Link>
          </Card>}
        </section>
      </div>
    </div>
  );
}

// Mantém as mesmas ações de escrita da rotina e da lista de tarefas.
function AgendaMarcador({ item, date }: { item: ItemHoje; date: string }) {
  if (item.tipo !== "rotina" && item.tipo !== "tarefa") return null;
  const rotina = item.tipo === "rotina";
  return (
    <form action={rotina ? toggleBlock : setDone} className="shrink-0">
      {rotina ? <>
        <input type="hidden" name="date" value={date} />
        <input type="hidden" name="line" value={item.ref} />
      </> : <>
        <input type="hidden" name="file" value={item.ref} />
        <input type="hidden" name="done" value={item.feito ? "0" : "1"} />
      </>}
      <Marcador type="submit" done={item.feito} aria-label={`${rotina ? (item.feito ? "Desmarcar" : "Marcar feito") : (item.feito ? "Reabrir" : "Concluir")} ${item.titulo}`} />
    </form>
  );
}
