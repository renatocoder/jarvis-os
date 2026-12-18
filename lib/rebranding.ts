// Catraca do rebranding: conta violações do DESIGN.md por arquivo de app/ e components/.
// A linha de base (lib/rebranding-baseline.json) só pode diminuir; ver scripts/rebranding-baseline.ts.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

export const METRICAS = ["hex", "bgInkBotao", "fontMono", "textoPequeno", "roundedBorder", "btnPrimary"] as const;
export type Metrica = (typeof METRICAS)[number];
export type Contagem = Record<Metrica, number>;
export type Base = Record<string, Contagem>;
export type Violacao = { arquivo: string; metrica: Metrica; atual: number; base: number };

const HEX = /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})\b/g;
const FONT_MONO = /(?<![\w-])font-mono(?![\w-])/g;
const BG_INK = /(?<![\w-])bg-ink(?![\w/-])/g;
const TEXTO_PX = /text-\[(\d+(?:\.\d+)?)(px|rem)\]/g;
const BTN_PRIMARY = /(?<![\w-])btn-primary(?![\w-])/g;
const ASPAS_DUPLAS = /"[^"\n]*"/g;
const ASPAS_SIMPLES = /'[^'\n]*'/g;
const CRASES = /`[^`]*`/g;

const total = (texto: string, re: RegExp) => texto.match(re)?.length ?? 0;

// Trechos `<button ...>` (tag de abertura inteira), respeitando {} e strings dentro dela.
function tagsButton(texto: string): string[] {
  const tags: string[] = [];
  const re = /<button(?=[\s>/])/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(texto))) {
    let i = m.index + m[0].length;
    let fundo = 0;
    let aspa = "";
    for (; i < texto.length; i++) {
      const c = texto[i];
      if (aspa) { if (c === aspa) aspa = ""; continue; }
      if (c === '"' || c === "'" || c === "`") aspa = c;
      else if (c === "{") fundo++;
      else if (c === "}") fundo--;
      else if (c === ">" && fundo <= 0) break;
    }
    tags.push(texto.slice(m.index, i));
  }
  return tags;
}

function strings(texto: string): string[] {
  const achadas = [...(texto.match(ASPAS_DUPLAS) ?? []), ...(texto.match(ASPAS_SIMPLES) ?? [])].map((s) => s.slice(1, -1));
  for (const t of texto.match(CRASES) ?? []) achadas.push(t.slice(1, -1).replace(/\$\{[^}]*\}/g, " "));
  return achadas;
}

const ehRounded = (t: string) => /^(?:\S+:)?rounded(?:-\S+)?$/.test(t);
const ehBorder = (t: string) => /^(?:\S+:)?border$/.test(t);

export function contarTexto(caminho: string, conteudo: string): Contagem {
  const css = caminho.endsWith(".css");
  let textoPequeno = 0;
  for (const m of conteudo.matchAll(TEXTO_PX)) {
    const px = Number(m[1]) * (m[2] === "rem" ? 16 : 1);
    if (px < 11) textoPequeno++;
  }
  let roundedBorder = 0;
  let bgInkBotao = 0;
  if (!css) {
    for (const s of strings(conteudo)) {
      const tokens = s.split(/\s+/).filter(Boolean);
      if (tokens.some(ehRounded) && tokens.some(ehBorder)) roundedBorder++;
    }
    for (const tag of tagsButton(conteudo)) bgInkBotao += total(tag, BG_INK);
  }
  return {
    hex: total(conteudo, HEX),
    bgInkBotao,
    fontMono: total(conteudo, FONT_MONO),
    textoPequeno,
    roundedBorder,
    btnPrimary: css ? 0 : Math.max(0, total(conteudo, BTN_PRIMARY) - 1),
  };
}

export function contarArvore(raiz: string): Base {
  const arquivos: string[] = [];
  for (const dir of ["app", "components"]) {
    const abs = path.join(raiz, dir);
    if (!existsSync(abs)) continue;
    for (const rel of readdirSync(abs, { recursive: true }) as string[]) {
      const caminho = `${dir}/${rel.split(path.sep).join("/")}`;
      if (!/\.(?:ts|tsx|css)$/.test(caminho) || caminho === "app/globals.css") continue;
      if (!statSync(path.join(raiz, caminho)).isFile()) continue;
      arquivos.push(caminho);
    }
  }
  const saida: Base = {};
  for (const caminho of arquivos.sort()) {
    const c = contarTexto(caminho, readFileSync(path.join(raiz, caminho), "utf8"));
    if (METRICAS.some((m) => c[m] > 0)) saida[caminho] = c;
  }
  return saida;
}

export function comparar(base: Base, atual: Base): Violacao[] {
  const out: Violacao[] = [];
  for (const arquivo of Object.keys(atual)) {
    for (const metrica of METRICAS) {
      const b = base[arquivo]?.[metrica] ?? 0;
      if (atual[arquivo][metrica] > b) out.push({ arquivo, metrica, atual: atual[arquivo][metrica], base: b });
    }
  }
  return out;
}

export const formatarViolacoes = (v: Violacao[]) => v.map((x) => `${x.arquivo}: ${x.metrica} ${x.atual} > ${x.base}`).join("\n");

// Só leitura: nunca cria a base. Quem cria é `npm run baseline`.
export function verificarCatraca(raiz: string, caminhoJson: string): Violacao[] {
  if (!existsSync(caminhoJson)) throw new Error("lib/rebranding-baseline.json não existe: rode npm run baseline");
  const base = JSON.parse(readFileSync(caminhoJson, "utf8")) as Base;
  return comparar(base, contarArvore(raiz));
}
