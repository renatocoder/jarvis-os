// Reenfileira uma tarefa recusada/falha: `node reenfileirar.ts <id>`. Nunca assume o projeto "jarvis":
// histórico -> estado/trava da tarefa -> etiqueta [projeto] da linha da fila; sem fonte (ou fora do catálogo), recusa.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { MARCA_MANUAL, acrescentar, areaDaLinhaEnviada, umaLinha } from "./fila-arquivo.ts";

export const ID_TAREFA = /^t\d+-[0-9a-f]{8}$/;

const lerJson = (arq: string): Record<string, unknown> | null => {
  try { const v = JSON.parse(readFileSync(arq, "utf8")); return v && typeof v === "object" ? v : null; } catch { return null; }
};
const texto = (v: unknown) => (typeof v === "string" && v.trim() ? v : "");

export function reenfileirar(root: string, id: string, catalogo: string): { projeto: string; pedido: string } {
  if (!ID_TAREFA.test(id)) throw new Error("identificador inválido");
  let historico: Record<string, unknown> | undefined;
  try {
    for (const l of readFileSync(join(root, "historico.jsonl"), "utf8").split("\n").filter(Boolean)) {
      try { const h = JSON.parse(l); if (h?.id === id) historico = h; } catch { /* linha corrompida */ }
    }
  } catch { /* sem histórico */ }
  const estado = lerJson(join(root, `${id}.json`));
  const trava = readdirSync(root).filter((f) => f.startsWith("rodando-") && f.endsWith(`-${id}`)).map((f) => lerJson(join(root, f))).find(Boolean) ?? null;
  const pedido = texto(historico?.pedido) || texto(estado?.pedido) || texto(trava?.pedido);
  if (!pedido) throw new Error("pedido desconhecido, reenfileiramento recusado");
  const fila = join(root, "fila.md");
  const daFila = () => {
    try { return readFileSync(fila, "utf8").split("\n").map((l) => areaDaLinhaEnviada(l, id)).find(Boolean) ?? ""; } catch { return ""; }
  };
  const projeto = texto(historico?.projeto) || texto(estado?.projeto) || texto(trava?.projeto) || daFila();
  if (!projeto) throw new Error("projeto desconhecido, reenfileiramento recusado");
  const projetos = JSON.parse(readFileSync(catalogo, "utf8"));
  if (!Object.hasOwn(projetos, projeto)) throw new Error(`projeto fora do catálogo: ${projeto}`);
  // O modo original pode ser desconhecido (ou manual, p.ex. dinheiro): reenfileirada sempre exige aprovação por SHA.
  acrescentar(fila, `- [ ] [${projeto}] ${MARCA_MANUAL}${umaLinha(pedido)}`);
  return { projeto, pedido };
}

if (import.meta.main) {
  try {
    const root = join(homedir(), ".cache/jarvis-flow");
    if (!existsSync(root)) throw new Error("pasta do Flow inexistente");
    const r = reenfileirar(root, process.argv[2] ?? "", join(import.meta.dirname, "projetos.json"));
    console.log(`reenfileirada em ${r.projeto}`);
  } catch (e) { console.error((e as Error).message); process.exit(1); }
}
