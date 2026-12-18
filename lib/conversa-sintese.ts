type Sintetizador = Pick<SpeechSynthesis, "getVoices" | "speak" | "cancel" | "addEventListener" | "removeEventListener">;
type Agendar = (callback: () => void, ms: number) => () => void;

const agendarTimeout: Agendar = (callback, ms) => {
  const timer = setTimeout(callback, ms);
  return () => clearTimeout(timer);
};

// Cada tentativa tem limites mesmo quando o navegador omite os eventos da síntese.
export function iniciarSintese(synth: Sintetizador, fala: SpeechSynthesisUtterance, terminou: () => void,
  agendar: Agendar = agendarTimeout): () => void {
  let ativa = true;
  let iniciada = false;
  let cancelarEspera = () => {};
  let cancelarLimite = () => {};

  const cancelar = () => {
    if (!ativa) return;
    ativa = false;
    cancelarEspera(); cancelarLimite();
    synth.removeEventListener("voiceschanged", vozesMudaram);
    fala.onstart = null; fala.onend = null; fala.onerror = null;
    synth.cancel();
  };
  const concluir = () => {
    if (!ativa) return;
    cancelar();
    terminou();
  };
  const iniciar = (vozes: SpeechSynthesisVoice[]) => {
    if (!ativa || iniciada) return;
    iniciada = true;
    cancelarEspera();
    synth.removeEventListener("voiceschanged", vozesMudaram);
    fala.voice = vozes.find((v) => /^pt[-_]br$/i.test(v.lang)) ?? vozes.find((v) => /^pt/i.test(v.lang)) ?? null;
    fala.lang = fala.voice?.lang ?? "pt-BR";
    fala.onend = concluir;
    fala.onerror = concluir;
    fala.onstart = () => {
      if (!ativa) return;
      fala.onstart = null;
      cancelarLimite();
      cancelarLimite = agendar(concluir, Math.max(10000, fala.text.length * 120));
    };
    // Um speak() bloqueado no celular pode nunca emitir sequer onstart/onerror.
    cancelarLimite = agendar(concluir, 2500);
    try { synth.speak(fala); }
    catch { concluir(); }
  };
  function vozesMudaram() {
    const vozes = synth.getVoices();
    if (vozes.length) iniciar(vozes);
  }

  const vozes = synth.getVoices();
  if (vozes.length) iniciar(vozes);
  else {
    synth.addEventListener("voiceschanged", vozesMudaram);
    // Alguns navegadores nunca publicam vozes: ainda tentamos pelo idioma.
    cancelarEspera = agendar(() => iniciar(synth.getVoices()), 1000);
  }
  return cancelar;
}
