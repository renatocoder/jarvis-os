import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const html = readFileSync(new URL("../desktop/telas/site.html", import.meta.url), "utf8");
const script = /<script>([\s\S]*?)<\/script>/.exec(html)![1];
const areas = ["saude", "estudos", "financeiro", "tarefas", "faculdade", "trabalho", "email", "mercado"];

function carregar(hash = "") {
  const abas = [...html.matchAll(/<a href="(#[^"]+)" data-url="([^"]+)"[^>]*>([^<]+)<\/a>/g)].map((m) => ({
    hash: m[1], dataset: { url: m[2] }, textContent: m[3],
    atributos: {} as Record<string, string>,
    setAttribute(nome: string, valor: string) { this.atributos[nome] = valor; },
    removeAttribute(nome: string) { delete this.atributos[nome]; },
  }));
  const pagina = {
    src: /<iframe\b[^>]*\bsrc="([^"]+)"/.exec(html)![1], title: "",
    getAttribute(nome: string) { return nome === "src" ? this.src : null; },
  };
  const abrir = { href: "" }, location = { hash };
  const eventos: Record<string, () => void> = {};
  runInNewContext(script, {
    location,
    history: { replaceState: (...args: [unknown, string, string]) => { location.hash = args[2]; } },
    document: {
      querySelectorAll: () => abas,
      getElementById: (id: string) => id === "pagina" ? pagina : abrir,
    },
    window: { addEventListener: (nome: string, fn: () => void) => { eventos[nome] = fn; } },
  });
  return { abas, pagina, abrir, location, mudar: (hash: string) => { location.hash = hash; eventos.hashchange(); } };
}

test("site restaura a área do hash e sincroniza iframe pelo proxy, link do navegador e aba ativa nas oito áreas", () => {
  const tela = carregar("#estudos");
  assert.deepEqual(tela.abas.map((aba) => aba.hash), areas.map((area) => `#${area}`));
  assert.equal(tela.pagina.src, "/estudos");
  assert.equal(tela.abrir.href, "http://127.0.0.1:3000/estudos");
  for (const area of areas) {
    tela.mudar(`#${area}`);
    assert.equal(tela.location.hash, `#${area}`);
    assert.equal(tela.pagina.src, `/${area}`);
    assert.equal(tela.abrir.href, `http://127.0.0.1:3000/${area}`);
    const ativas = tela.abas.filter((aba) => aba.atributos["aria-current"] === "page");
    assert.equal(ativas.length, 1);
    assert.equal(ativas[0].hash, `#${area}`);
    assert.equal(tela.pagina.title, `Jarvis · ${ativas[0].textContent}`);
  }
  tela.mudar("#estudos"); // Também vale ao voltar/avançar pelo histórico.
  assert.equal(tela.pagina.src, "/estudos");
  assert.equal(tela.abrir.href, "http://127.0.0.1:3000/estudos");
});

test("hash ausente ou arbitrário não pode escolher outra origem para o iframe", () => {
  for (const hash of ["", "#inexistente", "#http://evil", "#//evil", "#javascript:alert(1)"]) {
    const tela = carregar(hash);
    assert.equal(tela.location.hash, "#saude");
    assert.equal(tela.pagina.src, "/saude");
    assert.equal(tela.abrir.href, "http://127.0.0.1:3000/saude");
    tela.mudar("#mercado");
    tela.mudar(hash);
    assert.equal(tela.pagina.src, "/saude");
    assert.equal(tela.abrir.href, "http://127.0.0.1:3000/saude");
    assert.equal(tela.location.hash, "#saude");
  }
});

test("iframe permite confirmações, alertas e links em nova janela sem liberar navegação da janela principal", () => {
  const frame = /<iframe\b[^>]*>/.exec(html)![0];
  assert.equal(/\bsrc="([^"]+)"/.exec(frame)![1], "/saude");
  const permissoes = /\bsandbox="([^"]*)"/.exec(frame)![1].split(/\s+/);
  assert.deepEqual(new Set(permissoes), new Set([
    "allow-scripts", "allow-same-origin", "allow-forms", "allow-modals", "allow-popups",
  ]));
});
