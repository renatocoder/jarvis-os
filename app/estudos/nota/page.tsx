import path from "node:path";
import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { bookInfo, books, clean, NOTE_PATH } from "@/lib/estudos";
import { obsidianUrl } from "@/lib/grafo";
import { parse, read } from "@/lib/vault";
import { findBook, noteLine, saveBook } from "../actions";
import { Card, Linha, Title } from "@/components/ui";

const small = "btn-secondary hit";

// Uma nota de estudo: por assunto (estudos/notas) ou por livro (estudos/livros, com capa, autor e páginas).
export default async function Nota({ searchParams }: PageProps<"/estudos/nota">) {
  await connection();
  const sp = await searchParams;
  const file = String(sp.f ?? "");
  if (!NOTE_PATH.test(file)) notFound();
  const isBook = file.startsWith("estudos/livros/");
  const name = path.basename(file, ".md");
  const text = read(file);
  if (text == null && !isBook) notFound();
  const body = parse(text ?? "").body;
  const info = isBook ? bookInfo(name) : null;
  const reading = isBook ? Object.entries(books()).flatMap(([sec, list]) => list.map((b) => ({ sec, b }))).find((x) => clean(x.b.title) === name) : undefined;
  const heads = isBook ? ["Citações", "Aplicar"] : ["Notas"];
  const lines = (h: string) => body.split(/^## /m).find((s) => s.startsWith(`${h}\n`))?.split("\n").slice(1).filter((l) => l.trim()) ?? [];
  const total = reading?.b.total ?? info?.paginas ?? null;

  return (
    <div className="container-leitura min-w-0 [overflow-wrap:anywhere]">
      <div className="mb-8">
        <Link href="/estudos" className="btn-ghost mb-4">← Estudos</Link>
        <div className="flex flex-wrap items-start gap-4">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {info?.capa && <img src={info.capa} alt="" className="h-28 w-auto max-w-full shrink-0 rounded-xl object-cover" />}
          <div className="min-w-0 flex-1 basis-48">
            <Title className="!mb-0" sub={isBook ? info?.autor || "Notas da leitura" : "Suas anotações por assunto"}>{name}</Title>
            {reading && <p className="mt-3 text-sm text-muted"><span className="selo">{reading.sec}</span>{reading.b.page != null ? ` · pág. ${reading.b.page}${total ? `/${total}` : ""}` : total ? ` · ${total} páginas` : ""}</p>}
            <a href={obsidianUrl(file)} className="btn-secondary mt-4">Abrir no Obsidian</a>
          </div>
        </div>
      </div>

      {isBook && (
        <details open={sp.achou === "0" || undefined} className="card mb-8 space-y-4">
          <summary className="hit min-h-11 flex cursor-pointer items-center section">Dados do livro</summary>
          <form action={saveBook} className="flex flex-wrap items-end gap-3">
            <input type="hidden" name="file" value={file} />
            <label className="min-w-0 flex-1 basis-40 space-y-2 text-sm text-muted">
              <span className="block">Autor</span>
              <input name="autor" defaultValue={info?.autor ?? ""} placeholder="Nome do autor" className="w-full min-w-0" maxLength={80} autoComplete="off" />
            </label>
            <label className="min-w-0 space-y-2 text-sm text-muted">
              <span className="block">Total de páginas</span>
              <input name="paginas" type="number" min={1} max={5000} defaultValue={info?.paginas ?? ""} placeholder="Páginas" className="w-28 max-w-full" />
            </label>
            <button className={small}>Salvar</button>
          </form>
          <form action={findBook} className="flex flex-wrap items-center gap-3">
            <input type="hidden" name="file" value={file} />
            <button className={small}>Buscar na Open Library</button>
            <span className="text-sm text-muted">{sp.achou === "0" ? "Não achei: preencha à mão." : "Só o título sai do PC."}</span>
          </form>
        </details>
      )}

      {heads.map((h, i) => (
        <section key={h} className="mb-8">
          <h2 className="section mb-3">{h}</h2>
          {lines(h).length > 0 ? (
            <ul className="card lista-agrupada mb-4 text-base leading-relaxed">
              {lines(h).map((l, i) => <Linha as="li" key={i} className="py-3 whitespace-pre-wrap">{l.replace(/^- /, "")}</Linha>)}
            </ul>
          ) : (
            <Card className="mb-4 space-y-2">
              <p className="font-medium text-fg">{h === "Citações" ? "Nenhuma citação ainda." : h === "Aplicar" ? "Nenhuma ideia para aplicar ainda." : "Nenhuma anotação ainda."}</p>
              <p className="text-sm text-muted">{h === "Citações" ? "Adicione um trecho que marcou no campo abaixo." : h === "Aplicar" ? "Registre abaixo uma ideia que quer colocar em prática." : "Use o campo abaixo para guardar sua primeira anotação."}</p>
            </Card>
          )}
          <form action={noteLine} className="flex flex-wrap items-end gap-3">
            <input type="hidden" name="file" value={file} /><input type="hidden" name="heading" value={h} />
            <label className="min-w-0 flex-1 basis-48 space-y-2 text-sm text-muted">
              <span className="block">{h === "Citações" ? "Trecho que marcou" : h === "Aplicar" ? "O que vou colocar em prática" : "Nova anotação"}</span>
              <input name="text" placeholder="Escreva aqui" aria-label={h} className="w-full min-w-0" autoComplete="off" required maxLength={500} />
            </label>
            <button className={i === 0 ? "btn-primary" : "btn-secondary"}>Adicionar</button>
          </form>
        </section>
      ))}
    </div>
  );
}
