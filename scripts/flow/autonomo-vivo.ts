import { etapasIntegracao, type DependenciasAutonomo, type EstadoAutonomo, type Validacao } from "./autonomo.ts";

type Dependencias = Omit<DependenciasAutonomo, "validar"> & { validar(base: string, sha: string, conflito?: boolean): Promise<Validacao> };
// A política de integração pertence a autonomo.ts; aqui só aguardamos a validação.
export async function integrarAutomaticoAoVivo(t: EstadoAutonomo, d: Dependencias): Promise<{ integrado: boolean; motivo: string }> {
  const etapas = etapasIntegracao(t, d);
  let passo = etapas.next();
  while (!passo.done) {
    try { passo = etapas.next(await d.validar(passo.value.base, passo.value.sha, passo.value.conflito)); }
    catch (erro) { passo = etapas.throw(erro); }
  }
  return passo.value;
}
