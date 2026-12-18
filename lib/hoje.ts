export type ItemHoje = {
  id: string;
  tipo: "rotina" | "tarefa" | "prova" | "evento";
  inicio: string | null;
  fim: string | null;
  titulo: string;
  feito: boolean;
  ref: string | number;
};

// Datas já chegam limitadas ao dia de Brasília; horários HH:MM ordenam como texto.
export function agendaHoje(itens: ItemHoje[], hora: string) {
  const ordenados = [...itens].sort((a, b) => (a.inicio ?? "25:00").localeCompare(b.inicio ?? "25:00"));
  const atual = ordenados.findLast((item, i) => {
    if (!item.inicio) return false;
    const fim = item.fim ?? (item.tipo === "rotina"
      ? ordenados.slice(i + 1).find((p) => p.tipo === "rotina" && p.inicio)?.inicio ?? "24:00"
      : item.inicio);
    return item.inicio <= hora && hora < fim;
  });
  const agora = atual ?? ordenados.find((item) => item.inicio && item.inicio > hora) ?? null;
  const futuros = ordenados.filter((item) => item !== agora && (
    !item.inicio || item.inicio > hora
    || (!item.feito && (item.tipo === "tarefa" || item.tipo === "prova"))
  ));
  return { agora, proximos: futuros.slice(0, 3), restantes: Math.max(0, futuros.length - 3) };
}
