// E/S da fila do Flow. Nenhuma função reescreve um arquivo com dados lidos antes: cada uma trava um arquivo auxiliar
// (<arq>.lock, criado com "wx"; nunca o próprio arquivo, que é trocado por rename), relê o conteúdo e grava via tmp + rename.
import { closeSync, openSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from "node:fs";

const espera = (ms: number) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

export function comTrava<T>(arq: string, fn: () => T, limiteMs = 15000): T {
  const trava = `${arq}.lock`;
  const fim = Date.now() + limiteMs;
  for (;;) {
    try { const fd = openSync(trava, "wx"); writeFileSync(fd, String(process.pid)); closeSync(fd); break; }
    catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
      try {
        const dono = Number(readFileSync(trava, "utf8"));
        let morto = false;
        if (dono) { try { process.kill(dono, 0); } catch (k) { morto = (k as NodeJS.ErrnoException).code === "ESRCH"; } }
        else morto = Date.now() - statSync(trava).mtimeMs > 30000; // criada e nunca preenchida
        if (morto) { unlinkSync(trava); continue; }
      } catch { continue; /* sumiu entre a checagem e a leitura */ }
      if (Date.now() >= fim) throw new Error(`trava de ${arq} ocupada`);
      espera(20);
    }
  }
  try { return fn(); } finally { try { unlinkSync(trava); } catch { /* já removida */ } }
}

export function gravarAtomico(arq: string, texto: string) {
  const tmp = `${arq}.tmp-${process.pid}`;
  writeFileSync(tmp, texto);
  renameSync(tmp, arq);
}

const ler = (arq: string) => { try { return readFileSync(arq, "utf8"); } catch { return ""; } };

export function acrescentar(arq: string, linha: string) {
  comTrava(arq, () => {
    const atual = ler(arq);
    gravarAtomico(arq, `${atual}${atual && !atual.endsWith("\n") ? "\n" : ""}${linha}\n`);
  });
}

// Prefixo do pedido na fila que força `flow --manual` (aprovação por SHA mesmo com o auto-aprovar ligado).
export const MARCA_MANUAL = "[manual] ";
export const separarManual = (pedido: string) =>
  pedido.startsWith(MARCA_MANUAL) ? { manual: true, pedido: pedido.slice(MARCA_MANUAL.length) } : { manual: false, pedido };

// "- [ ] [área] pedido" -> pedido
export const pedidoDaLinha = (linha: string) => linha.slice(6).trim().replace(/^\[[\wÀ-ú-]+\] /, "");

// O pedido original sai intacto (chaves, aspas e JSON incluídos): só quebras de linha viram espaço, para caber em uma linha da fila.
export const umaLinha = (pedido: string) => pedido.replace(/\s*[\r\n]+\s*/g, " ").trim();
// Restrição de chaves vale só para achados de revisão, nunca para o pedido.
export const limparChaves = (achado: string) => umaLinha(achado).replace(/[{}]/g, "");

// "- [x] <tid> [área] pedido" -> área ("" se a linha não tinha etiqueta)
export const areaDaLinhaEnviada = (linha: string, tid: string) =>
  new RegExp(`^- \\[x\\] ${tid} \\[([\\wÀ-ú-]+)\\] `).exec(linha)?.[1] ?? "";

// Troca só a primeira linha idêntica a linhaOriginal; se ela sumiu, não faz nada. Devolve se trocou.
export function marcarEnviado(arq: string, linhaOriginal: string, tid: string): boolean {
  return comTrava(arq, () => {
    const linhas = ler(arq).split("\n");
    const i = linhas.indexOf(linhaOriginal);
    if (i < 0) return false;
    const etiqueta = /^- \[ \] (\[[\wÀ-ú-]+\] )/.exec(linhaOriginal)?.[1] ?? ""; // guarda a área/projeto para reenfileirar
    linhas[i] = `- [x] ${tid} ${etiqueta}${pedidoDaLinha(linhaOriginal)}`;
    gravarAtomico(arq, linhas.join("\n"));
    return true;
  });
}

export type MapaAreas = Record<string, string>;
export const lerAreas = (arq: string): MapaAreas => { try { return JSON.parse(readFileSync(arq, "utf8")); } catch { return {}; } };

// area null remove a chave
export function gravarAreas(arq: string, chave: string, area: string | null) {
  comTrava(arq, () => {
    const mapa = lerAreas(arq);
    if (area === null) delete mapa[chave]; else mapa[chave] = area;
    gravarAtomico(arq, JSON.stringify(mapa));
  });
}

// Confere a ocupação e reserva sob a mesma trava: `ocupada(mapa)` diz se a área já está em uso. Devolve se reservou.
export function reservarArea(arq: string, chave: string, area: string, ocupada: (mapa: MapaAreas) => boolean): boolean {
  return comTrava(arq, () => {
    const mapa = lerAreas(arq);
    if (ocupada(mapa)) return false;
    mapa[chave] = area;
    gravarAtomico(arq, JSON.stringify(mapa));
    return true;
  });
}

export function trocarChaveAreas(arq: string, de: string, para: string) {
  comTrava(arq, () => {
    const mapa = lerAreas(arq);
    if (!(de in mapa)) return;
    mapa[para] = mapa[de]; delete mapa[de];
    gravarAtomico(arq, JSON.stringify(mapa));
  });
}
