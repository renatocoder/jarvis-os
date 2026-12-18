// O evento result contém o mesmo payload do antigo --output-format json.
// Não confundir mensagens intermediárias do stream com uma resposta final.
export function resultadoClaude(saida: string): string {
  for (const linha of saida.trim().split("\n").reverse()) {
    try {
      const evento = JSON.parse(linha);
      if (evento?.type === "result") return linha;
    } catch { /* saída incompleta ou diagnóstico fora do protocolo */ }
  }
  throw new Error("Claude terminou sem evento result");
}

// Conteúdo lido por ferramentas e mensagens intermediárias não são diagnósticos.
export function claudeEmLimite(saida: string, stderr: string): boolean {
  const limite = /\b429\b|rate.?limit|usage limit/i;
  if (limite.test(stderr)) return true;
  for (const linha of saida.split("\n")) {
    try {
      const evento = JSON.parse(linha);
      if (evento?.type === "result" && evento.is_error === true && limite.test(JSON.stringify([evento.result, evento.errors, evento.subtype]))) return true;
      if (evento?.type === "error" && limite.test(JSON.stringify(evento.error ?? ""))) return true;
    } catch { /* fora do protocolo: não atribuir erro de ferramenta ao fornecedor */ }
  }
  return false;
}
