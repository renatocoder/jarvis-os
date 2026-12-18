import { closeSync, constants, fstatSync, mkdirSync, openSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

export const TTL = 24 * 60 * 60 * 1000;
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export type Execucao = { id: string; tipo: string; status: "running" | "succeeded" | "failed"; msg: string; em: number };

// A reserva é síncrona e durável ANTES do efeito. A trava também protege processos do Next distintos.
// Queda com status running exige investigação: nunca repetimos um efeito de resultado desconhecido.
export function criarExecucoes(arquivo: string, agora = Date.now) {
  function alterar<T>(fn: (lista: Execucao[]) => T): T {
    mkdirSync(dirname(arquivo), { recursive: true, mode: 0o700 });
    const trava = `${arquivo}.lock`;
    const fim = Date.now() + 2000;
    const espera = new Int32Array(new SharedArrayBuffer(4));
    // No Linux, o descritor mantém o diretório observado mesmo se o caminho for reutilizado.
    const pidEm = (fd: number) => `/proc/self/fd/${fd}/pid`;
    function liberar(fd: number) {
      rmSync(pidEm(fd), { force: true });
      try { rmdirSync(trava); }
      catch (e) {
        // Nunca apagar recursivamente uma trava que outro processo possa ter criado.
        if (!["ENOENT", "ENOTEMPTY", "EEXIST"].includes((e as NodeJS.ErrnoException).code ?? "")) throw e;
      }
    }
    let dono: number;
    for (;;) {
      try {
        mkdirSync(trava);
        const fd = openSync(trava, constants.O_RDONLY | constants.O_DIRECTORY);
        try {
          // Se a trava vazia foi substituída, só um processo pode publicar o pid.
          writeFileSync(pidEm(fd), String(process.pid), { mode: 0o600, flag: "wx" });
          dono = fd;
          break;
        } catch (e) { closeSync(fd); throw e; }
      }
      catch (e) {
        const codigo = (e as NodeJS.ErrnoException).code;
        if (!["EEXIST", "ENOENT"].includes(codigo ?? "") || Date.now() >= fim) throw e;
        if (codigo === "ENOENT") continue;
        let obsoleta = false;
        let fd: number | undefined;
        try {
          fd = openSync(trava, constants.O_RDONLY | constants.O_DIRECTORY);
          obsoleta = Date.now() - fstatSync(fd).mtimeMs > 30_000;
          if (!obsoleta) {
            let pid = 0;
            try { pid = Number(readFileSync(pidEm(fd), "utf8")); }
            catch (erro) { if ((erro as NodeJS.ErrnoException).code !== "ENOENT") throw erro; }
            if (Number.isSafeInteger(pid) && pid > 0) {
              try { process.kill(pid, 0); }
              catch (erro) { obsoleta = (erro as NodeJS.ErrnoException).code === "ESRCH"; }
            }
          }
          if (obsoleta) liberar(fd);
        } catch (erro) {
          if ((erro as NodeJS.ErrnoException).code === "ENOENT") continue;
          throw erro;
        } finally { if (fd !== undefined) closeSync(fd); }
        if (obsoleta) continue;
        // Trava viva ou ainda sem pid: aguarda brevemente e mantém a falha fechada.
        Atomics.wait(espera, 0, 0, 20);
      }
    }
    try {
      let lista: Execucao[] = [];
      try { lista = JSON.parse(readFileSync(arquivo, "utf8")); }
      catch (e) { if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e; }
      if (!Array.isArray(lista) || lista.some((r) => !r || typeof r.id !== "string" || !Number.isFinite(r.em) || typeof r.tipo !== "string"
        || typeof r.msg !== "string" || !["running", "succeeded", "failed"].includes(r.status))) throw new Error("Registro de execuções inválido.");
      lista = lista.filter((r) => agora() - r.em < TTL);
      const resultado = fn(lista);
      const tmp = `${arquivo}.${process.pid}.tmp`;
      writeFileSync(tmp, JSON.stringify(lista), { mode: 0o600 });
      renameSync(tmp, arquivo);
      return resultado;
    } finally {
      try { liberar(dono); }
      finally { closeSync(dono); }
    }
  }
  function reservar(id: string, tipo: string): { nova: boolean; registro: Execucao } {
    return alterar((lista) => {
      const existente = lista.find((r) => r.id === id && r.tipo === tipo);
      if (existente) return { nova: false, registro: existente };
      const registro: Execucao = { id, tipo, status: "running", msg: "Em execução; não será repetido automaticamente.", em: agora() };
      lista.push(registro);
      return { nova: true, registro };
    });
  }
  function concluir(id: string, tipo: string, status: "succeeded" | "failed", msg: string) {
    return alterar((lista) => {
      const r = lista.find((r) => r.id === id && r.tipo === tipo);
      if (!r) throw new Error("Reserva de execução não encontrada.");
      Object.assign(r, { status, msg, em: agora() });
      return r;
    });
  }
  async function umaVez(id: string, tipo: string, executar: () => Promise<string>): Promise<Execucao> {
    const r = reservar(id, tipo);
    if (!r.nova) return r.registro;
    try { return concluir(id, tipo, "succeeded", await executar()); }
    catch { return concluir(id, tipo, "failed", "Falha na execução. O efeito pode ter ocorrido; não vou repetir automaticamente. Consulte o resultado antes de fazer um novo pedido."); }
  }
  return { reservar, concluir, umaVez };
}

export const execucoes = criarExecucoes(join(process.cwd(), "data", "execucoes.json"));
