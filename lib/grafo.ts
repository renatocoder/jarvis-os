import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { allNotes, vaultName } from "./vault.ts";

export type GNode = { id: string; label: string; group: string; file?: string; size: number };
export type GEdge = { from: string; to: string };
export type G = { nodes: GNode[]; edges: GEdge[]; note?: string };

// [[Alvo]], [[Alvo|apelido]], [[Alvo#seção]]: fica só o nome da nota (pasta fora, como em todo o vault).
const LINK = /\[\[([^\]\n]+?)\]\]/g;
const target = (raw: string) => raw.split("|")[0].split("#")[0].trim().split("/").pop()!.replace(/\.md$/, "");

// Vault → grafo pelos [[links]]. Determinístico e local: nada disto vai pra IA. ia/ e privado/ ficam de fora (allNotes).
// Só entram notas ligadas a alguma outra. Link pra nota que não existe vira nó "(sem nota)" pequeno, pra aparecer o que falta escrever.
export function vaultGraph(): G {
  const notes = allNotes();
  const byName = new Map(notes.map((n) => [n.name, n]));
  const nodes = new Map<string, GNode>();
  for (const n of notes) nodes.set(n.name, { id: n.name, label: n.name, group: n.file.includes(path.sep) ? n.file.split(path.sep)[0] : "raiz", file: n.file, size: 1 });
  const seen = new Set<string>();
  const edges: GEdge[] = [];
  for (const n of notes) {
    const text = `${Object.values(n.data).join("\n")}\n${n.body}`;
    for (const m of text.matchAll(LINK)) {
      const t = target(m[1]);
      if (!t || t === n.name) continue;
      if (!byName.has(t) && !nodes.has(t)) nodes.set(t, { id: t, label: t, group: "sem nota", size: 1 });
      const key = `${n.name}\0${t}`;
      if (seen.has(key)) continue;
      seen.add(key);
      edges.push({ from: n.name, to: t });
      nodes.get(t)!.size++;
    }
  }
  // Nota sem nenhum link (a maioria dos registros diários) só polui o desenho: fica de fora.
  const linked = new Set(edges.flatMap((e) => [e.from, e.to]));
  return { nodes: [...nodes.values()].filter((n) => linked.has(n.id)), edges };
}

// Código → grafo, lido do graphify-out/graph.json (`graphify update .`, AST, sem LLM).
export function codeGraph(dir = "graphify-out"): G {
  const f = path.join(process.cwd(), dir, "graph.json");
  if (!existsSync(f)) return { nodes: [], edges: [], note: "Rode `graphify update .` na pasta do projeto para gerar o grafo de código." };
  const g = JSON.parse(readFileSync(f, "utf8")) as { nodes: { id: string; label: string; community_name?: string; community?: number; source_file?: string }[]; links: { source: string; target: string }[] };
  const size = new Map<string, number>();
  for (const l of g.links) size.set(l.target, (size.get(l.target) ?? 1) + 1);
  return {
    nodes: g.nodes.map((n) => ({ id: n.id, label: n.label, group: n.community_name ?? `grupo ${n.community ?? 0}`, file: n.source_file, size: size.get(n.id) ?? 1 })),
    edges: g.links.map((l) => ({ from: l.source, to: l.target })),
  };
}

// obsidian://open?vault=…&file=… (arquivo sem .md, com pasta)
export const obsidianUrl = (file: string) => `obsidian://open?vault=${encodeURIComponent(vaultName)}&file=${encodeURIComponent(file.replace(/\.md$/, ""))}`;
