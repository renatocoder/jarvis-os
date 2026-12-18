"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import type { Network } from "vis-network/standalone";
import type { G } from "@/lib/grafo";

// Cores discretas, uma por grupo (pasta no vault, comunidade no código). "sem nota" fica cinza.
const PALETTE = ["--c-g1", "--c-g2", "--c-g3", "--c-g4", "--c-g5", "--c-g6", "--c-g7", "--c-g8", "--c-g9", "--c-g10"];

// Grafo de força (vis-network, carregado só aqui). obsidian = prefixo do link que abre a nota (vazio no código).
export function Graph({ graph, openUrl }: { graph: G; openUrl?: Record<string, string> }) {
  const box = useRef<HTMLDivElement>(null);
  const net = useRef<Network | null>(null);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(true);
  const groups = useMemo(() => {
    const count = new Map<string, number>();
    for (const n of graph.nodes) count.set(n.group, (count.get(n.group) ?? 0) + 1);
    return [...count].sort((a, b) => b[1] - a[1]).map(([g, c], i) => ({ g, c, token: g === "sem nota" ? "--c-muted" : PALETTE[i % PALETTE.length] }));
  }, [graph]);

  useEffect(() => {
    let dead = false;
    (async () => {
      const { Network } = await import("vis-network/standalone");
      if (dead || !box.current) return;
      const computed = getComputedStyle(document.documentElement);
      const read = (token: string) => computed.getPropertyValue(token).trim();
      const palette = new Map(groups.map((x) => [x.g, read(x.token)]));
      const muted = read("--c-muted");
      const ink = read("--c-ink");
      const line = read("--c-line");
      const nodes = graph.nodes.map((n) => ({
        id: n.id, label: n.label, value: n.size, color: { background: palette.get(n.group), border: palette.get(n.group), highlight: { background: ink, border: ink } },
        title: `${n.label} · ${n.group}`,
      }));
      const edges = graph.edges.map((e) => ({ from: e.from, to: e.to }));
      const options = {
        nodes: { shape: "dot" as const, scaling: { min: 5, max: 22 }, font: { color: muted, size: 12 } },
        edges: { color: { color: line, highlight: muted }, width: 0.6, smooth: false, arrows: { to: { enabled: graph.edges.length < 600, scaleFactor: 0.4 } } },
        physics: { solver: "forceAtlas2Based" as const, stabilization: { iterations: 150 }, forceAtlas2Based: { gravitationalConstant: -40, springLength: 80 } },
        interaction: { hover: true, tooltipDelay: 150 },
      };
      net.current = new Network(box.current, { nodes, edges }, {
        ...options,
      });
      // O canvas e os tooltips criados pela biblioteca também seguem o tema.
      const themeSurface = () => {
        if (!box.current) return;
        const styles = getComputedStyle(document.documentElement);
        const value = (token: string) => styles.getPropertyValue(token).trim();
        box.current.style.backgroundColor = value("--c-bg");
        box.current.querySelectorAll("canvas").forEach((canvas) => {
          canvas.style.backgroundColor = value("--c-bg");
        });
        box.current.querySelectorAll<HTMLElement>(".vis-tooltip").forEach((tooltip) => {
          Object.assign(tooltip.style, {
            backgroundColor: value("--c-bg"), color: value("--c-fg"),
            borderColor: value("--c-muted"), borderRadius: "0", boxShadow: "none",
            fontFamily: "inherit",
          });
        });
      };
      const surfaces = new MutationObserver(themeSurface);
      surfaces.observe(box.current, { childList: true, subtree: true });
      themeSurface();
      const media = matchMedia("(prefers-color-scheme: dark)");
      const updateTheme = () => {
        themeSurface();
        const styles = getComputedStyle(document.documentElement);
        const value = (token: string) => styles.getPropertyValue(token).trim();
        const newMuted = value("--c-muted");
        const newInk = value("--c-ink");
        const newLine = value("--c-line");
        const live = net.current as (Network & { body: { data: { nodes: { update: (items: unknown[]) => void } } } }) | null;
        live?.setOptions({ nodes: { font: { color: newMuted } }, edges: { color: { color: newLine, highlight: newMuted } } });
        live?.body.data.nodes.update(graph.nodes.map((n) => {
          const group = groups.find((g) => g.g === n.group);
          const groupColor = value(group?.token ?? "--c-muted");
          return { id: n.id, color: { background: groupColor, border: groupColor, highlight: { background: newInk, border: newInk } } };
        }));
      };
      media.addEventListener("change", updateTheme);
      const theme = new MutationObserver(updateTheme);
      theme.observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style", "data-theme"] });
      const disposeTheme = () => {
        media.removeEventListener("change", updateTheme);
        theme.disconnect();
        surfaces.disconnect();
      };
      net.current.once("stabilizationIterationsDone", () => { setBusy(false); net.current?.setOptions({ physics: false }); });
      net.current.on("doubleClick", (p) => { const u = p.nodes[0] && openUrl?.[p.nodes[0]]; if (u) location.href = u; });
      (net.current as Network & { __disposeTheme?: () => void }).__disposeTheme = disposeTheme;
    })();
    return () => { dead = true; (net.current as (Network & { __disposeTheme?: () => void }) | null)?.__disposeTheme?.(); net.current?.destroy(); net.current = null; };
  }, [graph, groups, openUrl]);

  const find = (v: string) => {
    setQ(v);
    const hit = v.trim() && graph.nodes.find((n) => n.label.toLowerCase().includes(v.trim().toLowerCase()));
    if (hit && net.current) { net.current.selectNodes([hit.id]); net.current.focus(hit.id, { scale: 1.2, animation: true }); }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-3">
        <input value={q} onChange={(e) => find(e.target.value)} placeholder="Buscar nó…" aria-label="Buscar nó"
          className="min-h-11 w-full md:w-64" />
        <span className="text-xs text-muted">{graph.nodes.length} nós · {graph.edges.length} ligações{openUrl && " · duplo clique abre no Obsidian"}</span>
      </div>
      <div className="linha relative border-b border-line">
        <div ref={box} className="h-[70vh] min-h-[420px] w-full bg-bg" />
        {graph.nodes.length === 0 ? (
          <p className="pointer-events-none absolute inset-0 grid place-items-center bg-[var(--c-bg)]/80 text-sm text-muted">Nada para mostrar no grafo ainda.</p>
        ) : busy && <p className="pointer-events-none absolute inset-0 grid place-items-center bg-[var(--c-bg)]/80 text-sm text-fg">Organizando…</p>}
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
        {groups.map((x) => (
          <li key={x.g} className="flex items-center gap-1.5"><span className="size-2 rounded-full" style={{ background: `var(${x.token})` }} />{x.g} <span className="opacity-60">{x.c}</span></li>
        ))}
      </ul>
    </div>
  );
}
