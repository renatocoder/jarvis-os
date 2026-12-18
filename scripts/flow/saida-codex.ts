// Mensagens do agente e saídas de ferramentas podem citar limites sem serem erros do fornecedor.
export function codexEmLimite(stdout: string, stderr: string): boolean {
  const limite = /429|rate.?limit|usage limit/i;
  if (limite.test(stderr)) return true;
  for (const linha of stdout.split("\n")) {
    try {
      const evento = JSON.parse(linha);
      if ((evento?.type === "error" || evento?.type === "turn.failed" || typeof evento?.error?.message === "string")
        && limite.test(JSON.stringify([evento.message, evento.error]))) return true;
    } catch { /* saída incompleta ou diagnóstico fora do protocolo */ }
  }
  return false;
}
