// F2: pontos-chave de um trecho novo de sessão. Só imprime, não grava no vault.

const SECRET = /(sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{30,}|xox[abprs]-[A-Za-z0-9-]{10,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]+|-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----|\b\d{3}\.\d{3}\.\d{3}-\d{2}\b)/g;
const KV = /\b([A-Z_]*(?:TOKEN|SECRET|PASSWORD|SENHA|API_?KEY|CLIENT_SECRET)[A-Z_]*)\s*[=:]\s*\S+/gi;

export const redact = (t) => t.replace(SECRET, "[REDIGIDO]").replace(KV, "$1=[REDIGIDO]");

const MODEL = process.env.CHAT_SYNC_MODEL ?? "qwen2.5:7b"; // local (Ollama do Jarvis): grátis e nada sai da máquina
const BLOCK_TURNS = 6; // turnos por bloco
const BLOCK_CHARS = 6000; // ou chars por bloco, o que vier primeiro

export function chunk(turns) {
  const blocks = [];
  let cur = [], size = 0;
  const parts = [];
  for (const t of turns) { // turno gigante vira várias partes com o mesmo id, sem perder o começo
    const text = redact(t.text);
    if (text.length <= BLOCK_CHARS) { parts.push({ ...t, text }); continue; }
    for (let i = 0; i < text.length; i += BLOCK_CHARS) parts.push({ ...t, text: text.slice(i, i + BLOCK_CHARS) });
  }
  for (const t of parts) {
    const len = t.text.length;
    if (cur.length && (cur.length >= BLOCK_TURNS || size + len > BLOCK_CHARS)) { blocks.push(cur); cur = []; size = 0; }
    cur.push(t);
    size += len;
  }
  if (cur.length) blocks.push(cur);
  return blocks;
}

export function prompt(turns) {
  const chat = turns.map((t) => `[${t.id}] ${t.role === "user" ? "Usuário" : "Claude"}: ${redact(t.text)}`).join("\n\n");
  return `Extraia os pontos-chave desta conversa entre Usuário e Assistente, para atualizar o Obsidian dele.
Responda SÓ com JSON: {"projeto": string|null, "fatos": [{"texto","fonte"}], "decisoes": [{"texto","fonte"}], "tarefas": [{"texto","estado":"nova"|"feita","fonte","pasta":"pessoal"|"facul"|"trabalho","materia":string}]}. "materia" é opcional: inclua quando a tarefa for de uma disciplina.
Regras: "fonte" é o id entre colchetes do turno que prova o item; sem fonte, não inclua. Só o que é duradouro (decisão tomada, fato novo, tarefa criada ou cumprida), nada de conversa trivial nem detalhe de código. Não transforme regras gerais, instruções ao assistente ou orientações de como trabalhar em tarefas (por exemplo, "correções pequenas podem ser mandadas direto"). Inclua tarefas concretas ainda pendentes; se a conversa indicar depois que foram concluídas, marque estado "feita". Ignore tudo sobre privado. Português.

${chat}`;
}

const normText = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLocaleLowerCase("pt-BR").replace(/\s+/g, " ").trim();

export async function extract(turns, { timeoutMs = 60_000, log = console.error } = {}) {
  const out = { projeto: null, fatos: [], decisoes: [], tarefas: [], falhas: [] };
  const seen = new Set();
  const blocks = chunk(turns);
  for (const [index, block] of blocks.entries()) {
    let part;
    try {
      part = await extractBlock(block, timeoutMs);
    } catch (error) {
      const falha = { bloco: index + 1, erro: String(error.message ?? error) };
      out.falhas.push(falha);
      log(`chat-sync: bloco ${falha.bloco}/${blocks.length} falhou: ${falha.erro}`);
      continue;
    }
    out.projeto ??= part.projeto ?? null;
    for (const k of ["fatos", "decisoes", "tarefas"]) {
      for (const i of part[k]) {
        const key = k + ":" + normText(i.texto);
        if (seen.has(key)) continue;
        seen.add(key);
        out[k].push(i);
      }
    }
  }
  return out;
}

async function extractBlock(turns, timeoutMs) {
  const res = await fetch("http://127.0.0.1:11434/api/chat", {
    method: "POST",
    signal: AbortSignal.timeout(timeoutMs),
    body: JSON.stringify({ model: MODEL, stream: false, format: "json", options: { num_ctx: 8192, temperature: 0 }, messages: [{ role: "user", content: prompt(turns) }] }),
  });
  if (!res.ok) throw new Error("Ollama respondeu " + res.status);
  const out = JSON.parse((await res.json()).message.content);
  const ids = new Set(turns.map((t) => t.id));
  for (const k of ["fatos", "decisoes", "tarefas"]) out[k] = (Array.isArray(out[k]) ? out[k] : []).filter((i) => i && ids.has(i.fonte)); // fonte inventada = descarta
  out.tarefas = out.tarefas.map((item) => ({ ...item, pasta: ["pessoal", "facul", "trabalho"].includes(item.pasta) ? item.pasta : item.materia ? "facul" : "pessoal" }));
  return out;
}
