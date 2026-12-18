import { abertas, addDays, courses, dayName, ehProva, nowHM, provasAbertas, routine, tasks, today, type Task } from "./life.ts";
import { googleCanMail, googleState } from "./google.ts";
import { eaState } from "./espaco-aluno.ts";
import { faculStatus } from "./facul-sync.ts";
import { ago } from "./format.ts";
import { bookInfos, books as shelfBooks, clean, nextSql, progress, studyWeek, topics as studyTopics } from "./estudos.ts";
import { pending as shoppingPending } from "./mercado.ts";
import { job, openQuestions, sqlTopics, workOn } from "./trabalho.ts";
import { dayLog, dayPlan, GOAL_KG, habits, hm as dur, lastSets, load, recovery, streak, watchDay, weights } from "./saude.ts";

// Tudo o que o Jarvis sabe, em texto, pro chat local (Ollama, nada sai do PC): agora, agenda, Google, tarefas,
// faculdade (aulas, salas, faltas, menções, notas), mensalidade e de quando é cada dado. Só títulos, datas e números:
// nada do corpo das notas.
const DOW = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
const weekday = (d: string) => DOW[new Date(`${d}T12:00:00`).getDay()];
const short = (d: string) => `${weekday(d)} ${d.slice(8, 10)}/${d.slice(5, 7)}`;
// "2026-10-19T09:00" → "segunda 19/10 09:00": com o dia da semana escrito, o modelo não chuta.
const when = (v: string) => `${short(v.slice(0, 10))} ${v.slice(11, 16)}`;

function taskLine(t: Task) {
  const w = t.closes ? `abre ${t.opens ? when(t.opens) : "-"}, fecha ${when(t.closes)}` : t.due ? `prazo ${short(t.due)}` : "sem prazo";
  return `- ${t.name}${t.course ? ` [${t.course}]` : ""}: ${w}${t.cutoff ? `, aceita atrasada até ${when(t.cutoff)}` : ""}`;
}

// Fatos já cruzados (o modelo local de 7B se perde cruzando tabelas): o que pede atenção, do mais urgente pro menos.
export function alerts(now = today()) {
  const out: string[] = [];
  const in7 = addDays(now, 7);
  for (const b of (eaState().boletos ?? []).filter((b) => b.due <= in7))
    out.push(`Mensalidade Faculdade de ${b.month} (${b.value}) ${b.due < now ? `VENCIDA desde ${short(b.due)}` : b.due === now ? "vence HOJE" : `vence ${short(b.due)}`}`);
  const all = tasks();
  const open = abertas(all);
  const exams = provasAbertas(all, now);
  for (const t of open.filter((t) => t.due && t.due < now)) out.push(`Tarefa ATRASADA: ${t.name}${t.course ? ` (${t.course})` : ""}, prazo era ${short(t.due!)}`);
  for (const t of open.filter((t) => t.due && t.due >= now && t.due <= in7)) out.push(`Vence em até 7 dias: ${t.name}${t.course ? ` (${t.course})` : ""}, ${t.closes ? `fecha ${when(t.closes)}` : `prazo ${short(t.due!)}`}`);
  for (const t of exams.filter((t) => t.due && t.due <= in7)) out.push(`Vence em até 7 dias: ${t.name}${t.course ? ` (${t.course})` : ""}, prazo ${short(t.due!)}`);
  for (const c of courses().filter((c) => c.active)) {
    if (c.faltas != null && c.limit && c.limit - c.faltas <= 6) out.push(`Faltas em ${c.name}: ${c.faltas} de ${c.limit}, só pode faltar mais ${c.limit - c.faltas}`);
    const fail = c.mencoes.map((m, i) => [m, i] as const).filter(([m]) => ["MI", "II", "SR", "RF"].includes(m));
    for (const [m, i] of fail) out.push(`Menção de reprovação em ${c.name}: ${i + 1}ª menção ${m}`);
  }
  // Hábitos que mais pesam (sono, treino, dieta) parados há 3+ dias.
  const store = load();
  for (const k of ["sono", "treino", "dieta"] as const) {
    const days = [1, 2, 3].map((n) => addDays(now, -n));
    if (days.every((d) => !habits(d, store).find((h) => h.key === k)!.done)) out.push(`Hábito parado: ${k} não foi marcado nos últimos 3 dias`);
  }
  // Relógio: duas noites seguidas com menos de 6 h.
  const nights = [now, addDays(now, -1)].map((d) => watchDay(d, store)?.sono_min);
  if (nights.every((m) => m != null && m < 360)) out.push(`Sono curto: menos de 6 h nas duas últimas noites (${nights.map((m) => dur(m!)).join(" e ")})`);
  const w = workOn(now);
  if (w?.presencial) out.push(`Estágio PRESENCIAL hoje${w.local ? ` no ${w.local}` : ""}, ${w.from}–${w.to}: sair a tempo`);
  // Entregue há pouco: a rotina da manhã pode ainda chamar de "atrasada"; aqui fica dito que não está.
  const recent = all.filter((t) => t.done && !ehProva(t) && t.due && t.due >= addDays(now, -14) && t.due <= in7);
  if (recent.length) out.push(`Já entregues/feitas (NÃO estão pendentes nem atrasadas): ${recent.map((t) => t.name).join("; ")}`);
  const nextDue = open.filter((t) => t.due && t.due > in7)[0];
  if (nextDue) out.push(`Próxima entrega depois desta semana: ${nextDue.name}${nextDue.course ? ` (${nextDue.course})` : ""}, ${short(nextDue.due!)}`);
  return out;
}

// Briefing falado da voz, montado por código com os dados reais (o modelo de 7B resumia errado): agora, o que vem a seguir, agenda de hoje e o que pede atenção.
const U = ["zero", "uma", "duas", "três", "quatro", "cinco", "seis", "sete", "oito", "nove", "dez", "onze", "doze", "treze", "catorze", "quinze", "dezesseis", "dezessete", "dezoito", "dezenove"];
const D = ["", "", "vinte", "trinta", "quarenta", "cinquenta"];
const numPt = (n: number) => (n < 20 ? U[n] : `${D[Math.floor(n / 10)]}${n % 10 ? ` e ${U[n % 10]}` : ""}`);
const masc = (n: number) => numPt(n).replace(/^uma$/, "um").replace(/^duas$/, "dois").replace(/ e uma$/, " e um").replace(/ e duas$/, " e dois");
// "10:50" → "dez e cinquenta"; "14:00" → "catorze horas" (o sintetizador lê dígitos mal).
const horaPt = (h: number, m: number) => (h === 12 && !m ? "meio-dia" : h === 0 && !m ? "meia-noite" : `${masc(h)}${m ? ` e ${masc(m)}` : h === 1 ? " hora" : " horas"}`);

// Tira o que o sintetizador lê mal ou que não é fala: parênteses, códigos de sala, "·", dígitos de data e hora.
export function falavel(t: string) {
  return t
    .replace(/\s*\([^)]*\)/g, "")
    .replace(/\s*[·|]\s*[A-Za-z]{2,4}\s*-\s*\d+/g, "")
    .replace(/\s*·\s*/g, ", ")
    .replace(/:\s*\d+\s*g\b.*$/i, "")
    .replace(/\b(\d{1,2}):(\d{2})\b/g, (_, h, m) => horaPt(+h, +m))
    .replace(/\b(\d{1,2})\/(\d{1,2})\b/g, (_, d) => `dia ${masc(+d)}`)
    .replace(/[*_`#]/g, "")
    .replace(/\s+/g, " ")
    .replace(/\s+([,.])/g, "$1")
    .trim();
}

export type Bloco = { texto: string; inicio: string; fim?: string };
export type BriefingDados = {
  agora: string; // HH:MM
  atual: Bloco | null;
  proximos: Bloco[];
  agenda: { titulo: string; inicio?: string }[];
  atencao: string[];
  semRotina: boolean;
};

// Os mesmos fatos do briefing falado, estruturados: a janela do Jarvis (voz/janela.py) e a fala saem daqui.
export function briefingDados(now = today()): BriefingDados {
  const hm = nowHM();
  const day = routine(now) ?? [];
  const i = day.findLastIndex((b, k) => b.start <= hm && hm < (b.end ?? day[k + 1]?.start ?? "24:00"));
  const bloco = (b: (typeof day)[number]): Bloco => ({ texto: b.text.split(":")[0].replace(/\s*\([^)]*\)/g, "").trim(), inicio: b.start, fim: b.end ?? undefined });
  const ev = (googleState().events ?? []).filter((e) => e.day === now && (!e.start || e.start >= hm)).sort((a, b) => (a.start ?? "").localeCompare(b.start ?? ""));
  return {
    agora: hm,
    atual: i >= 0 ? bloco(day[i]) : null,
    proximos: day.slice(i + 1).filter((b) => !b.done).slice(0, 4).map(bloco),
    agenda: ev.map((e) => ({ titulo: e.title, inicio: e.start || undefined })),
    atencao: alerts(now).filter((x) => /ATRASADA|VENCIDA|HOJE|PRESENCIAL|Vence em até 7/.test(x)).slice(0, 4),
    semRotina: !day.length,
  };
}

export function briefingVoz(now = today()) {
  const d = briefingDados(now);
  const [h, m] = d.agora.split(":").map(Number);
  const out = [`Senhor, são ${horaPt(h, m)}.`];
  if (d.atual) out.push(`No momento, o senhor tem ${falavel(d.atual.texto)}.`);
  const prox = d.proximos.slice(0, 2);
  const as = (hm: string) => `${falavel(hm) === "meio-dia" || falavel(hm) === "meia-noite" ? "ao" : "às"} ${falavel(hm)}`;
  if (prox.length) out.push(`Em seguida, ${prox.map((b) => `${falavel(b.texto)}, ${as(b.inicio)}`).join("; e depois, ")}.`);
  else if (d.semRotina) out.push("A rotina de hoje ainda não foi preparada.");
  if (d.agenda.length) out.push(`Na agenda de hoje, constam ${d.agenda.map((e) => `${falavel(e.titulo)}${e.inicio ? `, ${as(e.inicio)}` : ""}`).join("; e ")}.`);
  const atencao = d.atencao.slice(0, 2);
  if (atencao.length) out.push(`Cabe-me lembrar: ${atencao.map((x) => falavel(x.replace(/^Vence em até 7 dias: /, "prazo próximo, "))).join("; e ")}.`);
  return out.join(" ");
}

export function contextForAI(now = today()) {
  const hm = nowHM();
  const out: string[] = [`AGORA: ${weekday(now)}, ${now.split("-").reverse().join("/")}, ${hm} (Brasília).`];
  const a = alerts(now);
  out.push("", "ALERTAS (já calculados e conferidos; use como fonte principal para urgência e prioridade):", ...(a.length ? a.map((x) => `- ${x}`) : ["- nada pedindo atenção"]));

  // Rotina do dia: o bloco de agora e o que vem.
  const day = routine(now);
  if (day?.length) {
    const i = day.findLastIndex((b, k) => b.start <= hm && hm < (b.end ?? day[k + 1]?.start ?? "24:00"));
    out.push("", "ROTINA DE HOJE (feito = [x]; o texto foi escrito de manhã e pode estar desatualizado; prazos e estados certos estão em ALERTAS e TAREFAS):", ...day.map((b, k) => `- [${b.done ? "x" : " "}] ${b.start}${b.end ? `–${b.end}` : ""} ${b.text}${k === i ? "  <- AGORA" : ""}`));
  } else out.push("", "ROTINA DE HOJE: ainda não gerada.");

  // Google Agenda: hoje e os próximos 7 dias.
  const g = googleState();
  const until = addDays(now, 7);
  const ev = (g.events ?? []).filter((e) => e.day >= now && e.day <= until).sort((a, b) => (a.day + (a.start ?? "")).localeCompare(b.day + (b.start ?? "")));
  out.push("", "GOOGLE AGENDA (próximos 7 dias):", ...(ev.length ? ev.map((e) => `- ${short(e.day)} ${e.start ? `${e.start}–${e.end}` : "dia todo"}: ${e.title}`) : ["- nada marcado"]));

  // Email: só as não lidas da Principal (remetente, assunto, trecho), vindas da cache do sync. O chat só lê; enviar é só pela tela.
  const mail = g.mail ?? [];
  if (googleCanMail()) out.push("", "EMAIL (não lidas na Principal do Gmail):", ...(mail.length ? mail.map((m) => `- ${m.from}: ${m.subject} — ${m.snippet}`) : ["- nenhuma"]));

  // Tarefas: atrasadas, próximas (com janela do Moodle) e sem prazo.
  const all = tasks();
  const open = abertas(all);
  const exams = provasAbertas(all, now);
  const late = open.filter((t) => t.due && t.due < now);
  const next = open.filter((t) => t.due && t.due >= now);
  const undated = open.filter((t) => !t.due);
  out.push("", `TAREFAS ABERTAS: ${open.length} (${late.length} atrasadas).`);
  if (late.length) out.push("Atrasadas:", ...late.map(taskLine));
  if (next.length) out.push("Com prazo:", ...next.slice(0, 20).map(taskLine));
  if (undated.length) out.push(`Sem prazo (${undated.length}):`, ...undated.slice(0, 15).map((t) => `- ${t.name}`));
  if (exams.length) out.push("PROVAS ABERTAS:", ...exams.slice(0, 20).map((t) => `- PROVA: ${t.name}${t.course ? ` [${t.course}]` : ""}${t.due ? `: prazo ${short(t.due)}` : ": sem prazo"}`));

  // Faculdade: cada matéria com aula, sala (e a da próxima aula), faltas, menções e notas do Moodle.
  const cs = courses().filter((c) => c.active);
  if (cs.length) {
    out.push("", "FACULDADE ( menções: SS/MS/MM aprovam; MI/II/SR/RF reprovam):");
    for (const c of cs) {
      const grades = all.filter((t) => t.course === c.name && t.grade).map((t) => `${t.name} = ${t.grade}`);
      const left = c.faltas != null && c.limit ? ` (pode faltar mais ${c.limit - c.faltas})` : "";
      out.push(`- ${c.name} | prof. ${c.teacher || "?"} | ${c.day != null ? `${dayName(c.day)} ${c.time}` : c.time}`
        + `${c.rooms.length ? ` | salas: ${c.rooms.join(" / ")}` : ""}${c.next ? ` | próxima aula na ${c.next.room} (${c.next.place})` : ""}`
        + `${c.faltas != null ? ` | faltas ${c.faltas} de ${c.limit ?? "?"}${left}` : ""}`
        + `${c.mencoes.length ? ` | menções ${c.mencoes.join(", ")}` : ""}${c.final ? ` | final ${c.final}` : ""}`
        + `${grades.length ? ` | notas: ${grades.join("; ")}` : ""}`);
    }
  }

  // Saúde e treino (vault: Manual + saude/<dia>.md + rotina).
  const store = load();
  const hs = habits(now, store);
  const dp = dayPlan(now);
  const log = dayLog(now, store);
  const ws = weights(store);
  out.push("", "SAÚDE E TREINO:",
    `- Hábitos de hoje: feitos ${hs.filter((h) => h.done).map((h) => h.label).join(", ") || "nenhum"}; faltam ${hs.filter((h) => !h.done).map((h) => h.label).join(", ") || "nada"}.`,
    `- Dias seguidos: ${hs.map((h) => `${h.label} ${streak(h.key, now, store)}`).join(", ")}.`,
    `- Plano de hoje: ${dp.text || "?"}${dp.carbs ? `; carbo ~${dp.carbs} g` : ""}${dp.recovery ? `; recovery: ${dp.recovery}` : ""}.`,
    `- Plano de amanhã (${short(addDays(now, 1))}): ${dayPlan(addDays(now, 1)).text || "?"}.`);
  if (dp.lifts) out.push(`- Treino ${dp.lifts.name}: ${dp.lifts.exercises.map(({ name: e, sets }) => {
    const today = Object.entries(log.entries).find(([k]) => k.toLowerCase() === e.toLowerCase())?.[1];
    const last = lastSets(e, now, store);
    const f = (xs: { kg: number; reps: number }[]) => xs.map((x) => `${x.kg}x${x.reps}`).join(" ");
    return `${e}${sets ? ` ${sets} série${sets > 1 ? "s" : ""}` : ""} (${today ? `hoje ${f(today)}` : last ? `última ${short(last.date)} ${f(last.sets)}` : "sem registro"})`;
  }).join("; ")}.`);
  // Relógio (Galaxy Fit 3): a noite conta para o dia em que acordou.
  for (const [label, d] of [["hoje", now], ["ontem", addDays(now, -1)]] as const) {
    const w = watchDay(d, store);
    if (!w) continue;
    const parts = [
      w.sono_min != null && `sono ${dur(w.sono_min)} (${w.deitou}–${w.acordou}${w.sono_profundo_min != null ? `; profundo ${dur(w.sono_profundo_min)}, REM ${dur(w.sono_rem_min ?? 0)}, leve ${dur(w.sono_leve_min ?? 0)}` : ""})`,
      w.hrv != null && `HRV ${w.hrv} ms`, w.fc_repouso != null && `FC de repouso ${w.fc_repouso}`, w.spo2 != null && `SpO2 noite ${w.spo2}% (mín ${w.spo2_min}%)`,
      w.passos != null && `${w.passos} passos`, w.cal_ativas != null && `${w.cal_ativas} kcal ativas`, w.agua_ml != null && `água ${w.agua_ml / 1000} L`,
      w.treinos.length && `treinos do relógio: ${w.treinos.join("; ")}`,
    ].filter(Boolean);
    if (parts.length) out.push(`- Relógio ${label} (${short(d)}): ${parts.join(", ")}.`);
  }
  const rec = recovery(now, store);
  if (rec.hrv || rec.fc) out.push(`- Recuperação vs média de 7 dias: ${[rec.hrv && `HRV ${rec.hrv.pct > 0 ? "+" : ""}${rec.hrv.pct}% (média ${rec.hrv.base} ms)`, rec.fc && `FC de repouso ${rec.fc.pct > 0 ? "+" : ""}${rec.fc.pct}% (média ${rec.fc.base})`].filter(Boolean).join(", ")}. HRV abaixo e FC acima da média = menos recuperado.`);
  if (ws.length) out.push(`- Peso: ${ws.at(-1)!.kg} kg em ${short(ws.at(-1)!.date)} (meta ${GOAL_KG} kg; altura 1,90 m).`);

  // Trabalho: escala do estágio, tarefas do trabalho, dúvidas abertas e SQL.
  const j = job();
  if (j.start) {
    const ws = (d: string) => { const x = workOn(d, j); return x ? `${x.presencial ? `presencial${x.local ? ` (${x.local})` : ""}` : "remoto"} ${x.from}–${x.to}` : "sem estágio"; };
    const wt = [...abertas(all.filter((t) => t.area === "trabalho")), ...provasAbertas(all.filter((t) => t.area === "trabalho"), now)];
    const qs = openQuestions();
    const sql = sqlTopics();
    out.push("", `TRABALHO (trabalho atual, começa ${short(j.start)}${j.boss ? `, junto com ${j.boss}` : ""}):`,
      `- Hoje: ${ws(now)}. Amanhã (${short(addDays(now, 1))}): ${ws(addDays(now, 1))}.`,
      `- Tarefas do trabalho abertas: ${wt.length ? wt.map((t) => `${ehProva(t) ? "PROVA: " : ""}${t.name}${t.due ? ` (prazo ${short(t.due)})` : ""}`).join("; ") : "nenhuma"}.`,
      `- Dúvidas anotadas pra levar: ${qs.length ? qs.map((q) => q.text).join("; ") : "nenhuma"}.`,
      `- SQL: domina ${sql.filter((x) => x.done).length} de ${sql.length}; próximos: ${sql.filter((x) => !x.done).slice(0, 3).map((x) => x.text).join(", ") || "nada"}.`);
  }

  // Estudos: progresso dos checklists de SQL e cursos.
  const study = studyTopics();
  if (study.length) {
    const bySource = (s: string) => progress(study.filter((g) => g.source === s).flatMap((g) => g.items));
    const sq = bySource("SQL"), cs = bySource("Cursos e certificações");
    const wk = studyWeek(now), infos = bookInfos(), reading = shelfBooks()["Lendo"].map((x) => { const a = infos.get(clean(x.title))?.autor; return a ? `${x.title} (${a})` : x.title; });
    out.push("", `ESTUDOS: SQL ${sq.done}/${sq.total} (próximo: ${nextSql()?.text ?? "nada"}); cursos e certificações ${cs.done}/${cs.total}; esta semana ${Math.floor(wk.minutes / 60)}h${String(wk.minutes % 60).padStart(2, "0")} de ${wk.goal / 60}h; lendo: ${reading.join(", ") || "nada"}.`);
  }

  // Supermercado: o que falta comprar.
  const buy = shoppingPending();
  if (buy.length) out.push("", `SUPERMERCADO (lista de compras, ainda não comprado): ${buy.join(", ")}.`);

  // Mensalidade (Espaço Aluno).
  const boletos = eaState().boletos ?? [];
  out.push("", "MENSALIDADE FACULDADE:", ...(boletos.length ? boletos.map((b) => `- ${b.month}: ${b.value}, vence ${short(b.due)}${b.due < now ? " (VENCIDA)" : b.due === now ? " (HOJE)" : ""}`) : ["- nada pendente"]));

  // De quando é cada dado, pra ele avisar se algo estiver velho ou desconectado.
  const s = faculStatus();
  const st = (name: string, x?: { okAt?: string; error?: string }) => `${name}: ${x?.error ? `ERRO (${x.error})` : x?.okAt ? `atualizado ${ago(x.okAt)}` : "não conectado"}`;
  out.push("", `FONTES: ${[st("Moodle", s.moodle), st("Espaço Aluno", s.ea), st("Google", g)].join("; ")}.`);
  return out.join("\n");
}
