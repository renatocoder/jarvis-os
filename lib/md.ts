// Markdown mínimo das respostas do chat: devolve dados (nunca HTML) para a tela montar em React.
export type Inline = { kind: "text" | "bold" | "code"; text: string };
export type Block =
  | { kind: "p"; inline: Inline[] }
  | { kind: "ul" | "ol"; items: Inline[][] };

export function inline(s: string): Inline[] {
  const out: Inline[] = [];
  const re = /\*\*([^*]+)\*\*|`([^`]+)`/g;
  let last = 0;
  for (let m = re.exec(s); m; m = re.exec(s)) {
    if (m.index > last) out.push({ kind: "text", text: s.slice(last, m.index) });
    out.push(m[1] !== undefined ? { kind: "bold", text: m[1] } : { kind: "code", text: m[2] });
    last = m.index + m[0].length;
  }
  if (last < s.length) out.push({ kind: "text", text: s.slice(last) });
  return out;
}

// Item de lista só existe com texto depois do marcador; "- " sozinho (texto ainda chegando) é ignorado.
const ITEM = /^\s*(?:([-*])|(\d+)[.)])\s+(\S.*)$/;
const EMPTY_ITEM = /^\s*(?:[-*]|\d+[.)])\s*$/;

export function blocks(text: string): Block[] {
  const out: Block[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) out.push({ kind: "p", inline: inline(para.join("\n")) });
    para = [];
  };
  for (const line of text.split("\n")) {
    const m = ITEM.exec(line);
    if (m) {
      flush();
      const kind = m[1] ? "ul" : "ol";
      const last = out[out.length - 1];
      const item = inline(m[3].trim());
      if (last && last.kind === kind) last.items.push(item);
      else out.push({ kind, items: [item] });
    } else if (EMPTY_ITEM.test(line) || !line.trim()) {
      flush();
    } else {
      para.push(line.trim());
    }
  }
  flush();
  return out;
}
