"use client";
import { useState } from "react";
import type { Query } from "@/lib/trabalho";
import { Card, Linha } from "@/components/ui";

// Copia e confirma no próprio botão (consulta, resumo da semana).
export function Copy({ text, label = "Copiar", className = "" }: { text: string; label?: string; className?: string }) {
  const [ok, setOk] = useState(false);
  return (
    <button type="button" onClick={() => navigator.clipboard.writeText(text).then(() => { setOk(true); setTimeout(() => setOk(false), 1800); })}
      aria-live="polite" className={`btn-ghost ${className}`}>
      {ok ? "Copiado" : label}
    </button>
  );
}

const norm = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

// Busca única nas consultas salvas e no glossário: no meio de uma reunião, digita a sigla ou o nome da tabela e acha.
export function Reference({ queries, terms }: { queries: Query[]; terms: { term: string; meaning: string }[] }) {
  const [q, setQ] = useState("");
  const [tab, setTab] = useState<"consultas" | "termos">("consultas");
  const n = norm(q.trim());
  const qs = queries.filter((x) => !n || norm(`${x.title} ${x.note} ${x.sql}`).includes(n));
  const ts = terms.filter((x) => !n || norm(`${x.term} ${x.meaning}`).includes(n));

  return (
    <div className="min-w-0 [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center gap-2">
        <label className="min-w-0 flex-[1_1_14rem]">
          <span className="sr-only">Buscar na referência</span>
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar sigla, tabela, consulta…" aria-label="Buscar na referência"
            className="w-full" />
        </label>
        <div role="group" aria-label="Tipo de referência" className="segmentado flex-wrap">
          {([["consultas", `Consultas ${qs.length}`], ["termos", `Glossário ${ts.length}`]] as const).map(([k, l]) => (
            <button key={k} type="button" aria-pressed={tab === k} onClick={() => setTab(k)}
              className="chip flex-1">{l}</button>
          ))}
        </div>
      </div>

      {tab === "consultas" ? (
        qs.length ? (
          <Card className="lista-agrupada mt-4">
            <ul>
              {qs.map((x) => (
                <Linha key={x.title} as="li" className="py-2">
                  <div className="w-full min-w-0">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="text-base font-medium text-fg">{x.title}</h3>
                        {x.note && <p className="mt-0.5 text-sm text-muted">{x.note}</p>}
                      </div>
                      <Copy text={x.sql} className="shrink-0" />
                    </div>
                    <pre tabIndex={0} role="region" aria-label={`SQL de ${x.title}`} className="mt-3 max-h-56 w-full min-w-0 max-w-full overflow-auto bg-raised px-3 py-3 font-mono text-sm leading-relaxed text-fg [border-radius:var(--radius-card)]">{x.sql}</pre>
                  </div>
                </Linha>
              ))}
            </ul>
          </Card>
        ) : <Empty title={n ? "Nenhuma consulta com isso." : "Nenhuma consulta salva."}>{n ? "Tente buscar por outra palavra ou pelo nome de uma tabela." : "Guarde uma consulta em “Salvar consulta” abaixo. Da próxima vez é só copiar."}</Empty>
      ) : ts.length ? (
        <Card className="lista-agrupada mt-4">
          <dl>
            {ts.map((x) => (
              <div key={x.term} className="linha flex-wrap">
                <dt className="min-w-0 basis-full text-base font-medium text-fg">{x.term}</dt>
                <dd className="min-w-0 basis-full text-base text-muted">{x.meaning}</dd>
              </div>
            ))}
          </dl>
        </Card>
      ) : <Empty title={n ? "Nenhum termo com isso." : "Nenhum termo salvo."}>{n ? "Tente outra sigla ou palavra para buscar no glossário." : "Use “Novo termo” abaixo para anotar uma sigla, tabela ou sistema que ouvir no trabalho."}</Empty>}
    </div>
  );
}

const Empty = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <Card className="mt-4 space-y-2 text-sm leading-relaxed">
    <p className="font-medium text-fg">{title}</p>
    <p className="text-muted">{children}</p>
  </Card>
);
