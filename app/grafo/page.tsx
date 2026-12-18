import Link from "next/link";
import { connection } from "next/server";
import { codeGraph, obsidianUrl, vaultGraph } from "@/lib/grafo";
import { Graph } from "@/components/Graph";
import { Title } from "@/components/ui";

const TABS = [["vault", "Vault"], ["codigo", "Código"]] as const;

// Grafo: o vault pelos [[links]] e o código do Jarvis (graphify, AST). Tudo local; ia/ e privado/ ficam de fora.
export default async function Grafo({ searchParams }: PageProps<"/grafo">) {
  await connection();
  const sp = await searchParams;
  const aba = sp.aba === "codigo" ? "codigo" : "vault";
  const graph = aba === "vault" ? vaultGraph() : codeGraph();
  const open = aba === "vault" ? Object.fromEntries(graph.nodes.filter((n) => n.file).map((n) => [n.id, obsidianUrl(n.file!)])) : undefined;

  return (
    <div className="space-y-5">
      <Title actions={<nav className="flex gap-2 text-sm">
          {TABS.map(([k, label]) => (
            <Link key={k} href={`/grafo?aba=${k}`} aria-current={aba === k ? "page" : undefined}
              className="btn-secondary inline-flex min-h-11 items-center aria-[current=page]:border-accent aria-[current=page]:text-fg">{label}</Link>
          ))}
        </nav>}>Grafo</Title>
      {graph.note ? <p className="linha py-5 text-sm text-muted">{graph.note}</p> : <Graph key={aba} graph={graph} openUrl={open} />}
    </div>
  );
}
