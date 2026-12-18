import { ensureNote, parse, read, setFields } from "./vault.ts";
import { today } from "./life.ts";

const ARQUIVO = "trabalho/ultron/funil.md";
const CAMPOS = ["leads", "demos", "contatados", "respostas", "vendas", "receita"] as const;
type Campo = typeof CAMPOS[number];
const INICIAL = "---\ninicio: 2026-11-02\nprazo_dias: 14\nmeta_demos: 5\nleads: 0\ndemos: 0\ncontatados: 0\nrespostas: 0\nvendas: 0\nreceita: 0.00\n---\n";
const REQ_ID = /^[\w-]{1,64}$/;

export class ErroUltron extends Error {}

function inteiro(v: unknown): number {
  if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 0) throw new ErroUltron("Informe um inteiro não negativo.");
  return v;
}

// Não somar reais em ponto flutuante: cada entrada vira centavos antes da soma.
function centavos(v: unknown): number {
  if ((typeof v !== "number" && typeof v !== "string") || !/^\d+(?:\.\d{1,2})?$/.test(String(v).trim())) {
    throw new ErroUltron("Receita deve ser um valor não negativo com até duas casas decimais.");
  }
  const n = Number(v), c = Math.round(n * 100);
  if (!Number.isFinite(n) || !Number.isSafeInteger(c)) throw new ErroUltron("Receita fora do limite permitido.");
  return c;
}

// Datas puras: a diferença independe do fuso e da hora da máquina.
function diaCivil(v: string): number {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new ErroUltron("Data inválida. Use AAAA-MM-DD.");
  const [ano, mes, dia] = v.split("-").map(Number);
  const ms = Date.UTC(ano, mes - 1, dia);
  if (new Date(ms).toISOString().slice(0, 10) !== v) throw new ErroUltron("Data inválida. Use AAAA-MM-DD.");
  return ms / 86400000;
}

function lerNota(criar = true) {
  if (criar) ensureNote(ARQUIVO, INICIAL);
  const { data } = parse(read(ARQUIVO) ?? INICIAL);
  const conhecidas = ["inicio", "prazo_dias", "meta_demos", ...CAMPOS, "req_ids"];
  if (Object.keys(data).some((k) => !conhecidas.includes(k))) throw new ErroUltron("A nota Ultron contém campos não permitidos.");
  const inicio = diaCivil(data.inicio ?? "");
  const prazo = inteiro(Number(data.prazo_dias)), meta_demos = inteiro(Number(data.meta_demos));
  if (!prazo) throw new ErroUltron("O prazo deve ser maior que zero.");
  const funil = {
    leads: inteiro(Number(data.leads)), demos: inteiro(Number(data.demos)),
    contatados: inteiro(Number(data.contatados)), respostas: inteiro(Number(data.respostas)),
    vendas: inteiro(Number(data.vendas)), receita: centavos(data.receita) / 100,
  };
  const ids = data.req_ids ? data.req_ids.split(",") : [];
  if (ids.length > 20 || ids.some((id) => !REQ_ID.test(id))) throw new ErroUltron("Os identificadores da nota Ultron são inválidos.");
  return { inicio, prazo, meta_demos, funil, ids };
}

function resumir(nota: ReturnType<typeof lerNota>, hoje: string) {
  const atual = diaCivil(hoje), dia = atual - nota.inicio + 1;
  const paradaDia = nota.inicio + nota.prazo;
  const parada = new Date(paradaDia * 86400000).toISOString().slice(0, 10);
  const estado = nota.funil.vendas === 0 ? (atual >= paradaDia ? "parado" : dia >= 10 ? "atenção" : "no prazo") : "no prazo";
  return { dia, prazo: nota.prazo, restantes: Math.max(0, nota.prazo - dia + 1), parada, estado, meta_demos: nota.meta_demos, funil: nota.funil };
}

export function lerUltron(hoje = today(), op: { somenteLeitura?: boolean } = {}) {
  diaCivil(hoje);
  return resumir(lerNota(!op.somenteLeitura), hoje);
}

function validar(pedido: unknown) {
  if (!pedido || typeof pedido !== "object" || Array.isArray(pedido)) throw new ErroUltron("Pedido inválido.");
  const p = pedido as Record<string, unknown>;
  if (Object.keys(p).some((k) => !["campo", "valor", "delta", "reqId"].includes(k))) throw new ErroUltron("Somente campos numéricos do funil são permitidos.");
  if (!CAMPOS.includes(p.campo as Campo)) throw new ErroUltron("Campo não permitido.");
  const temValor = Object.hasOwn(p, "valor"), temDelta = Object.hasOwn(p, "delta");
  if (temValor === temDelta) throw new ErroUltron("Informe somente valor ou delta.");
  if (Object.hasOwn(p, "reqId") && (typeof p.reqId !== "string" || !REQ_ID.test(p.reqId))) throw new ErroUltron("Identificador inválido.");
  const campo = p.campo as Campo;
  const entrada = temDelta ? p.delta : p.valor;
  return { campo, numero: campo === "receita" ? centavos(entrada) : inteiro(entrada), somar: temDelta, reqId: p.reqId as string | undefined };
}

// Um lote (venda + receita) usa o mesmo reqId e uma única escrita atômica do vault.
// Valida o pedido inteiro antes de criar ou alterar a nota; nenhum texto livre é persistido.
export function atualizarUltron(pedido: Record<string, unknown> | Record<string, unknown>[], op: { reconciliar?: boolean } = {}) {
  const pedidos = (Array.isArray(pedido) ? pedido : [pedido]).map(validar);
  if (!pedidos.length) throw new ErroUltron("Informe um campo do funil.");
  if (op.reconciliar && pedidos.some((p) => p.somar || p.campo === "receita")) throw new ErroUltron("Reconciliação aceita somente contadores absolutos.");
  const reqId = pedidos[0].reqId;
  if (pedidos.some((p) => p.reqId !== reqId)) throw new ErroUltron("O lote deve usar um único identificador.");
  const nota = lerNota();
  // Um retrato derivado pode voltar a números já vistos (ex.: demo removida ou
  // etapa corrigida). Nesse caso, o hash antigo não pode impedir a reconciliação.
  const coincide = pedidos.every((p) => nota.funil[p.campo] === p.numero);
  if (reqId && nota.ids.includes(reqId) && (!op.reconciliar || coincide)) return { ...resumir(nota, today()), repetido: true };
  const fields: Record<string, string> = {};
  const funil = { ...nota.funil };
  for (const p of pedidos) {
    const atual = p.campo === "receita" ? centavos(funil.receita) : funil[p.campo];
    const resultado = inteiro(p.somar ? atual + p.numero : p.numero);
    fields[p.campo] = p.campo === "receita" ? (resultado / 100).toFixed(2) : String(resultado);
    funil[p.campo] = p.campo === "receita" ? resultado / 100 : resultado;
  }
  if (reqId) fields.req_ids = [...nota.ids.filter((id) => id !== reqId), reqId].slice(-20).join(",");
  setFields(ARQUIVO, fields);
  return { ...resumir({ ...nota, funil }, today()), repetido: false };
}
