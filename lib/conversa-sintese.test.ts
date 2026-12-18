import assert from "node:assert/strict";
import { test } from "node:test";
import { iniciarSintese } from "./conversa-sintese.ts";

function ambiente(idiomas: string[] = []) {
  let agora = 0;
  let vozes = idiomas.map((lang) => ({ lang }) as SpeechSynthesisVoice);
  let encerramentos = 0;
  let cancelamentos = 0;
  const falas: SpeechSynthesisUtterance[] = [];
  const eventos = new EventTarget();
  const timers = new Map<() => void, number>();
  const fala = { text: "Olá!", voice: null, lang: "", onstart: null, onend: null, onerror: null } as SpeechSynthesisUtterance;
  const synth = {
    getVoices: () => vozes,
    speak: (utterance: SpeechSynthesisUtterance) => { falas.push(utterance); },
    cancel: () => { cancelamentos++; },
    addEventListener: eventos.addEventListener.bind(eventos),
    removeEventListener: eventos.removeEventListener.bind(eventos),
  };
  const cancelar = iniciarSintese(synth, fala, () => { encerramentos++; }, (callback, ms) => {
    timers.set(callback, agora + ms);
    return () => { timers.delete(callback); };
  });
  return {
    fala, falas, cancelar,
    encerramentos: () => encerramentos,
    cancelamentos: () => cancelamentos,
    pendentes: () => timers.size,
    vozes: (...idiomas: string[]) => {
      vozes = idiomas.map((lang) => ({ lang }) as SpeechSynthesisVoice);
      eventos.dispatchEvent(new Event("voiceschanged"));
    },
    evento: (tipo: "onstart" | "onend" | "onerror") => fala[tipo]?.call(fala, {} as SpeechSynthesisEvent & SpeechSynthesisErrorEvent),
    avancar: (ms: number) => {
      const ate = agora + ms;
      for (;;) {
        const proximo = [...timers.entries()].filter(([, t]) => t <= ate).sort((a, b) => a[1] - b[1])[0];
        if (!proximo) break;
        const [callback, t] = proximo;
        agora = t; timers.delete(callback); callback();
      }
      agora = ate;
    },
  };
}

test("síntese aguarda as vozes e prefere pt-BR", () => {
  const a = ambiente();
  assert.equal(a.falas.length, 0);
  a.vozes("en-US", "pt-PT", "pt-BR");
  assert.equal(a.falas.length, 1);
  assert.equal(a.fala.voice?.lang, "pt-BR");
  a.vozes("pt-PT");
  assert.equal(a.falas.length, 1);
  a.cancelar();
  assert.equal(a.pendentes(), 0);
});

test("síntese usa pt disponível ou tenta pt-BR após espera limitada por vozes", () => {
  const pt = ambiente(["en-US", "pt-PT"]);
  assert.equal(pt.fala.lang, "pt-PT");
  pt.cancelar();
  const semVozes = ambiente();
  semVozes.avancar(999);
  assert.equal(semVozes.falas.length, 0);
  semVozes.avancar(1);
  assert.equal(semVozes.falas.length, 1);
  assert.equal(semVozes.fala.lang, "pt-BR");
  semVozes.cancelar();
});

test("síntese bloqueada conclui uma única vez mesmo sem eventos", () => {
  const a = ambiente(["pt-BR"]);
  const fimAtrasado = a.fala.onend;
  a.avancar(2499);
  assert.equal(a.encerramentos(), 0);
  a.avancar(1);
  assert.equal(a.encerramentos(), 1);
  assert.equal(a.cancelamentos(), 1);
  fimAtrasado?.call(a.fala, {} as SpeechSynthesisEvent);
  assert.equal(a.encerramentos(), 1);
  assert.equal(a.pendentes(), 0);
});

test("fala iniciada tem limite proporcional mesmo sem onend", () => {
  const a = ambiente(["pt-BR"]);
  a.fala.text = "a".repeat(200);
  a.evento("onstart");
  a.avancar(23999);
  assert.equal(a.encerramentos(), 0);
  a.avancar(1);
  assert.equal(a.encerramentos(), 1);
  assert.equal(a.pendentes(), 0);
});

test("fim e erro liberam timers sem concluir novamente", () => {
  for (const evento of ["onend", "onerror"] as const) {
    const a = ambiente(["pt-BR"]);
    a.evento("onstart");
    a.evento(evento);
    a.avancar(30000);
    assert.equal(a.encerramentos(), 1);
    assert.equal(a.cancelamentos(), 1);
    assert.equal(a.pendentes(), 0);
  }
});

test("cancelamento durante espera ou fala invalida eventos atrasados", () => {
  for (const idiomas of [[], ["pt-BR"]]) {
    const a = ambiente(idiomas);
    const fimAtrasado = a.fala.onend;
    a.cancelar(); a.cancelar();
    a.vozes("pt-BR");
    fimAtrasado?.call(a.fala, {} as SpeechSynthesisEvent);
    a.avancar(30000);
    assert.equal(a.encerramentos(), 0);
    assert.equal(a.cancelamentos(), 1);
    assert.equal(a.pendentes(), 0);
    assert.equal(a.falas.length, idiomas.length ? 1 : 0);
  }
});
