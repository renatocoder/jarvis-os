export type IconeNav = "home" | "check" | "book" | "briefcase" | "heart" | "wallet" | "study" | "mail" | "growth" | "list" | "bot" | "graph" | "bell" | "chat";

type RotaNav = { href: string; rotulo: string; icone: IconeNav; acao?: never };
export type ItemNav = RotaNav | { acao: "chat"; rotulo: string; icone: IconeNav; href?: never };

export const PRINCIPAL = [
  { href: "/", rotulo: "Hoje", icone: "home" },
  { href: "/tarefas", rotulo: "Tarefas", icone: "check" },
  { href: "/faculdade", rotulo: "Faculdade", icone: "book" },
  { href: "/trabalho", rotulo: "Trabalho", icone: "briefcase" },
  { href: "/saude", rotulo: "Saúde", icone: "heart" },
  { href: "/financeiro", rotulo: "Dinheiro", icone: "wallet" },
  { href: "/estudos", rotulo: "Estudos", icone: "study" },
  { href: "/email", rotulo: "Email", icone: "mail" },
] as const satisfies readonly RotaNav[];

export const MAIS = [
  { href: "/ultron", rotulo: "Ultron", icone: "growth" },
  { href: "/projetos", rotulo: "Projetos", icone: "list" },
  { href: "/ia", rotulo: "IA", icone: "bot" },
  { href: "/grafo", rotulo: "Grafo", icone: "graph" },
  { href: "/avisos", rotulo: "Avisos", icone: "bell" },
  { acao: "chat", rotulo: "Jarvis", icone: "chat" },
] as const satisfies readonly ItemNav[];

export const CELULAR = [PRINCIPAL[0], PRINCIPAL[1], PRINCIPAL[2], PRINCIPAL[5], PRINCIPAL[4]] as const;
export const MAIS_CELULAR = [
  ...PRINCIPAL.filter((item) => !CELULAR.some((aba) => aba.href === item.href)),
  ...MAIS,
] as const;

export const FINANCE = [
  ["/financeiro", "Visão geral"],
  ["/financeiro/extrato", "Extrato"],
  ["/financeiro/cartoes", "Cartões"],
  ["/financeiro/investimentos", "Investimentos"],
] as const;

export function ativo(path: string, href: string): boolean {
  return href === "/" ? path === "/" : path === href || path.startsWith(href + "/");
}

export function maisAtivo(path: string): boolean {
  return MAIS.some((item) => "href" in item && ativo(path, item.href));
}

export function seloAvisos(n: number): string {
  return n <= 0 ? "" : n > 9 ? "9+" : String(n);
}
