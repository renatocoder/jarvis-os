// Sessão guiada de foco/respiração por dia da semana (0 = domingo).
const SESSOES = [
  { nome: "Foco Matinal", dias: [1, 6], video: "inpok4MKVLM" },
  { nome: "Respiração Guiada", dias: [2, 5], video: "tybOi4hjZFQ" },
  { nome: "Descompressão", dias: [3, 0], video: "O-6f5wQXSu8" },
  { nome: "Atenção Plena", dias: [4], video: "ZToicYcHIOU" },
];

// Props do card: sessão do dia + estado do hábito "meditar" (travado quando veio da rotina, igual aos chips).
export function pausaProps(date: string, hs: { key: string; done: boolean; auto: boolean; manual: boolean }[]) {
  const s = sessaoDoDia(date);
  const h = hs.find((x) => x.key === "meditar");
  return { nome: s.nome, video: s.video, done: !!h?.done, locked: !!h && h.auto && !h.manual };
}

export function sessaoDoDia(date: string) {
  const dow = new Date(`${date}T12:00:00`).getDay();
  return SESSOES.find((s) => s.dias.includes(dow))!;
}
