import { appendToSection, create, notes, setField, setFields, tidyTasks } from "./vault.ts";
import { googleCanWrite, googleConnected, saveEvent, syncGoogle } from "./google.ts";
import { addItem, SECTIONS as MERCADO } from "./mercado.ts";
import { addSession } from "./estudos.ts";
import { ensureDay, HABITS, isHabit } from "./saude.ts";
import { ensureDay as ensureWorkDay, SECTIONS as WORK } from "./trabalho.ts";
import { isDate, today } from "./life.ts";
import { luz } from "./luz.ts";
import { tomada } from "./tomada.ts";
import { spawn, spawnSync } from "node:child_process";
import { freemem, totalmem } from "node:os";
import { playUri, search as spotifySearch, spotifyConnected } from "./spotify.ts";
import { pesquisar_web } from "./ferramentas/pesquisar_web.ts";
import { hora_em } from "./ferramentas/hora_em.ts";
import { ultron_registrar, ultron_status } from "./ferramentas/ultron.ts";
import { ehPesquisa } from "./roteador.ts";

// O servidor valida a proposta completa antes de executar. O cliente só recebe texto e resultado.
type Args = Record<string, unknown>;
export type Action = {
  description: string;
  properties: Record<string, { type: "string" | "number" | "boolean"; description: string; enum?: readonly string[] }>;
  required: string[];
  check: (a: Args) => Args;
  preview: (a: Args) => string;
  run: (a: Args, ctx?: { reqId?: string }) => Promise<string> | string;
};

const HM = /^([01]\d|2[0-3]):[0-5]\d$/;
const str = (a: Args, k: string) => String(a[k] ?? "").replace(/\s+/g, " ").trim();
const DOW = ["domingo", "segunda", "terca", "quarta", "quinta", "sexta", "sabado"];
const plus = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
// O 7B erra conta de calendário: aceita também "hoje", "amanhã", "sexta", "15/10" e resolve aqui (dia da semana = o próximo, hoje se for hoje).
export function resolveDate(raw: string, now = today()) {
  const v = raw.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/-feira/g, "").trim();
  if (isDate(v)) return v;
  if (v === "hoje") return now;
  if (v === "amanha") return plus(now, 1);
  if (v === "depois de amanha") return plus(now, 2);
  const dm = /^(\d{1,2})\/(\d{1,2})$/.exec(v);
  if (dm) {
    const d = `${now.slice(0, 4)}-${dm[2].padStart(2, "0")}-${dm[1].padStart(2, "0")}`;
    return isDate(d) ? (d < now ? `${Number(now.slice(0, 4)) + 1}${d.slice(4)}` : d) : "";
  }
  const w = DOW.indexOf(v.replace(/^(proxima?|esta|essa|na|no)\s+/, ""));
  if (w < 0) return "";
  const cur = new Date(`${now}T12:00:00Z`).getUTCDay();
  return plus(now, (w - cur + 7) % 7);
}
const date = (a: Args, k: string, fallback?: string) => {
  const v = resolveDate(str(a, k) || fallback || "");
  if (!v) throw new Error(`não entendi a data de "${k}": ${str(a, k) || "vazia"}`);
  return v;
};
// "daqui a 3 min", "em 2 horas" viram dia + HH:MM de Brasília (o 7B erra essa conta); "14h", "14h30", "9:05" viram HH:MM.
export function resolveTime(raw: string, nowMs = Date.now()): { hora: string; dia?: string } {
  const v = raw.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
  const rel = /^(?:daqui a|dentro de|em)\s+(\d{1,4})\s*(min\w*|m|hora\w*|h)$/.exec(v);
  if (rel) {
    const t = new Date(nowMs + Number(rel[1]) * (rel[2].startsWith("m") ? 6e4 : 36e5));
    const f = (o: Intl.DateTimeFormatOptions) => t.toLocaleString("sv-SE", { timeZone: "America/Sao_Paulo", ...o });
    return { hora: f({ hour: "2-digit", minute: "2-digit", hourCycle: "h23" }), dia: f({ year: "numeric", month: "2-digit", day: "2-digit" }) };
  }
  const abs = /^(\d{1,2})\s*(?:h|:)\s*(\d{2})?$/.exec(v);
  return { hora: abs ? `${abs[1].padStart(2, "0")}:${abs[2] ?? "00"}` : v };
}
const hm = (v: string, label: string) => {
  if (!HM.test(v)) throw new Error(`${label} precisa ser HH:MM`);
  return v;
};
const br = (d: string) => d.split("-").reverse().join("/").slice(0, 5);
const pushGoogle = () => { if (googleConnected()) syncGoogle().catch(() => {}); };

// Acha a tarefa aberta pelo título: igual, senão a única que contém o texto.
function findTask(title: string) {
  const t = title.toLowerCase();
  const open = notes("tarefas").filter((n) => n.data.status !== "feita" && !n.file.includes("feitas"));
  const exact = open.filter((n) => n.name.toLowerCase() === t);
  const hits = exact.length ? exact : open.filter((n) => n.name.toLowerCase().includes(t));
  if (hits.length !== 1) throw new Error(hits.length ? `achei ${hits.length} tarefas parecidas: ${hits.slice(0, 4).map((n) => n.name).join("; ")}` : `não achei tarefa aberta "${title}"`);
  return hits[0];
}

export function acaoDispositivo(nome: string, ligar: boolean, dispositivo: (cmd: "on" | "off") => Promise<{ on: boolean } | null>): Action {
  return {
    description: `${ligar ? "Liga" : "Desliga"} ${nome}. Informe ligar=${ligar}.`,
    properties: { ligar: { type: "boolean", description: `precisa ser ${ligar}` } }, required: ["ligar"],
    check(a) {
      if (typeof a.ligar !== "boolean" || a.ligar !== ligar) throw new Error(`ligar precisa ser o booleano ${ligar}`);
      return { ligar };
    },
    preview: () => `${ligar ? "Ligar" : "Desligar"} ${nome}`,
    async run() {
      const estado = await dispositivo(ligar ? "on" : "off");
      if (!estado || estado.on !== ligar) throw new Error(`Não consegui confirmar ${nome} ${ligar ? "ligada" : "desligada"}. Consulte o estado antes de tentar de novo.`);
      return `${nome === "lâmpada" ? "Lâmpada" : "Tomada"} ${ligar ? "ligada" : "desligada"}.`;
    },
  };
}

// Lista fixa: o modelo escolhe o nome, nunca o comando. Abre na sessão gráfica local (o serviço herda DISPLAY/WAYLAND).
export const APPS: Record<string, { label: string; cmd: string[] }> = {
  spotify: { label: "Spotify", cmd: ["flatpak", "run", "com.spotify.Client"] },
  navegador: { label: "navegador", cmd: ["flatpak", "run", "app.zen_browser.zen"] },
  chrome: { label: "Chrome", cmd: ["flatpak", "run", "com.google.Chrome"] },
  codigo: { label: "VS Code", cmd: ["code"] },
  obsidian: { label: "Obsidian", cmd: ["flatpak", "run", "md.obsidian.Obsidian"] },
  terminal: { label: "terminal", cmd: ["cosmic-term"] },
  arquivos: { label: "Arquivos", cmd: ["cosmic-files"] },
  configuracoes: { label: "Configurações", cmd: ["cosmic-settings"] },
  discord: { label: "Discord", cmd: ["discord"] },
  teams: { label: "Teams", cmd: ["flatpak", "run", "com.github.IsmaelMartinez.teams_for_linux"] },
  dbeaver: { label: "DBeaver", cmd: ["flatpak", "run", "io.dbeaver.DBeaverCommunity"] },
  monitor: { label: "Monitor do sistema", cmd: ["flatpak", "run", "io.missioncenter.MissionCenter"] },
  gmail: { label: "Gmail", cmd: ["xdg-open", "https://mail.google.com"] },
  whatsapp: { label: "WhatsApp Web", cmd: ["xdg-open", "https://web.whatsapp.com"] },
  jarvis: { label: "painel do Jarvis", cmd: ["xdg-open", "http://127.0.0.1:3000/"] },
};

function abrir(app: string) {
  const [bin, ...args] = APPS[app].cmd;
  const p = spawn(bin, args, { detached: true, stdio: "ignore" });
  p.on("error", () => {}); // binário ausente não derruba o servidor
  p.unref();
}
// Comandos fixos do sistema (argumentos validados nas ações): nunca texto do modelo como comando.
const sh = (bin: string, args: string[]) => {
  const r = spawnSync(bin, args, { encoding: "utf8", timeout: 5000 });
  return { ok: r.status === 0, out: (r.stdout ?? "").trim() };
};
const playerctl = (...args: string[]) => sh("playerctl", ["-p", "spotify", ...args]);
const wpctl = (...args: string[]) => sh("wpctl", args);
const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));
// Spotify fechado: abre o app e espera o player aparecer (até ~25 s). Devolve se está pronto.
async function garantirSpotify() {
  if (playerctl("status").ok) return true;
  abrir("spotify");
  for (let i = 0; i < 25; i++) { await espera(1000); if (playerctl("status").ok) return true; }
  return false;
}
const MUSICA: Record<string, [string[], string]> = {
  tocar: [["play"], "Tocando."], pausar: [["pause"], "Pausado."], alternar: [["play-pause"], "Feito."],
  proxima: [["next"], "Próxima."], anterior: [["previous"], "Anterior."],
};

// RAM física livre e total do computador que executa o Jarvis, em bytes.
export function memoriaLivre() {
  return { livre: freemem(), total: totalmem() };
}

export const ACOES: Record<string, Action> = {
  pesquisar_web,
  hora_em,
  ultron_registrar,
  ultron_status,
  consultar_memoria: {
    description: "Consulta a memória RAM livre e total do computador local (ex.: 'quanto de memória livre?', 'como está a RAM?'). Não altera nada.",
    properties: {}, required: [], check: () => ({}), preview: () => "Consultar memória RAM",
    run() {
      const { livre, total } = memoriaLivre();
      const gib = (bytes: number) => (bytes / 1024 ** 3).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
      return `Memória RAM livre: ${gib(livre)} GiB de ${gib(total)} GiB no total.`;
    },
  },
  luz_ligar: acaoDispositivo("lâmpada", true, luz),
  luz_desligar: acaoDispositivo("lâmpada", false, luz),
  tomada_ligar: acaoDispositivo("tomada", true, tomada),
  tomada_desligar: acaoDispositivo("tomada", false, tomada),
  luz_estado: {
    description: "Consulta se a lâmpada está ligada; não altera nada.", properties: {}, required: [], check: () => ({}), preview: () => "Consultar lâmpada",
    async run() { const s = await luz("status"); return s ? `A lâmpada está ${s.on ? "ligada" : "desligada"}.` : "A lâmpada não respondeu; não sei o estado atual."; },
  },
  tomada_estado: {
    description: "Consulta se a tomada está ligada; não altera nada.", properties: {}, required: [], check: () => ({}), preview: () => "Consultar tomada",
    async run() { const s = await tomada("status"); return s ? `A tomada está ${s.on ? "ligada" : "desligada"}.` : "A tomada não respondeu; não sei o estado atual."; },
  },
  abrir_app: {
    description: "Abre um aplicativo ou site no computador local (ex.: abre o Spotify, abre o terminal).",
    properties: { app: { type: "string", description: "qual app", enum: Object.keys(APPS) } },
    required: ["app"],
    check(a) {
      const app = str(a, "app").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
      if (!Object.hasOwn(APPS, app)) throw new Error(`app desconhecido (${Object.keys(APPS).join(", ")})`);
      return { app };
    },
    preview: (a) => `Abrir ${APPS[String(a.app)].label}`,
    run(a) {
      abrir(String(a.app));
      return `${APPS[String(a.app)].label} aberto.`;
    },
  },
  musica: {
    description: "Controla a música do Spotify no computador: tocar (continua), pausar, alternar, próxima, anterior. Para uma música específica use tocar_musica.",
    properties: { acao: { type: "string", description: "o que fazer", enum: Object.keys(MUSICA) } },
    required: ["acao"],
    check(a) {
      const acao = str(a, "acao").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
      if (!Object.hasOwn(MUSICA, acao)) throw new Error(`ação de música desconhecida (${Object.keys(MUSICA).join(", ")})`);
      return { acao };
    },
    preview: (a) => `Música: ${a.acao}`,
    async run(a) {
      const [args, ok] = MUSICA[String(a.acao)];
      if (!await garantirSpotify()) throw new Error("O Spotify não abriu a tempo.");
      if (!playerctl(...args).ok) throw new Error("O Spotify não respondeu ao comando.");
      return ok;
    },
  },
  tocar_musica: {
    description: "Toca no Spotify uma música, artista ou álbum pedido pelo nome (ex.: 'toca Legião Urbana'). Para só continuar/pausar use musica.",
    properties: { busca: { type: "string", description: "nome da música e/ou artista" } },
    required: ["busca"],
    check(a) {
      const busca = str(a, "busca").slice(0, 100);
      if (!busca) throw new Error("falta o que tocar");
      return { busca };
    },
    preview: (a) => `Tocar "${a.busca}" no Spotify`,
    async run(a) {
      if (!spotifyConnected()) throw new Error("O Spotify do Jarvis não está conectado (Hoje → player).");
      const [achou] = await spotifySearch(String(a.busca));
      if (!achou) return `Não achei "${a.busca}" no Spotify.`;
      await garantirSpotify();
      for (let i = 0; ; i++) { // o aparelho demora uns segundos para aparecer na API depois que o app abre
        try { await playUri(achou.uri); break; } catch (e) { if (i >= 4 || !/aparelho/.test((e as Error).message)) throw e; await espera(3000); }
      }
      return `Tocando ${achou.title}, de ${achou.artist}.`;
    },
  },
  volume: {
    description: "Volume do computador: definir um nível de 0 a 100, aumentar, diminuir, silenciar ou voltar o som.",
    properties: {
      acao: { type: "string", description: "o que fazer", enum: ["definir", "aumentar", "diminuir", "silenciar", "som"] },
      nivel: { type: "number", description: "0 a 100 (para definir) ou passo em pontos (para aumentar/diminuir, padrão 10)" },
    },
    required: ["acao"],
    check(a) {
      const acao = str(a, "acao").toLowerCase();
      if (!["definir", "aumentar", "diminuir", "silenciar", "som"].includes(acao)) throw new Error("ação de volume desconhecida");
      const n = a.nivel === undefined || a.nivel === "" ? NaN : Number(a.nivel);
      if (acao === "definir" && !(n >= 0 && n <= 100)) throw new Error("nível precisa ser de 0 a 100");
      return { acao, nivel: Number.isFinite(n) ? Math.min(100, Math.max(0, Math.round(n))) : 10 };
    },
    preview: (a) => `Volume: ${a.acao}${a.acao === "definir" ? ` ${a.nivel}%` : ""}`,
    run(a) {
      const S = "@DEFAULT_AUDIO_SINK@";
      const r = a.acao === "silenciar" ? wpctl("set-mute", S, "1")
        : a.acao === "som" ? wpctl("set-mute", S, "0")
        : wpctl("set-volume", "-l", "1.0", S, a.acao === "definir" ? `${a.nivel}%` : `${a.nivel}%${a.acao === "aumentar" ? "+" : "-"}`);
      if (!r.ok) throw new Error("Não consegui mexer no volume.");
      const v = wpctl("get-volume", S).out;
      return v.includes("MUTED") ? "Silenciado." : `Volume em ${Math.round(Number(/[\d.]+/.exec(v)?.[0] ?? 0) * 100)}%.`;
    },
  },
  bloquear_tela: {
    description: "Bloqueia a tela do computador.", properties: {}, required: [], check: () => ({}), preview: () => "Bloquear a tela",
    run() { return sh("loginctl", ["lock-session"]).ok ? "Tela bloqueada." : "Não consegui bloquear a tela."; },
  },
  criar_tarefa: {
    description: "Cria uma tarefa. Com prazo e hora, vira lembrete com alarme no celular (Google Agenda).",
    properties: {
      titulo: { type: "string", description: "o que fazer, curto" },
      prazo: { type: "string", description: "data: \"amanhã\", \"hoje\", dia da semana (\"sexta\"), \"15/10\" ou AAAA-MM-DD" },
      hora: { type: "string", description: "HH:MM, ou a frase dele (\"daqui a 3 minutos\", \"14h\"), só se ele pediu horário/lembrete; nesse caso deixe prazo vazio" },
      area: { type: "string", description: "trabalho ou pessoal", enum: ["trabalho", "pessoal"] },
    },
    required: ["titulo"],
    check(a) {
      const titulo = str(a, "titulo");
      if (!titulo) throw new Error("falta o título");
      const t = str(a, "hora") ? resolveTime(str(a, "hora")) : null;
      const prazo = t?.dia ?? (str(a, "prazo") ? date(a, "prazo") : "");
      if (t && !prazo) throw new Error("lembrete com hora precisa de data");
      return { titulo, prazo, hora: t ? hm(t.hora, "a hora") : "", area: str(a, "area") === "trabalho" ? "trabalho" : "" };
    },
    preview: (a) => `Criar tarefa: ${a.titulo}${a.prazo ? ` · ${br(String(a.prazo))}` : ""}${a.hora ? ` ${a.hora} (com alarme)` : ""}`,
    run(a) {
      create("tarefas", String(a.titulo), "modelos/Tarefa.md", { prazo: String(a.prazo), hora: String(a.hora), area: String(a.area) });
      tidyTasks();
      pushGoogle();
      return "Tarefa criada.";
    },
  },
  concluir_tarefa: {
    description: "Marca uma tarefa aberta como feita.",
    properties: { titulo: { type: "string", description: "título (ou parte dele) da tarefa" } },
    required: ["titulo"],
    check(a) {
      const t = findTask(str(a, "titulo"));
      return { titulo: t.name, file: t.file };
    },
    preview: (a) => `Concluir tarefa: ${a.titulo}`,
    run(a) {
      setField(String(a.file), "status", "feita");
      tidyTasks();
      pushGoogle();
      return "Tarefa concluída.";
    },
  },
  alterar_prazo: {
    description: "Altera a data de uma prova ou entrega da faculdade.",
    properties: {
      titulo: { type: "string", description: "título (ou parte dele) da prova ou entrega" },
      prazo: { type: "string", description: "nova data: amanhã, dia da semana, 15/10 ou AAAA-MM-DD" },
    },
    required: ["titulo", "prazo"],
    check(a) {
      const t = findTask(str(a, "titulo"));
      if (!t.data.materia && t.data.fonte !== "moodle" && t.data.area !== "facul") throw new Error("só posso alterar prazo de prova ou entrega da faculdade");
      return { titulo: t.name, file: t.file, prazo: date(a, "prazo") };
    },
    preview: (a) => `Alterar prazo de ${a.titulo} para ${br(String(a.prazo))}`,
    run(a) {
      setField(String(a.file), "prazo", String(a.prazo));
      setFields(String(a.file), { prazo_manual: "true", moodle_mudou: null });
      pushGoogle();
      return "Prazo atualizado.";
    },
  },
  criar_evento: {
    description: "Cria um evento na Google Agenda.",
    properties: {
      titulo: { type: "string", description: "nome do evento" },
      data: { type: "string", description: "data: \"amanhã\", \"hoje\", dia da semana (\"sexta\"), \"15/10\" ou AAAA-MM-DD" },
      inicio: { type: "string", description: "HH:MM; omita se for o dia todo" },
      fim: { type: "string", description: "HH:MM; se ele não disse, 1 hora depois do início" },
    },
    required: ["titulo", "data"],
    check(a) {
      const titulo = str(a, "titulo"), d = date(a, "data");
      if (!titulo) throw new Error("falta o título");
      if (!str(a, "inicio")) return { titulo, data: d, inicio: "", fim: "" };
      const inicio = hm(str(a, "inicio"), "o início");
      const [h, m] = inicio.split(":").map(Number);
      const fim = hm(str(a, "fim") || `${String(Math.min(h + 1, 23)).padStart(2, "0")}:${String(m).padStart(2, "0")}`, "o fim");
      if (fim <= inicio) throw new Error("o fim tem que ser depois do começo");
      return { titulo, data: d, inicio, fim };
    },
    preview: (a) => `Criar evento: ${a.titulo} · ${br(String(a.data))}${a.inicio ? ` ${a.inicio}–${a.fim}` : " (dia todo)"}`,
    async run(a) {
      if (!googleCanWrite()) throw new Error("reconecte o Google (em Tarefas) para criar eventos");
      await saveEvent({ title: String(a.titulo), date: String(a.data), start: String(a.inicio), end: String(a.fim), allDay: !a.inicio });
      return "Evento criado na Agenda.";
    },
  },
  adicionar_mercado: {
    description: "Põe um item na lista de compras do supermercado.",
    properties: {
      item: { type: "string", description: "o item, ex.: leite" },
      secao: { type: "string", description: "seção da lista", enum: MERCADO },
    },
    required: ["item"],
    check(a) {
      const item = str(a, "item");
      if (!item) throw new Error("falta o item");
      return { item, secao: MERCADO.includes(str(a, "secao")) ? str(a, "secao") : "Outros" };
    },
    preview: (a) => `Comprar: ${a.item} (${a.secao})`,
    run: (a) => (addItem(String(a.item), String(a.secao)) ? "Item na lista." : "Esse item já está na lista."),
  },
  registrar_estudo: {
    description: "Registra uma sessão de estudo.",
    properties: {
      minutos: { type: "number", description: "duração em minutos (5 a 600)" },
      assunto: { type: "string", description: "o que estudou" },
      data: { type: "string", description: "data; omita para hoje" },
    },
    required: ["minutos", "assunto"],
    check(a) {
      const min = Math.round(Number(a.minutos));
      if (!(min >= 5 && min <= 600)) throw new Error("minutos precisa ficar entre 5 e 600");
      if (!str(a, "assunto")) throw new Error("falta o assunto");
      return { minutos: min, assunto: str(a, "assunto"), data: date(a, "data", today()) };
    },
    preview: (a) => `Registrar estudo: ${a.minutos} min de ${a.assunto} (${br(String(a.data))})`,
    run(a) {
      addSession(String(a.data), Number(a.minutos), String(a.assunto));
      if (Number(a.minutos) >= 20) setField(ensureDay(String(a.data)), "estudos", "true");
      return "Sessão registrada.";
    },
  },
  marcar_habito: {
    description: "Marca (ou desmarca) um hábito de hoje.",
    properties: {
      habito: { type: "string", description: "hábito", enum: HABITS.map((h) => h.key) },
      feito: { type: "boolean", description: "true para marcar, false para desmarcar" },
    },
    required: ["habito"],
    check(a) {
      const habito = str(a, "habito").toLowerCase();
      if (!isHabit(habito)) throw new Error(`hábito desconhecido (${HABITS.map((h) => h.key).join(", ")})`);
      return { habito, feito: a.feito !== false && a.feito !== "false" };
    },
    preview: (a) => `${a.feito ? "Marcar" : "Desmarcar"} hábito hoje: ${HABITS.find((h) => h.key === a.habito)?.label}`,
    run(a) {
      setField(ensureDay(today()), String(a.habito), a.feito ? "true" : "false");
      return "Hábito atualizado.";
    },
  },
  anotar_trabalho: {
    description: "Anota no diário de trabalho de hoje o que fez, aprendeu ou uma dúvida.",
    properties: {
      texto: { type: "string", description: "a anotação" },
      tipo: { type: "string", description: "fiz, aprendi ou duvida", enum: ["fiz", "aprendi", "duvida"] },
    },
    required: ["texto"],
    check(a) {
      const texto = str(a, "texto").slice(0, 300);
      if (!texto) throw new Error("falta o texto");
      const tipo = str(a, "tipo") in WORK ? str(a, "tipo") : "fiz";
      return { texto, tipo };
    },
    preview: (a) => `Anotar no trabalho (${a.tipo}): ${a.texto}`,
    run(a) {
      appendToSection(ensureWorkDay(today()), WORK[a.tipo as keyof typeof WORK], a.tipo === "duvida" ? `- [ ] ${a.texto}` : `- ${a.texto}`);
      return "Anotado.";
    },
  },
};

// Formato de `tools` do Ollama.
export const TOOLS = Object.entries(ACOES).map(([name, a]) => ({
  type: "function",
  function: { name, description: a.description, parameters: { type: "object", properties: a.properties, required: a.required } },
}));

export function toolsPara(pedido: string) {
  const pesquisa = ehPesquisa(pedido);
  const ultron = /\b(ultron|leads?|demos?|barbearias?|vendas?|vendi|funil)\b/.test(pedido.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase());
  return TOOLS.filter((t) => (pesquisa || t.function.name !== "pesquisar_web") && (ultron || !t.function.name.startsWith("ultron_")));
}

// Valida a chamada completa do modelo. Cada check normaliza e valida os campos conhecidos.
export function prepare(name: string, raw: unknown) {
  const a = Object.hasOwn(ACOES, name) ? ACOES[name] : undefined;
  if (!a) throw new Error(`ação desconhecida: ${name}`);
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("argumentos precisam ser um objeto");
  const entrada = Object.fromEntries(Object.entries(raw).filter(([k]) => Object.hasOwn(a.properties, k)));
  for (const k of a.required) if (!Object.hasOwn(entrada, k)) throw new Error(`falta ${k}`);
  const args = a.check(entrada);
  return { name, args, preview: a.preview(args) };
}

export async function execute(name: string, raw: unknown, ctx?: { reqId?: string }) {
  const { args } = prepare(name, raw);
  return ACOES[name].run(args, ctx);
}
