"use server";
import { revalidatePath } from "next/cache";
import { atualizarUltron, ErroUltron } from "../../lib/ultron.ts";
import { marcarLead, registrarEventoLead, sincronizarFunil, type StatusLead } from "../../lib/ultron-demos.ts";
import { validarEvento, validarReqId, validarSlug, type TipoEvento } from "../../lib/ultron-leads.ts";

export type ResultadoUltron = { erro?: string; mensagem?: string };

export async function registrarEventoDemo(slug: string, tipo: TipoEvento, nota: string, reqId: string) {
  try {
    validarSlug(slug);
    if (!validarReqId(reqId)) throw new ErroUltron("Identificador inválido.");
    // Allowlist explícita: nenhum objeto livre do cliente é espalhado no evento.
    const evento = validarEvento({ tipo, em: new Date().toISOString(), nota });
    const resultado = registrarEventoLead(slug, evento, undefined, undefined, reqId);
    revalidatePath("/ultron");
    return { repetido: resultado.repetido, mensagem: resultado.repetido ? "Este evento já estava registrado." : "Evento registrado." };
  } catch (erro) {
    return { erro: erro instanceof ErroUltron ? erro.message : "Não foi possível confirmar o evento. Tente novamente." };
  }
}

export async function marcarDemo(slug: string, status: StatusLead) {
  try {
    const lead = marcarLead(slug, status);
    sincronizarFunil();
    revalidatePath("/ultron");
    return { repetido: lead.repetido, mensagem: lead.repetido ? "Esta etapa já estava registrada." : "Etapa registrada." };
  } catch (erro) {
    return { erro: erro instanceof ErroUltron ? erro.message : "Não foi possível confirmar a etapa. Tente novamente." };
  }
}

export async function registrarUltron(_anterior: ResultadoUltron | null, form: FormData): Promise<ResultadoUltron> {
  try {
    for (const chave of form.keys()) {
      if (!["campo", "valor", "reqId"].includes(chave) && !chave.startsWith("$ACTION_")) throw new ErroUltron("Somente números do funil são permitidos.");
    }
    const campo = form.get("campo"), valor = form.get("valor"), reqId = form.get("reqId");
    if (typeof valor !== "string" || !valor.trim() || typeof reqId !== "string") throw new ErroUltron("Informe o valor e um identificador válido.");
    let resultado;
    if (campo === "vendas") {
      resultado = atualizarUltron([
        { campo: "vendas", delta: 1, reqId },
        { campo: "receita", delta: valor.trim().replace(",", "."), reqId },
      ]);
    } else if (campo === "contatados" || campo === "respostas") {
      if (!/^\d+$/.test(valor.trim()) || Number(valor) < 1) throw new ErroUltron("Informe uma quantidade inteira maior que zero.");
      resultado = atualizarUltron({ campo, delta: Number(valor), reqId });
    } else throw new ErroUltron("Registro não permitido.");
    revalidatePath("/ultron");
    return { mensagem: resultado.repetido ? "Este registro já foi contabilizado." : "Registro salvo." };
  } catch (e) {
    return { erro: e instanceof ErroUltron ? e.message : "Não foi possível confirmar o registro. Tente novamente com o mesmo formulário." };
  }
}
