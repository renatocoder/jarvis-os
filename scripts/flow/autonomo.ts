// Orquestração sem subprocessos próprios: o chamador mantém a trava até merge/registro.
export type Validacao = { gateOk: boolean; gateSha?: string; revisaoOk: boolean; revisaoSha?: string };
export type EstadoAutonomo = Validacao & { base: string; ramoBase: string; automaticoTentado?: boolean; bloqueio?: string };
export type DependenciasAutonomo = {
  head(): string; principal(): string; ramo(): string; limpo(): boolean; ancestral(base: string, head: string): boolean;
  rebase(base: string): boolean; validar(base: string, sha: string, conflito?: boolean): Validacao; merge(sha: string): boolean;
  salvar(t: EstadoAutonomo): void;
};
const SHA = /^[0-9a-f]{40}$/;
export const saidaGateValida = (status: number | null, texto: string) => status === 0 && /^GATE OK\s*$/m.test(texto);
export const saidaRevisaoValida = (texto: string) => /^OK\s*(?:\r?\n|$)/i.test(texto.trim());
export function provasAtuais(t: Validacao, sha: string) {
  return SHA.test(sha) && t.gateOk === true && t.revisaoOk === true && t.gateSha === sha && t.revisaoSha === sha;
}
type Resultado = { integrado: boolean; motivo: string };
// Uma única sequência de decisões; os adaptadores só executam a validação solicitada.
export function* etapasIntegracao(t: EstadoAutonomo, d: Omit<DependenciasAutonomo, "validar">): Generator<{ base: string; sha: string; conflito: boolean }, Resultado, Validacao> {
  const bloquear = (motivo: string) => { t.bloqueio = motivo; d.salvar(t); return { integrado: false, motivo }; };
  if (t.automaticoTentado) return { integrado: false, motivo: t.bloqueio ?? "Integração automática já tentada; não será repetida." };
  t.automaticoTentado = true;
  d.salvar(t); // durável antes de qualquer efeito (inclusive rebase)
  try {
    let head = d.head();
    if (!provasAtuais(t, head)) return bloquear("Gate ou revisão ausentes, reprovados ou de outro SHA.");
    let conflitou = false;
    // Se só o principal andou durante a validação (ramo, limpeza e HEAD conferem), volta ao rebase: no máximo 2 vezes.
    for (let giros = 0; ; giros++) {
      const principal = d.principal();
      if (!SHA.test(t.base) || !SHA.test(principal) || !/^refs\/heads\/(main|master)$/.test(t.ramoBase) || d.ramo() !== t.ramoBase) return bloquear("Branch/base principal não confere.");
      if (!d.limpo()) return bloquear("Checkout principal ou worktree com alterações não commitadas.");
      if (!d.ancestral(t.base, head) || !d.ancestral(t.base, principal)) return bloquear("A base da tarefa divergiu do checkout principal.");
      if (principal !== t.base) {
        // Rebase invalida as provas anteriores. Conflito: uma única vez o chamador corrige (validar recebe conflito=true).
        t.gateOk = false; t.revisaoOk = false; t.gateSha = undefined; t.revisaoSha = undefined;
        d.salvar(t);
        const antesRebase = d.head();
        const conflito = !d.rebase(principal);
        if (conflito && conflitou) return bloquear("Rebase com conflito ou falha; integração interrompida.");
        conflitou ||= conflito;
        t.base = principal;
        head = d.head();
        if (!SHA.test(head)) return bloquear("Rebase não devolveu um HEAD válido.");
        Object.assign(t, yield { base: principal, sha: head, conflito });
        d.salvar(t);
        head = d.head();
        if (conflito && head === antesRebase) return bloquear("Conflito de rebase sem correção; integração interrompida.");
        if (!provasAtuais(t, head)) return bloquear("Gate e revisão precisam aprovar o SHA novo após o rebase.");
      }
      if (d.head() !== head || d.ramo() !== t.ramoBase || !d.limpo()) return bloquear("Checkout mudou durante a validação; não integrei.");
      if (d.principal() !== principal) {
        if (giros >= 2) return bloquear("O principal mudou durante a validação 3 vezes; não integrei.");
        continue;
      }
      if (!d.merge(head)) return bloquear("Merge ff-only falhou; não será repetido automaticamente.");
      return { integrado: true, motivo: "Integrada após gate e revisão do HEAD atual." };
    }
  } catch { return bloquear("Falha na integração automática; consulte o log. Não vou repetir automaticamente."); }
}

export function integrarAutomatico(t: EstadoAutonomo, d: DependenciasAutonomo): Resultado {
  const etapas = etapasIntegracao(t, d);
  let passo = etapas.next();
  while (!passo.done) {
    try { passo = etapas.next(d.validar(passo.value.base, passo.value.sha, passo.value.conflito)); }
    catch (erro) { passo = etapas.throw(erro); }
  }
  return passo.value;
}
