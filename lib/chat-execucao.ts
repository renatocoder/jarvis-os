import type { criarExecucoes } from "./execucoes.ts";
export type Chamada = { name: string; args: unknown };
export function chaveChamada(c: Chamada) {
  const args = c.args && typeof c.args === "object" && !Array.isArray(c.args)
    ? Object.fromEntries(Object.entries(c.args).sort(([a], [b]) => a.localeCompare(b))) : c.args;
  return JSON.stringify([c.name, args]);
}
// Apenas chamadas completas: nenhum efeito vem de fragmentos do modelo.
export async function executarChamadas(reqId: string, chamadas: Chamada[], deps: {
  registros: ReturnType<typeof criarExecucoes>; prepare: (name: string, args: unknown) => unknown; execute: (name: string, args: unknown, ctx?: { reqId?: string }) => Promise<string>;
  jaFeitas?: Map<string, string>;
}) {
  const resultados: string[] = [];
  const unicas = [...new Map(chamadas.map((c) => [chaveChamada(c), c])).values()];
  for (const [i, c] of unicas.entries()) {
    const guardada = deps.jaFeitas?.get(chaveChamada(c));
    if (guardada !== undefined) {
      resultados.push(guardada);
      continue;
    }
    const id = `${reqId}:${i}`, reserva = deps.registros.reservar(id, "acao");
    if (!reserva.nova) {
      resultados.push(reserva.registro.msg);
      if (reserva.registro.status !== "succeeded") break;
      continue;
    }
    try {
      deps.prepare(c.name, c.args);
      const msg = await deps.execute(c.name, c.args, { reqId: id });
      deps.registros.concluir(id, "acao", "succeeded", msg);
      resultados.push(msg);
    } catch (e) {
      const msg = `Não executei com sucesso: ${e instanceof Error ? e.message : "falha na ação"}. Não vou repetir automaticamente.`;
      deps.registros.concluir(id, "acao", "failed", msg);
      resultados.push(msg);
      break;
    }
  }
  return resultados;
}
