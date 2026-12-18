// Sincroniza sozinho enquanto o servidor estiver rodando.
// A Pluggy não deixa forçar atualização de item do Meu Pluggy, então o jeito é buscar com frequência (leva <1s).
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  // Só o serviço (next start) sincroniza. Um `next dev` ao lado rodaria os mesmos syncs em paralelo: o Espaço Aluno
  // troca o RA no meio do outro (409) e o Google poderia criar tarefa duplicada (a trava é por processo).
  if (process.env.NODE_ENV !== "production") return;
  // Tarefas na pasta certa (concluída → feitas/ etc.): na subida e a cada minuto, depois do que os syncs gravaram.
  const { tidyTasks } = await import("./lib/vault");
  // Rotina do dia: gerada aqui a partir das 05:30 se ainda não existir (nunca sobrescreve).
  const { ensureRoutine } = await import("./lib/rotina");
  const tidy = () => {
    try { tidyTasks(); } catch (e) { console.error("[tarefas] falhou:", (e as Error).message); }
    try { if (ensureRoutine()) console.log("[rotina] gerada"); } catch (e) { console.error("[rotina] falhou:", (e as Error).message); }
  };
  tidy();
  setInterval(tidy, 60_000);

  const { sync } = await import("./lib/sync");
  const { backupDiario } = await import("./lib/db");
  const { avisar } = await import("./lib/avisos");
  const { avisosLimite } = await import("./lib/avisos-gatilhos");
  const { limiteClaude, limiteCodex } = await import("./lib/ia");
  const minutes = Number(process.env.SYNC_MINUTES ?? 15);
  const run = () => {
    // Independente da Pluggy: falhar no sync não impede a cópia, nem o contrário.
    try {
      if (backupDiario()) console.log("[backup] cópia diária criada");
    } catch (e) { console.error("[backup] falhou:", e instanceof Error ? e.message : String(e)); }
    return sync()
      .then((c) => console.log(`[sync] ${new Date().toLocaleTimeString("pt-BR")} ${c.transactions} transações`))
      .catch((e) => {
        console.error("[sync] falhou:", e.message);
        avisar({ tipo: "sync", titulo: "Falha na sincronização", texto: e instanceof Error ? e.message : String(e), chave: "sync:pluggy" });
      });
  };
  run();
  setInterval(run, minutes * 60_000);

  const limites = () => {
    const c = limiteClaude();
    const codex = limiteCodex();
    const avisos = avisosLimite(c.estado === "ok" ? c.janelas.map((j) => ({ usado: j.usado, renovaEm: j.renovaEm })) : null,
      codex?.janelas.map((j) => ({ usado: j.usado, renovaEm: j.renovaEm })) ?? null);
    for (const a of avisos) avisar(a, { janelaH: 6 });
  };
  try { limites(); } catch (e) { console.error("[limites] falhou:", (e as Error).message); }
  setInterval(() => { try { limites(); } catch (e) { console.error("[limites] falhou:", (e as Error).message); } }, minutes * 60_000);

  const { atualizar } = await import("./lib/ia-gemini");
  const gemini = () => void atualizar().catch((e) => console.error("[gemini] falhou:", e));
  gemini();
  setInterval(gemini, 10 * 60_000);

  // Faculdade: Moodle de hora em hora (só se estiver conectado).
  const { notify } = await import("./lib/notify");
  const { moodleAuth } = await import("./lib/moodle");
  const { syncMoodle } = await import("./lib/facul-sync");
  const facul = () => moodleAuth() && syncMoodle()
    .then((r) => {
      console.log(`[facul] ${r.created} novas, ${r.updated} atualizadas`);
      if (r.created) void notify("Faculdade", `${r.created} ${r.created === 1 ? "tarefa nova" : "tarefas novas"} no Moodle`);
    })
    .catch((e) => console.error("[facul] falhou:", e.message));
  facul();
  setInterval(facul, 60 * 60_000);

  // Google: tarefas ↔ Google Tasks e eventos da Agenda, junto com o banco (só se estiver conectado).
  const { googleConnected, syncGoogle } = await import("./lib/google");
  // Depois do sync: não lidas do Gmail na cache que o chat lê (falha de email não derruba o resto).
  const { refreshMail } = await import("./lib/gmail");
  const google = () => googleConnected() && syncGoogle()
    .then((r) => console.log(`[google] ${r.ops} mudanças, ${r.events} eventos`))
    .catch((e) => console.error("[google] falhou:", e.message))
    .then(() => refreshMail())
    .then((n) => n && console.log(`[email] ${n} não lidas`))
    .catch((e) => console.error("[email] falhou:", e.message));
  google();
  setInterval(google, minutes * 60_000);

  // Espaço Aluno a cada 10 min: além de atualizar, mantém a sessão viva (o login tem captcha).
  const { eaConnected, syncEA } = await import("./lib/espaco-aluno");
  const ea = () => eaConnected() && syncEA()
    .then((r) => console.log(`[ea] ${r.updated} matérias, ${r.boletos} boletos pendentes`))
    .catch((e) => console.error("[ea] falhou:", e.message));
  ea();
  setInterval(ea, 10 * 60_000);
}
