import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { abertas, courses, dayName, ehProva, provasAbertas, tasks, today } from "@/lib/life";
import { dateLabel, openClose } from "@/lib/format";
import { Linha, Title } from "@/components/ui";
import { Check } from "@/components/Calendar";
import { FaltasBar, Mencoes, Rooms } from "@/components/Facul";
import { acceptMoodle, changeDue } from "../actions";

// Uma matéria inteira: quem dá, quando e onde, faltas, menções e todas as atividades (do Moodle e manuais) com nota.
export default async function Materia({ params }: PageProps<"/faculdade/[materia]">) {
  await connection();
  const name = decodeURIComponent((await params).materia);
  const c = courses().find((x) => x.name === name);
  if (!c) notFound();
  const now = today();
  const all = tasks().filter((t) => t.course === c.name);
  const open = abertas(all);
  const exams = provasAbertas(all);
  const done = all.filter((t) => t.done && !ehProva(t)).sort((a, b) => (b.due ?? "").localeCompare(a.due ?? ""));

  return (
    <div className="container-leitura min-w-0 [overflow-wrap:anywhere]">
      <Link href="/faculdade" className="hit mb-4 inline-flex min-h-11 items-center text-sm text-muted hover:text-fg">‹ Faculdade</Link>
      <Title sub={[c.teacher, c.day != null ? `${dayName(c.day)} ${c.time}` : c.time].filter(Boolean).join(" · ")} aside={c.day === new Date(`${now}T12:00:00`).getDay() ? <span className="selo">Hoje</span> : undefined}>{c.name}</Title>

      <div className="pilha mb-8">
        <div className="card lista-agrupada">
        {c.rooms.length > 0 && (
          <Linha><div className="min-w-0 flex-1 py-4">
            <h2 className="label mb-2">{c.rooms.length > 1 ? "Salas" : "Sala"}</h2>
            <Rooms c={c} />
            {c.rooms.length > 1 && !c.next && <p className="mt-2 text-xs text-muted">O Espaço Aluno ainda não marcou a sala da próxima aula.</p>}
          </div></Linha>
        )}
        <Linha><div className="min-w-0 flex-1 space-y-4 py-4">
          <FaltasBar c={c} />
          {c.faltas == null && <p className="text-sm text-muted">Faltas aparecem depois de conectar o Espaço Aluno.</p>}
        </div></Linha>
        <Linha><div className="min-w-0 flex-1 py-4">
          <h2 className="label mb-2">Menções</h2>
          <Mencoes c={c} />
        </div></Linha>
        </div>

        <section className="card lista-agrupada">
          <h2 className="section px-4 pb-2 pt-4">Abertas ({open.length})</h2>
          {open.length ? <ul>{open.map((t) => <Row key={t.file} t={t} now={now} />)}</ul>
            : <div className="space-y-2 p-4 pt-2"><p className="text-fg">Nada aberto nesta matéria.</p><p className="text-sm text-muted">Confira as provas abaixo ou sincronize a faculdade em Conexões.</p><Link href="/faculdade#conexoes" className="btn-secondary">Abrir Conexões</Link></div>}
        </section>

        <section className="card lista-agrupada">
          <h2 className="section px-4 pb-2 pt-4">Provas</h2>
          {exams.length ? <ul>{exams.map((t) => <Row key={t.file} t={t} now={now} />)}</ul>
            : <div className="space-y-2 p-4 pt-2"><p className="text-fg">Nenhuma prova aberta.</p><p className="text-sm text-muted">Sincronize a faculdade para buscar novas datas.</p><Link href="/faculdade#conexoes" className="btn-secondary">Abrir Conexões</Link></div>}
        </section>

        {done.length > 0 && (
          <section className="card lista-agrupada">
            <h2 className="section px-4 pb-2 pt-4">Feitas ({done.length})</h2>
            <ul>{done.map((t) => <Row key={t.file} t={t} now={now} />)}</ul>
          </section>
        )}
      </div>
    </div>
  );
}

function Row({ t, now }: { t: ReturnType<typeof tasks>[number]; now: string }) {
  const prova = ehProva(t);
  const late = !prova && !t.done && t.due && t.due < now;
  return (
    <Linha as="li" className="flex-wrap py-3">
      {prova ? <span className="selo">Prova</span> : <Check t={t} />}
      <div className="min-w-0 flex-1 basis-40">
        <div className={`text-base font-medium ${t.done ? "text-muted line-through" : "text-fg"}`}>{t.name}</div>
        {(t.closes || t.due) && <div className={`mt-1 text-sm ${late ? "text-down" : "text-muted"}`}>{late && "Atrasada · "}{prova && t.due ? new Date(`${t.due}T12:00:00`).toLocaleDateString("pt-BR", { weekday: "short", day: "2-digit", month: "2-digit" }) : openClose(t) || `prazo ${dateLabel(t.due!)}`}</div>}
      </div>
      {!t.done && t.moodleDue && <form action={acceptMoodle} className="min-w-0 basis-full"><input type="hidden" name="file" value={t.file} /><button className="btn-secondary">Moodle mudou: {dateLabel(t.moodleDue)} · aceitar</button></form>}
      {!t.done && (t.course || false) && <form action={changeDue} className="flex min-w-0 basis-full flex-wrap items-end gap-3"><input type="hidden" name="file" value={t.file} /><div className="min-w-0 flex-1 basis-48 space-y-2"><label htmlFor={`prazo-${encodeURIComponent(t.file)}`} className="block text-sm text-muted">Nova data de {t.name}</label><input id={`prazo-${encodeURIComponent(t.file)}`} name="prazo" type="date" defaultValue={t.due ?? ""} required className="min-h-11 w-full max-w-full" /></div><button className="btn-secondary">Salvar</button></form>}
      {t.grade && <span className="shrink-0 text-sm font-medium text-ink">{t.grade}</span>}
    </Linha>
  );
}
