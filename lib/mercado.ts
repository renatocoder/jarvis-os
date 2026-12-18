import { appendToSection, ensureNote, read, removeChecked } from "./vault.ts";
import { items } from "./trabalho.ts";

// Supermercado: lista de compras em mercado/Lista.md, "## Seção" + "- [ ] Item" (marcado = já no carrinho).
export const FILE = "mercado/Lista.md";
export const SECTIONS = [
  "Frutas e legumes", "Carnes e proteínas", "Laticínios", "Carboidratos", "Secos", "Congelados",
  "Bebidas", "Castanhas", "Temperos", "Condimentos", "Suplementos", "Limpeza e casa", "Outros",
];

const clean = (v: string, max: number) => v.replace(/\s+/g, " ").trim().slice(0, max);

// Seções na ordem da lista fixa (as que o Obsidian criar à mão vêm depois), só com os itens de checklist.
export function shopping() {
  const by = items(FILE, read(FILE) ?? "");
  const names = [...SECTIONS, ...Object.keys(by).filter((s) => !SECTIONS.includes(s))];
  return names.flatMap((name) => {
    const list = (by[name] ?? []).filter((i) => i.done !== null);
    return list.length ? [{ name, items: list }] : [];
  });
}

export const pending = () => shopping().flatMap((s) => s.items.filter((i) => !i.done).map((i) => i.text));

// Acrescenta item na seção; o mesmo item ainda não comprado na mesma seção não duplica. Devolve se gravou.
export function addItem(text: string, section: string) {
  const t = clean(text, 120).replace(/^[-*]\s*(\[[ xX]\]\s*)?/, "");
  const s = SECTIONS.includes(section) ? section : "Outros";
  if (!t) return false;
  if (shopping().find((x) => x.name === s)?.items.some((i) => !i.done && i.text.toLowerCase() === t.toLowerCase())) return false;
  ensureNote(FILE, "---\ntipo: mercado\n---\n# Lista de compras\n\nO Jarvis lê as seções \"## Nome\" com itens \"- [ ]\". Marcado = no carrinho.\n");
  appendToSection(FILE, s, `- [ ] ${t}`);
  return true;
}

// Tira da lista o que já foi marcado.
export const clearDone = () => (read(FILE) == null ? 0 : removeChecked(FILE));
