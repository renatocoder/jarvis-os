// Linha de base de uso: soma tokens por dia e por IA. Lê só os números, nunca imprime conteúdo.
// Uso: node scripts/flow/base.ts [dias=14]
import { readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

type Soma = { sessoes: number; entrada: number; saida: number; cache: number };
const dias = Number(process.argv[2] ?? 14);
const corte = Date.now() - dias * 864e5;
const tabela = new Map<string, Soma>();
const soma = (chave: string) => {
  if (!tabela.has(chave)) tabela.set(chave, { sessoes: 0, entrada: 0, saida: 0, cache: 0 });
  return tabela.get(chave)!;
};
const dia = (ms: number) => new Date(ms - 3 * 36e5).toISOString().slice(0, 10); // Brasília

function* jsonl(raiz: string): Generator<string> {
  for (const e of readdirSync(raiz, { withFileTypes: true })) {
    const p = join(raiz, e.name);
    if (e.isDirectory()) yield* jsonl(p);
    else if (e.name.endsWith(".jsonl") && statSync(p).mtimeMs >= corte) yield p;
  }
}
const linhas = (p: string) => readFileSync(p, "utf8").split("\n").filter(Boolean);

// Claude: cada mensagem do assistente traz message.usage (mesma mensagem pode repetir; conta por id).
try {
  for (const p of jsonl(join(homedir(), ".claude/projects"))) {
    const vistos = new Set<string>();
    let s: Soma | undefined;
    for (const l of linhas(p)) {
      let o;
      try { o = JSON.parse(l); } catch { continue; }
      const u = o.message?.usage, id = o.message?.id;
      if (!u || !id || vistos.has(id) || !o.timestamp) continue;
      vistos.add(id);
      s ??= soma(`${dia(Date.parse(o.timestamp))} claude`);
      s.entrada += u.input_tokens ?? 0;
      s.saida += u.output_tokens ?? 0;
      s.cache += (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0);
    }
    if (s) s.sessoes++;
  }
} catch { /* sem ~/.claude/projects */ }

// Codex: o último token_count com info em cada sessão tem o total acumulado.
try {
  for (const p of jsonl(join(homedir(), ".codex/sessions"))) {
    let total, quando = 0;
    for (const l of linhas(p)) {
      if (!l.includes('"token_count"')) continue;
      let o;
      try { o = JSON.parse(l); } catch { continue; }
      if (o.payload?.info?.total_token_usage) { total = o.payload.info.total_token_usage; quando = Date.parse(o.timestamp); }
    }
    if (!total) continue;
    const s = soma(`${dia(quando)} codex`);
    s.sessoes++;
    s.entrada += (total.input_tokens ?? 0) - (total.cached_input_tokens ?? 0);
    s.saida += total.output_tokens ?? 0;
    s.cache += total.cached_input_tokens ?? 0;
  }
} catch { /* sem ~/.codex/sessions */ }

console.log("dia        ia      sessões  entrada     saída      cache");
for (const [k, v] of [...tabela].sort()) {
  const [d, ia] = k.split(" ");
  console.log(`${d} ${ia.padEnd(7)} ${String(v.sessoes).padStart(7)} ${String(v.entrada).padStart(8)} ${String(v.saida).padStart(9)} ${String(v.cache).padStart(10)}`);
}
