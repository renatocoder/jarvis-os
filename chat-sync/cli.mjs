#!/usr/bin/env node
// chat-sync list           sessões com conteúdo novo desde o cursor (não avança)
// chat-sync extract <id>  pontos-chave do trecho novo (imprime, não grava)
// chat-sync run [--apply] [--max-sessoes N] processa pendências (padrão: dry-run, 2 sessões)
// chat-sync mark [id|--all] avança o cursor manualmente
import { sessions, readFrom } from "./reader.mjs";
import { extract } from "./extract.mjs";
import { reconcile } from "./reconcile.mjs";
import { getOffset, setOffset } from "./cursor.mjs";
import { applyOperations, applyAndAdvance } from "./apply.mjs";
import { homedir } from "node:os";
import { pathToFileURL } from "node:url";

export function resolveVault(args, env, homedir) {
  const vaultArg = args.indexOf("--vault");
  if (vaultArg >= 0 && (!args[vaultArg + 1] || args[vaultArg + 1].startsWith("--"))) throw new Error("--vault exige um diretório");
  return vaultArg >= 0 ? args[vaultArg + 1] : env.JARVIS_VAULT ?? homedir + "/Documentos/Obsidian Vault";
}

export async function main(args, { env = process.env, home = homedir(), listSessions = sessions, log = console.log } = {}) {
  const [cmd, arg] = args;
  const applyFlag = args.includes("--apply");
  const vaultPath = resolveVault(args, env, home);
  const maxIndex = args.indexOf("--max-sessoes");
  const maxSessions = maxIndex < 0 ? 2 : Number(args[maxIndex + 1]);
  if (cmd === "run" && (!Number.isSafeInteger(maxSessions) || maxSessions < 1)) throw new Error("--max-sessoes exige um inteiro positivo");
  let available;
  try { available = listSessions(); }
  catch (error) { if (error.code !== "ENOENT") throw error; available = []; }
  const pending = [];
  for (const s of available) {
    const offset = getOffset(s.id, env.CHAT_SYNC_DB);
    if (s.size <= offset) continue;
    const next = { ...s, ...readFrom(s.file, offset) };
    if (!next.turns.length) continue;
    pending.push(next);
    if (cmd === "run" && pending.length >= maxSessions) break;
  }

  async function processSession(s) {
    const extraction = await extract(s.turns);
    const result = await reconcile({ extraction, turns: s.turns, vaultPath });
    // Um bloco perdido precisa ser tentado de novo, mesmo após aplicar os demais.
    const cursorAdvanced = applyFlag && extraction.falhas.length === 0;
    const applied = cursorAdvanced
      ? await applyAndAdvance(result.operations, () => setOffset(s.id, s.projeto, s.offset, env.CHAT_SYNC_DB), { vaultPath })
      : await applyOperations(result.operations, { vaultPath, apply: applyFlag });
    return { ...applied, falhas: extraction.falhas, cursorAdvanced, comments: result.comments };
  }

  if (cmd === "run") {
    let code = 0;
    const oneLine = (text) => String(text).replace(/\s+/g, " ").trim();
    for (const s of pending) {
      try {
        const result = await processSession(s);
        if (result.falhas.length) code = 1;
        const changed = result.results?.filter((r) => r.changed).length ?? 0;
        log(`${oneLine(s.id.slice(0, 8))}: ${applyFlag ? "apply" : "dry-run"}; ${s.turns.length} turnos; ${result.plan.length} operações; ${changed} alterações; ${result.falhas.length} blocos com falha; cursor ${result.cursorAdvanced ? "avançado" : "mantido"}`);
      } catch (error) {
        code = 1;
        log(`${oneLine(s.id.slice(0, 8))}: falha; cursor mantido; ${oneLine(error.message)}`);
      }
    }
    if (!pending.length) log("nada novo");
    return code;
  }
  if (cmd === "list") {
    for (const s of pending) log(`${s.id.slice(0, 8)}  ${s.turns.length} turnos  ${s.projeto}`);
    if (!pending.length) log("nada novo");
  } else if (cmd === "mark") {
    for (const s of pending) if (arg === "--all" || s.id.startsWith(arg ?? "\0")) setOffset(s.id, s.projeto, s.offset, env.CHAT_SYNC_DB);
  } else if (cmd === "extract") {
    const s = pending.find((x) => x.id.startsWith(arg ?? "\0"));
    log(s ? JSON.stringify(await extract(s.turns), null, 2) : "sessão sem novidade");
  } else if (cmd === "reconcile") {
    const s = pending.find((x) => x.id.startsWith(arg ?? "\0"));
    if (!s) log("sessão sem novidade");
    else log((await reconcile({ extraction: await extract(s.turns), turns: s.turns, vaultPath })).patch);
  } else if (cmd === "apply") {
    const s = pending.find((x) => x.id.startsWith(arg ?? "\0"));
    if (!s) log("sessão sem novidade");
    else log(JSON.stringify(await processSession(s), null, 2));
  } else log("uso: chat-sync list | extract <id> | reconcile <id> | apply <id> [--apply] | run [--apply] [--max-sessoes N] [--vault <dir>] | mark <id>|--all");
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { process.exitCode = await main(process.argv.slice(2)); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
