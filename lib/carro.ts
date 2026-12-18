import { appendToSection, create, parse, read, notes, setFields, setSection, type Note } from "./vault.ts";
import { today } from "./life.ts";

const ARQUIVO = "vida/carros/VEICULO.md";
const SEM_DADO = "sem dado";
export type EstadoCarro = "ok" | "atenção" | "vencido" | "sem dado";
type Saldo = number | "sem dado";
const CAMPOS = ["placa", "km_atual", "km_atualizado_em", "ipva_venc", "seguro_venc", "seguro_seguradora", "licenciamento_venc", "revisao_prox_km", "revisao_prox_data"] as const;
const valor = (v?: string) => v?.trim() || SEM_DADO;
const normalizar = (v: string) => v.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

// Datas civis: decompõe antes de construir um instante UTC, sem interpretar string como fuso local.
function diaCivil(v: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const [ano, mes, dia] = v.split("-").map(Number);
  if (ano < 1000) return null;
  const ms = Date.UTC(ano, mes - 1, dia);
  const d = new Date(ms);
  return d.getUTCFullYear() === ano && d.getUTCMonth() === mes - 1 && d.getUTCDate() === dia ? ms / 86400000 : null;
}

export function diasRestantes(data: string, hoje = today()): Saldo {
  const a = diaCivil(data), b = diaCivil(hoje);
  return a == null || b == null ? SEM_DADO : a - b;
}

function inteiro(v: string): number | null {
  if (!/^\d+$/.test(v)) return null;
  const n = Number(v);
  return Number.isSafeInteger(n) ? n : null;
}

function saldoKm(proximo: number | null, atual: number | null): Saldo {
  return proximo == null || atual == null ? SEM_DADO : proximo - atual;
}

function estado(saldo: Saldo, limite: number): EstadoCarro {
  return saldo === SEM_DADO ? SEM_DADO : saldo <= 0 ? "vencido" : saldo <= limite ? "atenção" : "ok";
}

const GRAVIDADE: Record<EstadoCarro, number> = { "sem dado": 0, ok: 1, "atenção": 2, vencido: 3 };
function pior(estados: EstadoCarro[]): EstadoCarro {
  return estados.reduce<EstadoCarro>((a, b) => GRAVIDADE[b] > GRAVIDADE[a] ? b : a, SEM_DADO);
}

function secao(body: string, titulo: string) {
  const linhas = body.split(/\r?\n/);
  const inicio = linhas.findIndex((l) => l.trim() === `## ${titulo}`);
  if (inicio < 0) return [];
  const fim = linhas.findIndex((l, i) => i > inicio && /^#{1,2}\s/.test(l));
  return linhas.slice(inicio + 1, fim < 0 ? undefined : fim);
}

// Separa antes de aparar: célula vazia não pode deslocar as demais colunas.
function celulas(linha: string) {
  const s = linha.trim(), partes: string[] = [];
  let atual = "", terminaEmPipe = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    terminaEmPipe = false;
    if (c === "\\" && (s[i + 1] === "|" || s[i + 1] === "\\")) atual += s[++i];
    else if (c === "|") { partes.push(atual.trim()); atual = ""; terminaEmPipe = true; }
    else atual += c;
  }
  partes.push(atual.trim());
  if (s.startsWith("|")) partes.shift();
  if (terminaEmPipe) partes.pop();
  return partes;
}

const separador = (l: string) => { const cs = celulas(l); return cs.length > 0 && cs.every((c) => /^:?-{3,}:?$/.test(c)); };

// Posições (dentro da seção) das linhas de dado: linhas da tabela depois do separador e, nas Pendências, itens "- ".
function dadosIdx(sec: string[], lista: boolean) {
  const out: number[] = [];
  const i = sec.findIndex((l, k) => k > 0 && separador(l));
  let fimTabela = -1;
  if (i >= 0) {
    for (let k = i + 1; k < sec.length; k++) {
      if (!sec[k].trim() || !sec[k].includes("|")) break;
      if (!separador(sec[k])) out.push(k);
      fimTabela = k;
    }
  }
  if (lista) sec.forEach((l, k) => { if (k > fimTabela && /^\s*[-*+]\s+/.test(l)) out.push(k); });
  return out;
}
const aparar = (l: string[]) => { const c = [...l]; while (c.length && !c[0].trim()) c.shift(); while (c.length && !c[c.length - 1].trim()) c.pop(); return c; };
const CHECK = /^\s*[-*+]\s+(?:\[([ xX])\]\s+)?(.*)$/; // item de lista, com ou sem caixa [ ]/[x]
const SECOES = ["Manutenções", "Próximas trocas", "Pendências"];

// Sem `indice`: acrescenta (cria a tabela com `cabecalho` se faltar). Com `indice`: substitui a linha de dado nessa posição.
function grava(titulo: string, linha: string, cabecalho: string | null, indice: unknown) {
  if (indice === undefined) { appendToSection(ARQUIVO, titulo, cabecalho ? `${cabecalho}\n${linha}` : linha); return; }
  const sec = secao(read(ARQUIVO)!, titulo), idx = dadosIdx(sec, titulo === "Pendências")[indice as number];
  if (!Number.isInteger(indice) || idx == null) throw new ErroCarro("Registro não encontrado. Atualize os dados do carro.");
  sec[idx] = linha;
  setSection(ARQUIVO, titulo, aparar(sec));
}

function tabela(linhas: string[]) {
  const i = linhas.findIndex((l, k) => k > 0 && separador(l));
  if (i < 0) return { colunas: [] as string[], linhas: [] as string[][] };
  const colunas = celulas(linhas[i - 1]).map(valor);
  const rows: string[][] = [];
  for (const l of linhas.slice(i + 1)) {
    if (!l.trim() || !l.includes("|")) break;
    if (separador(l)) continue;
    const cs = celulas(l);
    rows.push(colunas.map((_, j) => valor(cs[j])));
  }
  return { colunas, linhas: rows };
}

function registros(body: string, titulo: string) {
  const t = tabela(secao(body, titulo));
  return t.linhas.map((cs) => Object.fromEntries(t.colunas.map((col, i) => [normalizar(col), cs[i]])) as Record<string, string>);
}

// Retorna centavos inteiros; ausência e formato inválido nunca entram na soma como zero.
export function custoCentavos(raw: unknown): number | null {
  if (typeof raw !== "string" && typeof raw !== "number") return null;
  const s = String(raw).trim().replace(/^R\$\s*/, "");
  let decimal: string;
  if (/^(?:\d{1,3}(?:\.\d{3})+|\d+),\d{1,2}$/.test(s)) decimal = s.replaceAll(".", "").replace(",", ".");
  else if (/^\d+(?:\.\d{1,2})?$/.test(s)) decimal = s;
  else return null;
  const [reais, centavos = ""] = decimal.split(".");
  const n = Number(reais) * 100 + Number(centavos.padEnd(2, "0"));
  return Number.isSafeInteger(n) ? n : null;
}

function somar(custos: (number | null)[]) {
  const conhecidos = custos.filter((c): c is number => c != null);
  return { total: conhecidos.length ? (conhecidos.reduce((a, b) => a + b, 0) / 100).toFixed(2) : SEM_DADO, sem_custo: custos.length - conhecidos.length };
}

function proxima(v: string) {
  const data = /\b\d{4}-\d{2}-\d{2}\b/.exec(v)?.[0] ?? SEM_DADO;
  const km = /\b(\d+(?:\.\d{3})*)\s*km\b/i.exec(v)?.[1].replaceAll(".", "");
  return { data, km: inteiro(km ?? v) };
}

export function resumirCarro(n: Pick<Note, "data" | "body">, hoje = today()) {
  const campos = Object.fromEntries(CAMPOS.map((k) => [k, valor(n.data[k])])) as Record<typeof CAMPOS[number], string>;
  const kmAtual = inteiro(campos.km_atual);
  const manutencoes = registros(n.body, "Manutenções").map((r, i) => {
    const centavos = custoCentavos(r.custo);
    return { i, data: valor(r.data), km: valor(r.km), item: valor(r.item), custo: centavos == null ? SEM_DADO : (centavos / 100).toFixed(2), oficina: valor(r.oficina), quem_paga: valor(r["quem paga"]), pago: /^(sim|s|x|pago)$/i.test(valor(r.pago)) };
  });
  const trocas = registros(n.body, "Próximas trocas").map((r, i) => {
    const prox = proxima(valor(r.proxima));
    const dias_restantes = diasRestantes(prox.data, hoje), km_restantes = saldoKm(prox.km, kmAtual);
    return { i, item: valor(r.item), intervalo: valor(r["a cada km/meses"]), ultima: valor(r["ultima vez"]), proxima: valor(r.proxima), dias_restantes, km_restantes, estado: pior([estado(dias_restantes, 30), estado(km_restantes, 1000)]) };
  });
  const vencimentos = ([
    ["ipva", "IPVA", campos.ipva_venc], ["seguro", "Seguro", campos.seguro_venc],
    ["licenciamento", "Licenciamento", campos.licenciamento_venc], ["revisao", "Revisão", campos.revisao_prox_data],
  ] as const).map(([tipo, nome, data]) => {
    const dias_restantes = diasRestantes(data, hoje);
    const km_restantes = tipo === "revisao" ? saldoKm(inteiro(campos.revisao_prox_km), kmAtual) : SEM_DADO;
    return { tipo, nome, data, dias_restantes, km_restantes, estado: pior([estado(dias_restantes, 30), estado(km_restantes, 1000)]) };
  });
  const componentes = Object.fromEntries(Object.entries({
    motor: /\bmotor\b/, pneus: /\bpneus?\b/, freios: /\bfreios?\b/, bateria: /\bbaterias?\b/,
    oleo: /\boleos?\b/, suspensao: /\bsuspens(?:ao|oes)\b/, escapamento: /\bescapamentos?\b/,
  }).map(([componente, re]) => [componente, pior(trocas.filter((t) => re.test(normalizar(t.item))).map((t) => t.estado))])) as Record<string, EstadoCarro>;
  // Custo total conta só manutenções a partir de `custo_desde` (AAAA-MM-DD na nota); sem o campo, conta tudo.
  const custoDesde = valor(n.data.custo_desde), desde = diaCivil(custoDesde);
  const contadas = manutencoes.filter((m) => desde == null || (diaCivil(m.data) ?? -Infinity) >= desde);
  const por_item = [...new Set(contadas.map((m) => m.item))].map((nome) => ({ nome, ...somar(contadas.filter((m) => m.item === nome).map((m) => custoCentavos(m.custo))) }));
  const pendencias = secao(n.body, "Pendências");
  return {
    campos, vencimentos, manutencoes, trocas, componentes,
    pendencias: { ...tabela(pendencias), itens: dadosIdx(pendencias, true).map((k, i) => { const m = CHECK.exec(pendencias[k]); return { i, texto: valor(m ? m[2] : celulas(pendencias[k]).filter(Boolean).join(" · ")), feita: m?.[1]?.toLowerCase() === "x", lista: !!m }; }), lista: pendencias.flatMap((l) => { const m = /^\s*[-*+]\s+(.*)$/.exec(l); return m ? [valor(m[1])] : []; }) },
    custos: { ...somar(contadas.map((m) => custoCentavos(m.custo))), desde: custoDesde, por_item },
  };
}

export function lerCarro(hoje = today()) {
  const text = read(ARQUIVO);
  return text == null ? null : resumirCarro(parse(text), hoje);
}

// Sem await entre procurar e criar: a identidade fica persistida antes de acionar o Google.
export function criarTarefasCarro(resumo: ReturnType<typeof resumirCarro>) {
  const ids = new Set(notes("tarefas").map((n) => n.data.carro_id));
  let criadas = 0;
  for (const v of resumo.vencimentos) {
    if (v.dias_restantes === SEM_DADO || v.dias_restantes > 30) continue;
    const carro_id = `carro:${v.tipo}:${v.data}`;
    if (ids.has(carro_id)) continue;
    create("tarefas", `Veículo — ${v.nome} — ${v.data}`, "modelos/Tarefa.md", {
      carro_id, prazo: v.data, hora: "09:00", area: "pessoal", status: "aberta",
    });
    ids.add(carro_id);
    criadas++;
  }
  return criadas;
}

export class ErroCarro extends Error {}

export function atualizarCarro(pedido: Record<string, unknown>) {
  const carro = lerCarro();
  if (!carro) throw new ErroCarro("Nota do veículo não encontrada.");
  const kmValido = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 2000000;
  if (pedido.acao === "km") {
    const atual = inteiro(carro.campos.km_atual);
    if (!kmValido(pedido.km) || (atual != null && pedido.km < atual)) throw new ErroCarro("Km deve ser inteiro, não diminuir e ficar entre 0 e 2.000.000.");
    setFields(ARQUIVO, { km_atual: String(pedido.km), km_atualizado_em: today() });
  } else if (pedido.acao === "manutencao") {
    if (typeof pedido.data !== "string" || diaCivil(pedido.data) == null) throw new ErroCarro("Data inválida. Use AAAA-MM-DD.");
    if (!kmValido(pedido.km)) throw new ErroCarro("Km deve ser inteiro entre 0 e 2.000.000.");
    const texto = (chave: string, obrigatorio = false) => {
      const v = pedido[chave];
      if (v != null && (typeof v !== "string" || /[|\r\n]/.test(v) || v.length > 500)) throw new ErroCarro("Texto deve ter até 500 caracteres, sem | nem quebra de linha.");
      if (obrigatorio && (typeof v !== "string" || !v.trim())) throw new ErroCarro("Informe o item da manutenção.");
      return valor(typeof v === "string" ? v : undefined);
    };
    const antigo = Number.isInteger(pedido.indice) ? registros(read(ARQUIVO)!, "Manutenções")[pedido.indice as number] : undefined;
    const item = texto("item", true), oficina = texto("oficina"), quem = pedido.quem_paga === undefined && antigo ? valor(antigo["quem paga"]) : texto("quem_paga");
    if (typeof pedido.custo === "string" && /[|\r\n]/.test(pedido.custo)) throw new ErroCarro("Custo não pode conter | nem quebra de linha.");
    const custo = custoCentavos(pedido.custo);
    const ausente = pedido.custo == null || (typeof pedido.custo === "string" && ["", SEM_DADO].includes(pedido.custo.trim()));
    if (custo == null && !ausente) throw new ErroCarro("Custo inválido. Use um valor não negativo com até duas casas decimais.");
    // O helper recebe o título sem ##. Se faltar tabela, cria o cabeçalho junto da linha.
    const t = tabela(secao(read(ARQUIVO)!, "Manutenções"));
    if (pedido.pago != null && typeof pedido.pago !== "boolean") throw new ErroCarro("Pago deve ser verdadeiro ou falso.");
    const pago = typeof pedido.pago === "boolean" ? pedido.pago : /^(sim|s|x|pago)$/i.test(valor(antigo?.pago));
    const dados: Record<string, string> = { data: pedido.data, km: String(pedido.km), item, custo: custo == null ? SEM_DADO : (custo / 100).toFixed(2), oficina, "quem paga": quem, pago: pago ? "sim" : "não" };
    const colunas = t.colunas.length ? t.colunas.map(normalizar) : Object.keys(dados);
    const base = ["data", "km", "item", "custo", "oficina", "quem paga"];
    if (new Set(colunas).size !== colunas.length || colunas.some((c) => !Object.hasOwn(dados, c)) || base.some((c) => !colunas.includes(c))) throw new ErroCarro("Confira os cabeçalhos da tabela Manutenções antes de registrar.");
    const linha = `| ${colunas.map((c) => dados[c]).join(" | ")} |`;
    grava("Manutenções", linha, t.colunas.length ? null : "| data | km | item | custo | oficina | quem paga | pago |\n| --- | --- | --- | --- | --- | --- | --- |", pedido.indice);
    if (pago && t.colunas.length && !colunas.includes("pago")) { // tabela antiga: cria a coluna e marca esta linha
      const n = registros(read(ARQUIVO)!, "Manutenções").length;
      atualizarCarro({ acao: "manutencao_paga", indice: Number.isInteger(pedido.indice) ? pedido.indice : n - 1, pago: true });
    }
  } else if (pedido.acao === "manutencao_paga") {
    const sec = secao(read(ARQUIVO)!, "Manutenções"), idx = dadosIdx(sec, false)[pedido.indice as number];
    if (!Number.isInteger(pedido.indice) || idx == null || typeof pedido.pago !== "boolean") throw new ErroCarro("Registro não encontrado. Atualize os dados do carro.");
    const cab = sec.findIndex((l, k) => k > 0 && separador(l)) - 1;
    const cols = celulas(sec[cab]).map(normalizar);
    const novo = pedido.pago ? "sim" : "não";
    if (!cols.includes("pago")) { // tabela antiga: acrescenta a coluna (linhas sem valor contam como "a pagar")
      const fim = dadosIdx(sec, false);
      sec[cab] = `${sec[cab].trimEnd()} pago |`;
      sec[cab + 1] = `${sec[cab + 1].trimEnd()} --- |`;
      for (const k of fim) sec[k] = `${sec[k].trimEnd()} ${k === idx ? novo : "não"} |`;
    } else {
      const j = cols.indexOf("pago"), cs = celulas(sec[idx]);
      while (cs.length < cols.length) cs.push("");
      cs[j] = novo;
      sec[idx] = `| ${cs.join(" | ")} |`;
    }
    setSection(ARQUIVO, "Manutenções", aparar(sec));
  } else if (pedido.acao === "dados") {
    // Só estes campos editáveis; vazio apaga (volta para "sem dado"). Datas AAAA-MM-DD, km inteiro.
    const editaveis = ["placa", "ipva_venc", "seguro_venc", "seguro_seguradora", "licenciamento_venc", "revisao_prox_km", "revisao_prox_data"] as const;
    const campos: Record<string, string | null> = {};
    for (const k of editaveis) {
      if (!Object.hasOwn(pedido, k)) continue;
      const v = pedido[k];
      if (typeof v !== "string" || /[\r\n]/.test(v) || v.length > 100) throw new ErroCarro(`Campo ${k} inválido.`);
      const t = v.trim();
      if (t && (k.endsWith("_venc") || k === "revisao_prox_data") && diaCivil(t) == null) throw new ErroCarro(`${k}: use AAAA-MM-DD.`);
      if (k === "revisao_prox_km" && t && !/^\d{1,7}$/.test(t)) throw new ErroCarro("Revisão (km) deve ser um número inteiro.");
      campos[k] = t || null;
    }
    if (!Object.keys(campos).length) throw new ErroCarro("Nada para salvar.");
    setFields(ARQUIVO, campos);
  } else if (pedido.acao === "troca") {
    const t = (k: string, obrig = false) => {
      const v = pedido[k];
      if (v != null && (typeof v !== "string" || /[|\r\n]/.test(v) || v.length > 200)) throw new ErroCarro("Texto deve ter até 200 caracteres, sem | nem quebra de linha.");
      if (obrig && (typeof v !== "string" || !v.trim())) throw new ErroCarro("Informe o item da troca.");
      return valor(typeof v === "string" ? v : undefined);
    };
    const linha = `| ${t("item", true)} | ${t("intervalo")} | ${t("ultima")} | ${t("proxima")} |`;
    const tb = tabela(secao(read(ARQUIVO)!, "Próximas trocas"));
    grava("Próximas trocas", linha, tb.colunas.length ? null : "| item | a cada km/meses | última vez | próxima |\n| --- | --- | --- | --- |", pedido.indice);
  } else if (pedido.acao === "pendencia") {
    const v = pedido.item;
    if (typeof v !== "string" || !v.trim() || /[\r\n]/.test(v) || v.length > 300) throw new ErroCarro("Descreva a pendência em uma linha (até 300 caracteres).");
    // Editar mantém a caixa [ ]/[x] que o item já tinha.
    const antes = Number.isInteger(pedido.indice) ? secao(read(ARQUIVO)!, "Pendências")[dadosIdx(secao(read(ARQUIVO)!, "Pendências"), true)[pedido.indice as number]] : undefined;
    const marca = antes ? /^\s*[-*+]\s+(\[[ xX]\]\s+)?/.exec(antes)?.[1] ?? "" : "";
    grava("Pendências", `- ${marca}${v.trim()}`, null, pedido.indice);
  } else if (pedido.acao === "pendencia_feita") {
    const sec = secao(read(ARQUIVO)!, "Pendências"), idx = dadosIdx(sec, true)[pedido.indice as number];
    if (!Number.isInteger(pedido.indice) || idx == null || typeof pedido.feita !== "boolean") throw new ErroCarro("Pendência não encontrada. Atualize os dados do carro.");
    const m = CHECK.exec(sec[idx]);
    if (!m || !/^\s*[-*+]\s/.test(sec[idx])) throw new ErroCarro("Só dá para checar pendência em lista (- item).");
    sec[idx] = `- [${pedido.feita ? "x" : " "}] ${m[2]}`;
    setSection(ARQUIVO, "Pendências", aparar(sec));
  } else if (pedido.acao === "remover") {
    const titulo = SECOES.find((x) => x === pedido.secao);
    if (!titulo) throw new ErroCarro("Seção inválida.");
    const sec = secao(read(ARQUIVO)!, titulo), idx = dadosIdx(sec, titulo === "Pendências")[pedido.indice as number];
    if (!Number.isInteger(pedido.indice) || idx == null) throw new ErroCarro("Registro não encontrado. Atualize os dados do carro.");
    sec.splice(idx, 1);
    setSection(ARQUIVO, titulo, aparar(sec));
  } else throw new ErroCarro("Ação inválida.");
}
