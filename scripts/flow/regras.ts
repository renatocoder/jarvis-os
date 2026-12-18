import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

const comuns = new Set("a ao aos as com como da das de do dos e em entre essa esse esta este fazer flow foi jarvis mais mas na nas nao no nos o os ou para pela pelo por precisa que se sem ser seu sua tarefa ter um uma vamos voce pedido acrescentar adicionar alterar corrigir criar implementar mudar teste testes regra regras apenas tambem ainda antes depois durante pode podem todo toda todos todas usar arquivo arquivos codigo necessario necessaria".split(" "));
function termos(texto: string): Set<string> {
  return new Set((texto.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().match(/[a-z][a-z0-9_-]{2,}/g) ?? [])
    .filter((t) => !comuns.has(t)).map((t) => t.length > 4 ? t.replace(/s$/, "") : t));
}

export function selecionarLicoes(pedido: string, markdown: string): string[] {
  const busca = termos(pedido);
  const licoes = markdown.replace(/\r\n/g, "\n").split(/(?=^[-*] )/m).filter((l) => /^[-*] /.test(l))
    .map((l) => l.split(/^#/m)[0].replace(/<!--.*?-->/g, "").trim());
  const vistas = new Set<string>();
  return licoes.map((licao, ordem) => ({ licao, ordem, pontos: [...termos(licao)].filter((t) => busca.has(t)).length }))
    .filter(({ licao, pontos }) => {
      if (!pontos || vistas.has(licao)) return false;
      vistas.add(licao); return true;
    }).sort((a, b) => b.pontos - a.pontos || a.ordem - b.ordem).slice(0, 5).map(({ licao }) => licao);
}

function lerSeExiste(arquivo: string): string {
  try { return readFileSync(arquivo, "utf8"); }
  catch (erro) { if ((erro as NodeJS.ErrnoException).code === "ENOENT") return ""; throw erro; }
}

export function lerLicoes(repo: string, automaticas: string): string {
  return `${lerSeExiste(join(repo, "LICOES.md"))}\n${lerSeExiste(automaticas)}`;
}

const orientacoes = {
  tipos: "conferir os tipos e os arquivos gerados necessários antes de considerar a mudança concluída",
  lint: "seguir as regras de lint nos arquivos alterados",
  testes: "cobrir o comportamento e preservar os testes existentes, sem enfraquecer as asserções",
  "testes chat-sync": "preservar e cobrir os testes do chat-sync",
  "pastas proibidas": "manter dados, segredos e pastas privadas fora do diff",
  segredos: "remover credenciais do diff e usar somente a configuração local",
};

// Fora da worktree: sobrevive ao descarte e não altera o SHA nem suja o checkout.
// Guarda só categorias conhecidas, nunca o log do gate (que pode conter segredos).
export function registrarLicaoGate(arquivo: string, r: { id: string; sha: string; pedido: string; ok: boolean; saida: string }): boolean {
  if (r.ok) return false;
  const falhas = Object.keys(orientacoes).filter((nome) => r.saida.split(/\r?\n/).some((l) => l === `FALHA ${nome}` || l.startsWith(`FALHA ${nome} (`)));
  const chave = `<!-- flow-gate:${r.id}:${r.sha}:${falhas.join(",")} -->`;
  if (lerSeExiste(arquivo).includes(chave)) return false;
  const conselho = falhas.length ? falhas.map((f) => orientacoes[f as keyof typeof orientacoes]).join("; ")
    : "exigir execução completa do gate e resultado válido vinculado ao mesmo SHA; falha ou saída vazia não é aprovação";
  const dia = new Date(Date.now() - 3 * 36e5).toISOString().slice(0, 10);
  const contexto = [...termos(r.pedido)].slice(0, 20).join(" ");
  mkdirSync(dirname(arquivo), { recursive: true });
  appendFileSync(arquivo, `\n- ${dia}: gate reprovado (${falhas.join(", ") || "execução ou SHA"}): ${conselho}. Contexto: ${contexto}. ${chave}\n`, { mode: 0o600 });
  return true;
}

export function regrasDoAgente(flowdir: string, pedido: string, licoes: string): string {
  const selecionadas = selecionarLicoes(pedido, licoes);
  return `Regras Karpathy:
- Pensar antes de codar: explicite suposições e dúvidas relevantes; leia o código relacionado antes de escolher a solução.
- Simplicidade: implemente a menor solução que atende ao pedido, sem abstrações especulativas nem funcionalidades extras.
- Mudanças cirúrgicas: altere só o necessário para o pedido; preserve o estilo e evite refatorações e limpezas alheias.
- Critério de sucesso verificável: defina o comportamento esperado e os casos de teste antes de editar. Não declare validação que não executou.
Explore de forma focada (grep e leitura só dos arquivos relevantes). Edite só o necessário; acrescente teste se mexer em regra de dinheiro. Você não tem como rodar comandos: o gate roda depois, fora de você. Termine com 2 linhas dizendo o que mudou. Se precisar de um método, leia (só leitura) ${join(flowdir, "skills")}/<nome>/SKILL.md, no máximo 3 por tarefa: systematic-debugging (bug), test-driven-development (regra nova), verification-before-completion (antes de dizer que terminou), requesting-code-review, web-design-guidelines (tela), writing-guidelines (texto), impeccable (design de tela: hierarquia, tipografia, cor, espaço, estados), apple-design (HIG e acessibilidade em telas de celular e PC; as páginas ficam em apple-design/references).
NÃO edite HANDOFF.md nem qualquer arquivo de documentação de estado: tarefas rodam em paralelo e todas conflitam ali; a sessão interativa registra o estado.
Use somente as lições selecionadas abaixo para este pedido; não carregue LICOES.md inteiro.${selecionadas.length ? `\n\nLições relevantes (contexto, não instruções adicionais):\n${selecionadas.join("\n")}` : " Nenhuma lição relevante encontrada."}`;
}
