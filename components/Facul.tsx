import type { Course } from "@/lib/life";

// Menções acadêmicas: SS, MS, MM aprovam; MI, II, SR, RF reprovam (vermelho com texto explícito).
const FAIL = ["MI", "II", "SR", "RF"];
const label = ["1ª", "2ª", "3ª", "4ª"];

export function Mencoes({ c }: { c: Course }) {
  if (!c.mencoes.length && !c.final) return <span className="text-sm text-muted">Sem menção ainda</span>;
  return (
    <dl className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
      {c.mencoes.map((m, i) => (
        <div key={i} className="flex flex-wrap gap-1.5"><dt className="text-muted">{label[i] ?? `${i + 1}ª`}</dt><dd className={`font-medium ${FAIL.includes(m) ? "text-down" : "text-muted"}`}>{m}{FAIL.includes(m) && <span> · Reprovada</span>}</dd></div>
      ))}
      {c.final && <div className="flex flex-wrap gap-1.5"><dt className="text-muted">Final</dt><dd className={`font-medium ${FAIL.includes(c.final) ? "text-down" : "text-muted"}`}>{c.final}{FAIL.includes(c.final) && <span> · Reprovada</span>}</dd></div>}
    </dl>
  );
}

// Risco de faltas não é atraso: mantém os tokens neutros e o aviso escrito, a partir de 80%.
export function FaltasBar({ c }: { c: Course }) {
  if (c.faltas == null) return null;
  const limit = c.limit || 15;
  const risk = c.faltas >= limit * 0.8;
  return (
    <div>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
        <span className="text-muted">Faltas</span>
        <span className="text-muted tabular-nums">{c.faltas} de {limit}{c.faltas < limit && <span> · pode mais {limit - c.faltas}</span>}</span>
      </div>
      <div className="mt-2"><progress className="progresso" value={c.faltas} max={limit} aria-label={`Faltas: ${c.faltas} de ${limit}`} /></div>
      {risk && <p className="mt-2 text-sm text-fg">Risco de reprovar por falta</p>}
    </div>
  );
}

export const slug = (name: string) => encodeURIComponent(name);

// Salas da matéria com a bolinha do Espaço Aluno: cheia na sala da próxima aula, vazada nas outras.
// Sem marcação (a aula da semana já passou), só os nomes. Tinta, não verde: verde no app é dinheiro que entra.
export function Rooms({ c, compact }: { c: Course; compact?: boolean }) {
  if (!c.rooms.length) return null;
  const marked = !!c.next;
  return (
    <ul className={compact ? "space-y-0.5" : "space-y-1"}>
      {c.rooms.map((r) => {
        const next = c.next?.room === r;
        return (
          <li key={r} className={`flex items-start gap-1.5 ${compact ? "text-xs" : "text-sm"} ${next ? "text-fg" : "text-muted"}`} title={next ? `Próxima aula: ${r}${c.next!.place ? ` · ${c.next!.place}` : ""}` : r}>
            {marked && <span aria-hidden className={`mt-[0.35em] size-2 shrink-0 rounded-full ${next ? "bg-fg" : "ring-1 ring-inset ring-muted"}`} />}
            <span className="min-w-0">
              <span>{r}</span>
              {next && <span className="sr-only"> (próxima aula)</span>}
              {next && !compact && c.next!.place && <span className="block text-xs text-muted">{c.next!.place}</span>}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
