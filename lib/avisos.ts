// Central de avisos: cada aviso vira uma linha em `avisos` (lida pela página /avisos e pelo sino do Nav).
import { execFile } from "node:child_process";
import type { DatabaseSync } from "node:sqlite";
import { db } from "./db.ts";
import { enviarPush } from "./push.ts";

export const JANELA_H = 6;

export type Aviso = {
  id: number;
  em: string;
  tipo: string;
  titulo: string;
  texto: string | null;
  url: string | null;
  chave: string | null;
  lido: number;
  enviado: number;
};

export type NovoAviso = { tipo: string; titulo: string; texto?: string; url?: string; chave?: string };
type Opcoes = { janelaH?: number; agora?: Date; notificar?: boolean; push?: typeof enviarPush; desktop?: () => void };

// Devolve true se inseriu. Com `chave`, não repete o mesmo aviso dentro da janela (em horas).
export function avisar(a: NovoAviso, { janelaH = JANELA_H, agora = new Date(), notificar = true, push = enviarPush, desktop }: Opcoes = {}, banco: DatabaseSync = db): boolean {
  if (a.chave) {
    const corte = new Date(agora.getTime() - janelaH * 3600_000).toISOString();
    if (banco.prepare("SELECT 1 FROM avisos WHERE chave = ? AND em >= ? LIMIT 1").get(a.chave, corte)) return false;
  }
  const inserido = banco
    .prepare("INSERT INTO avisos (em, tipo, titulo, texto, url, chave) VALUES (?, ?, ?, ?, ?, ?)")
    .run(agora.toISOString(), a.tipo, a.titulo, a.texto ?? null, a.url ?? null, a.chave ?? null);
  // PC: sem notify-send (ou sem sessão gráfica) só ignora.
  if (notificar) {
    desktop ? desktop() : execFile("notify-send", ["-a", "Jarvis", a.titulo, a.texto ?? ""], () => {});
    const aviso = { ...a, id: Number(inserido.lastInsertRowid), em: agora.toISOString(), lido: 0, enviado: 0 };
    Promise.resolve().then(() => push(aviso, banco)).then((ok) => {
      if (ok) banco.prepare("UPDATE avisos SET enviado = 1 WHERE id = ?").run(inserido.lastInsertRowid);
    }).catch(() => {});
  }
  return true;
}

export function listar(limite = 50, banco: DatabaseSync = db): Aviso[] {
  return banco.prepare("SELECT * FROM avisos ORDER BY em DESC, id DESC LIMIT ?").all(limite) as Aviso[];
}

export function naoLidos(banco: DatabaseSync = db): number {
  return Number((banco.prepare("SELECT COUNT(*) AS n FROM avisos WHERE lido = 0").get() as { n: number }).n);
}

export function marcarLido(id: number, banco: DatabaseSync = db): number {
  return Number(banco.prepare("UPDATE avisos SET lido = 1 WHERE id = ? AND lido = 0").run(id).changes);
}

export function marcarTodos(banco: DatabaseSync = db): number {
  return Number(banco.prepare("UPDATE avisos SET lido = 1 WHERE lido = 0").run().changes);
}
