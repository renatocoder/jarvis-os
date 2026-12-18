"use client";
import { useActionState } from "react";
import { registrarUltron } from "./actions";

export function RegistroUltron({ campo, rotulo, reqId }: { campo: "contatados" | "respostas" | "vendas"; rotulo: string; reqId: string }) {
  const [resultado, action, pendente] = useActionState(registrarUltron, null);
  const venda = campo === "vendas";
  return (
    <form action={action} className="card min-w-0 space-y-3 p-4">
      <input type="hidden" name="campo" value={campo} />
      <input type="hidden" name="reqId" value={reqId} />
      <label htmlFor={`ultron-${campo}`} className="block text-sm font-medium">{rotulo}</label>
      <input id={`ultron-${campo}`} name="valor" required type={venda ? "text" : "number"}
        inputMode={venda ? "decimal" : "numeric"} min={venda ? undefined : 1} step={venda ? undefined : 1}
        pattern={venda ? "[0-9]+([,.][0-9]{1,2})?" : undefined} placeholder={venda ? "0,00" : "Quantidade"}
        aria-describedby={resultado?.erro ? `ultron-${campo}-erro` : undefined}
        className="min-h-11 min-w-0 w-full" />
      <button disabled={pendente} className="btn-secondary min-h-11 w-full disabled:opacity-50">{pendente ? "Salvando…" : venda ? "Registrar venda" : "Registrar"}</button>
      {resultado?.erro && <p id={`ultron-${campo}-erro`} role="alert" className="text-sm text-fg">{resultado.erro}</p>}
      {resultado?.mensagem && <p role="status" className="text-sm text-muted">{resultado.mensagem}</p>}
    </form>
  );
}
