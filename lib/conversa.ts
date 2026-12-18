export const CONVERSA = {
  silencioMs: 1200,
  tetoMs: 30000,
  calibraMs: 300,
  semFalaMs: 8000,
  escutaPosRespostaMs: 30000,
} as const;

export type Amostra = { t: number; nivel: number };
type FimDeFala = { parar: boolean; motivo: "silencio" | "teto" | "sem-fala" | null; ouviuFala: boolean };

// Os tempos são relativos ao início da captura; também aceitamos timestamps absolutos.
export function pisoDeFala(amostras: Amostra[]): number {
  const inicio = amostras[0]?.t ?? 0;
  const calibracao = amostras.filter((a) => a.t - inicio < CONVERSA.calibraMs);
  const media = calibracao.reduce((soma, a) => soma + a.nivel, 0) / (calibracao.length || 1);
  return Math.max(0.02, media * 2.5);
}

export function fimDeFala(amostras: Amostra[]): FimDeFala {
  const inicio = amostras[0]?.t ?? 0;
  const agora = amostras.at(-1)?.t ?? inicio;
  const piso = pisoDeFala(amostras);
  let ultimaFala: number | null = null;
  for (const a of amostras) {
    if (a.t - inicio >= CONVERSA.calibraMs && a.nivel > piso) ultimaFala = a.t;
  }
  const ouviuFala = ultimaFala !== null;
  const motivo = agora - inicio >= CONVERSA.tetoMs ? "teto"
    : ultimaFala !== null && agora - ultimaFala >= CONVERSA.silencioMs ? "silencio"
    : !ouviuFala && agora - inicio >= CONVERSA.semFalaMs ? "sem-fala" : null;
  return { parar: motivo !== null, motivo, ouviuFala };
}

export function paraFala(md: string): string {
  const texto = md
    .replace(/```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)/g, " ")
    .replace(/!\[[^\]]*\]\([^\n]*?\)/g, " ")
    .replace(/\[([^\]]+)\]\([^\n]*?\)/g, "$1")
    .replace(/^\s*(?:[-+*]|\d+[.)])\s+(?:\[[ xX]\]\s*)?/gm, "")
    .replace(/^\s*>+\s?/gm, "")
    .replace(/^ {0,3}#{1,6}(?:[\t ]+|$)(.*)$/gm, (_, titulo: string) => titulo.replace(/[\t ]+#+[\t ]*$/, ""))
    .replace(/^ {0,3}(?:(?:\*[\t ]*){3,}|(?:_[\t ]*){3,}|(?:-[\t ]*){3,})$/gm, " ");
  // Código em linha mantém os caracteres literais, retirando apenas as crases.
  return texto.split(/(`+[^`\n]+`+)/).map((trecho) => {
    const codigo = /^(`+)([^`]+)\1$/.exec(trecho);
    if (codigo) return codigo[2];
    return trecho
      .replace(/(\*{1,3})(?=\S)([^\n]*?\S)\1(?!\*)/g, "$2")
      .replace(/(?<![\p{L}\p{N}_])(_{1,3})(?=\S)([^\n]*?\S)\1(?![\p{L}\p{N}_])/gu, "$2");
  }).join("").replace(/\s+/g, " ").trim();
}

export function encerraConversa(texto: string): boolean {
  const simples = texto.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    .toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
  // Cortesia no começo de um pedido não é uma ordem para desligar o microfone.
  return /^(?:jarvis )?(?:tchau|(?:muito )?obrigad[oa]|fica quieto)(?: jarvis)?$/.test(simples);
}
