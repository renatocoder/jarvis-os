import type { Action } from "../acoes.ts";
import { atualizarUltron, ErroUltron, lerUltron } from "../ultron.ts";
import { registrarEventoLead } from "../ultron-demos.ts";
import { TIPOS, validarEvento, validarReqId, validarSlug } from "../ultron-leads.ts";

const CAMPOS = ["contatados", "respostas", "vendas", "demos", "leads"] as const;
const moeda = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });

function status(dados: ReturnType<typeof lerUltron>): string {
  const { dia, prazo, restantes, parada, funil: f } = dados;
  const falta = restantes === 1 ? "falta 1 dia" : `faltam ${restantes} dias`;
  return `Dia ${dia} de ${prazo}, ${f.leads} leads, ${f.demos} demos, ${f.contatados} contatados, ${f.respostas} respostas, ${f.vendas} vendas, receita ${moeda.format(f.receita)}; ${falta} para a parada (${parada})${restantes === 0 ? "; estado: parado" : ""}.`;
}

export const ultron_registrar: Action = {
  description: "Registra contagens do funil Ultron (campo/delta) ou um evento informado pelo usuário (slug/evento/nota opcional). Modos exclusivos. Receita só acompanha vendas. Só registra; não envia mensagens nem busca leads.",
  properties: {
    campo: { type: "string", description: "contagem do funil a incrementar", enum: CAMPOS },
    delta: { type: "number", description: "quantidade inteira não negativa a somar" },
    receita: { type: "number", description: "receita em reais, não negativa, com até duas casas decimais; só para vendas" },
    slug: { type: "string", description: "slug da demo cujo contato será registrado" },
    evento: { type: "string", description: "evento de contato informado pelo usuário", enum: TIPOS },
    nota: { type: "string", description: "nota opcional, até 280 caracteres, sem controles" },
    reqId: { type: "string", description: "identificador opcional para evitar repetir um evento" },
  },
  required: [],
  check(a) {
    const contato = ["slug", "evento", "nota"].some((chave) => Object.hasOwn(a, chave));
    if (contato) {
      if (["campo", "delta", "receita"].some((chave) => Object.hasOwn(a, chave))) throw new ErroUltron("Informe somente slug/evento ou campo/delta.");
      const slug = validarSlug(a.slug);
      const evento = validarEvento({ tipo: a.evento, em: new Date().toISOString(), ...(Object.hasOwn(a, "nota") ? { nota: a.nota } : {}) });
      const reqId = validarReqId(a.reqId);
      return { slug, evento: evento.tipo, ...(evento.nota === undefined ? {} : { nota: evento.nota }), ...(reqId === undefined ? {} : { reqId }) };
    }
    const campo = typeof a.campo === "string" ? a.campo.trim().toLowerCase() : "";
    if (!CAMPOS.includes(campo as typeof CAMPOS[number])) throw new ErroUltron("Campo não permitido.");
    const delta = (typeof a.delta === "number" || (typeof a.delta === "string" && a.delta.trim())) ? Number(a.delta) : NaN;
    if (!Number.isSafeInteger(delta) || delta < 0) throw new ErroUltron("Informe um inteiro não negativo.");
    if (!Object.hasOwn(a, "receita")) {
      if (delta === 0) throw new ErroUltron("Informe um delta maior que zero ou a receita de uma venda.");
      return { campo, delta };
    }
    if (campo !== "vendas") throw new ErroUltron("Receita só pode acompanhar vendas.");
    const valor = typeof a.receita === "string" || typeof a.receita === "number" ? String(a.receita).trim().replace(",", ".") : "";
    if (!/^\d+(?:\.\d{1,2})?$/.test(valor)) throw new ErroUltron("Receita deve ser um valor não negativo com até duas casas decimais.");
    const receita = Number(valor);
    if (!Number.isFinite(receita) || !Number.isSafeInteger(Math.round(receita * 100))) throw new ErroUltron("Receita fora do limite permitido.");
    return { campo, delta, receita };
  },
  preview: (a) => a.slug === undefined
    ? `Registrar +${a.delta} ${a.campo} no Ultron${a.receita === undefined ? "" : ` (${moeda.format(Number(a.receita))})`}`
    : `Registrar ${a.evento} em ${a.slug}`,
  run(a, ctx) {
    const reqId = ctx?.reqId?.replace(/[^\w-]/g, "-");
    if (reqId !== undefined && (!reqId || reqId.length > 64)) throw new ErroUltron("Identificador inválido.");
    if (a.slug !== undefined) {
      const evento = validarEvento({ tipo: a.evento, em: new Date().toISOString(), ...(a.nota === undefined ? {} : { nota: a.nota }) });
      const resultado = registrarEventoLead(String(a.slug), evento, undefined, undefined, reqId ?? validarReqId(a.reqId));
      return resultado.repetido ? "Já registrado." : "Evento registrado.";
    }
    const id = reqId === undefined ? {} : { reqId };
    const pedido = { campo: a.campo, delta: a.delta, ...id };
    const dados = atualizarUltron(a.receita === undefined ? pedido : [pedido, { campo: "receita", delta: a.receita, ...id }]);
    return `${dados.repetido ? "Já registrado. " : ""}${status(dados)}`;
  },
};

export const ultron_status: Action = {
  description: "Consulta o dia, as contagens, a receita e o prazo de parada do funil Ultron, sem dados pessoais de leads.",
  properties: {},
  required: [],
  check: () => ({}),
  preview: () => "Consultar status do Ultron",
  run: () => status(lerUltron()),
};
