// Hook UserPromptSubmit: avisa o Claude quando o contexto da sessão passa de 200k tokens (cada resposta relê tudo isso).
// Lê só o fim do transcript (números de uso). Sem rede, sem LLM, ~ms.
import { closeSync, fstatSync, openSync, readSync } from "node:fs";

let entrada = "";
for await (const c of process.stdin) entrada += c;
let caminho = "";
try { caminho = JSON.parse(entrada).transcript_path; } catch { process.exit(0); }
if (!caminho) process.exit(0);

let ctx = 0;
try {
  const fd = openSync(caminho, "r");
  const tam = fstatSync(fd).size, ler = Math.min(tam, 400_000);
  const buf = Buffer.alloc(ler);
  readSync(fd, buf, 0, ler, tam - ler);
  closeSync(fd);
  for (const l of buf.toString("utf8").split("\n").reverse()) {
    try {
      const u = JSON.parse(l).message?.usage;
      if (u) { ctx = (u.cache_read_input_tokens ?? 0) + (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0); break; }
    } catch { /* linha cortada */ }
  }
} catch { process.exit(0); }

const k = Math.round(ctx / 1000);
if (ctx > 350_000) console.log(`⚠ CONTEXTO ${k}k (limite combinado: 200k). Cada resposta nesta sessão relê isso e gasta o limite do Usuário. Pare o que estiver fazendo, feche (HANDOFF + vault) e limpe a sessão agora, antes de qualquer outro trabalho.`);
else if (ctx > 200_000) console.log(`Aviso: contexto ${k}k passou de 200k. Termine a tarefa atual, faça o handoff e limpe a sessão (regra do Usuário) antes de começar outra.`);
