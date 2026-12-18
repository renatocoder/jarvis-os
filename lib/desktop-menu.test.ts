import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const menu = readFileSync(new URL("../desktop/telas/menu.js", import.meta.url), "utf8");
const telas = ["central", "controle", "dia", "site", "carro", "voz"];

class Elemento {
  tagName: string;
  className = "";
  href = "";
  innerHTML = "";
  atributos: Record<string, string> = {};
  children: Elemento[] = [];

  constructor(tagName: string) { this.tagName = tagName; }
  setAttribute(nome: string, valor: string) { this.atributos[nome] = valor; }
  append(elemento: Elemento) { this.children.push(elemento); }
}

function renderizar(pathname: string) {
  const resultado: { nav?: Elemento } = {};
  runInNewContext(menu, {
    location: { pathname },
    document: {
      createElement: (tagName: string) => new Elemento(tagName),
      currentScript: { replaceWith: (elemento: Elemento) => { resultado.nav = elemento; } },
    },
  });
  assert.ok(resultado.nav, "o menu deve substituir o próprio script de forma síncrona");
  return resultado.nav;
}

for (const rota of [...telas.map((tela) => `/${tela}.html`), "/", "/desconhecida.html"]) {
  test(`menu desktop: links e página atual em ${rota}`, () => {
    const nav = renderizar(rota);
    assert.equal(nav.tagName, "nav");
    assert.equal(nav.className, "vidro");
    assert.equal(nav.atributos["aria-label"], "Seções");
    assert.deepEqual(nav.children.map((link) => link.href), telas.map((tela) => `/${tela}.html`));
    for (const link of nav.children) {
      assert.equal(link.tagName, "a");
      assert.equal(link.className, "nav");
      assert.match(link.innerHTML, /^<svg aria-hidden="true" viewBox="0 0 24 24">/);
      assert.match(link.innerHTML, /<\/svg>[^<]+$/);
    }
    const atuais = nav.children.filter((link) => "aria-current" in link.atributos);
    const esperado = rota === "/desconhecida.html" ? [] : [rota === "/" ? "/central.html" : rota];
    assert.deepEqual(atuais.map((link) => link.href), esperado);
    for (const link of atuais) assert.equal(link.atributos["aria-current"], "page");
  });
}

test("menu desktop: nenhum link aponta para as quatro telas aposentadas", () => {
  const aposentadas = ["painel", "orquestrador", "ultron", "projetos"];
  for (const rota of ["/", ...aposentadas.map((nome) => `/${nome}.html`)]) {
    const links = renderizar(rota).children.map((link) => link.href);
    for (const nome of aposentadas) assert.ok(!links.includes(`/${nome}.html`));
  }
});

const controleHtml = readFileSync(new URL("../desktop/telas/controle.html", import.meta.url), "utf8");
const controleScript = /<script>([\s\S]*?)<\/script>/.exec(controleHtml)![1].split("\n// Leituras e eventos.")[0];
function avaliarControle(expressao: string, contexto: Record<string, unknown> = {}) {
  return JSON.parse(runInNewContext(controleScript + `\nJSON.stringify(${expressao})`, contexto));
}

test("controle: andamento conta apenas as seis fases com prova e identifica a primeira pendente", () => {
  const pipeline = ["especificação", "dev", "gate", "revisão"].map((id) => ({ id, estado: "ok" }));
  for (const [estado, motivo, concluidas, atual, percentual] of [
    ["aprovacao", "", 4, "integração", 67], ["aprovada", "", 5, "publicação", 83],
    ["aprovada", "aprovada e publicada", 6, "concluída", 100],
  ]) {
    assert.deepEqual(avaliarControle("andamento(t)", { t: { pipeline, estado, motivo } }), { concluidas, atual, percentual });
  }
  assert.deepEqual(avaliarControle("andamento({})"), { concluidas: 0, atual: "especificação", percentual: 0 });
  const parcial = [...pipeline, { id: "pesquisa", estado: "ok" }, { id: "correção", estado: "ok" }]
    .map((n) => ({ ...n, estado: n.id === "gate" ? "falhou" : n.id === "dev" ? "pulado" : n.estado }));
  assert.deepEqual(avaliarControle("andamento(t)", { t: { pipeline: parcial, estado: "falhou" } }),
    { concluidas: 3, atual: "gate", percentual: 50 });
  assert.equal(avaliarControle("andamento(t).concluidas", { t: { pipeline: [...pipeline, ...pipeline] } }), 4);
});

test("controle: fila do dia usa Brasília e aprovação, independentemente dos filtros", () => {
  const tarefas = [
    { em: Date.parse("2026-11-03T02:59:59Z"), estado: "aprovada" },
    { em: Date.parse("2026-11-03T03:00:00Z"), estado: "aprovada" },
    { em: Date.parse("2026-11-03T03:01:00Z"), estado: "rodando" },
    { em: null, estado: "aprovada" }, { estado: "aprovada" },
  ];
  for (const [agora, esperado] of [["2026-11-03T02:59:59Z", { concluidas: 1, total: 1 }],
    ["2026-11-03T03:30:00Z", { concluidas: 1, total: 2 }]]) {
    assert.deepEqual(avaliarControle("filaDoDia(tarefas,agora)", { tarefas, agora: Date.parse(String(agora)) }), esperado);
  }
  assert.deepEqual(avaliarControle("filaDoDia([])"), { concluidas: 0, total: 0 });
});

test("controle: filtros de Ultron, projeto e estado operam sobre uma única fila", () => {
  const tarefas = [
    { id: "A", projeto: "ultron-lp", estado: "rodando" }, { id: "B", projeto: "ultron-videos", estado: "aprovada" },
    { id: "C", projeto: "jarvis", estado: "rodando" }, { id: "D", projeto: null, estado: "aprovacao" },
  ];
  for (const [projeto, estado, ids] of [["ultron", "", ["A", "B"]], ["ultron", "rodando", ["A"]],
    ["jarvis", "rodando", ["C"]], ["", "aprovacao", ["D"]], ["", "", ["A", "B", "C", "D"]]]) {
    assert.deepEqual(avaliarControle("tarefasFiltradas(tarefas,projeto,estado).map(t=>t.id)", { tarefas, projeto, estado }), ids);
  }
});

test("controle: avisos expirados, lidos, sem data e futuros não contam como novos", () => {
  const agora = Date.parse("2026-11-03T12:00:00Z");
  for (const [em, lido, expirado, novo] of [
    ["2026-11-03T06:00:00Z", 0, false, true], ["2026-11-03T05:59:59Z", 0, true, false],
    ["2026-11-03T11:00:00Z", 1, false, false], [null, 0, false, false],
    ["inválida", 0, false, false], ["2026-11-03T12:00:01Z", 0, false, false],
  ]) assert.deepEqual(avaliarControle("situacaoAviso(a,agora)", { a: { em, lido }, agora }), { expirado, novo });
  const a = { em: "2026-11-03T06:00:00Z", lido: 0 };
  assert.equal(avaliarControle("situacaoAviso(a,agora+1).novo", { a, agora }), false);
});

test("controle: barras expõem valores e texto acessível, inclusive com fila vazia", () => {
  for (const [valor, total, texto, largura] of [[3, 6, "3 de 6 · gate", "50%"], [0, 0, "0 de 0 concluídas", "0%"]] as const) {
    const atributos: Record<string, string> = {}, estilo = { width: "" };
    const barra = { firstChild: { style: estilo }, setAttribute: (nome: string, v: string) => { atributos[nome] = v; } };
    avaliarControle("(preencherBarra(barra,valor,total,texto),null)", { barra, valor, total, texto });
    assert.deepEqual(atributos, {
      "aria-valuemin": "0", "aria-valuemax": String(total || 1), "aria-valuenow": String(valor), "aria-valuetext": texto,
    });
    assert.equal(estilo.width, largura);
  }
});

test("central: primeiro link é o único atual e usa SVG por traço", () => {
  const links = renderizar("/central.html").children;
  assert.equal(links[0].href, "/central.html");
  assert.deepEqual(links.filter((link) => link.atributos["aria-current"] === "page"), [links[0]]);
  assert.match(links[0].innerHTML, /^<svg aria-hidden="true" viewBox="0 0 24 24">/);
  assert.match(links[0].innerHTML, /<path\b/);
  assert.doesNotMatch(links[0].innerHTML, /\bfill=/);
  const css = readFileSync(new URL("../desktop/telas/obsidiana.css", import.meta.url), "utf8");
  assert.match(css, /\.nav svg\s*\{[^}]*fill:\s*none;[^}]*stroke:\s*currentColor;/);
});

const centralHtml = readFileSync(new URL("../desktop/telas/central.html", import.meta.url), "utf8");

test("central: desktop limita a grade à janela e mantém listas roláveis com foco", () => {
  const css = centralHtml.match(/<style>([\s\S]*?)<\/style>/)![1];
  const desktop = css.match(/@media\(min-width:1100px\)\{((?:[^{}]|\{[^{}]*\})*)\}/)?.[1];
  assert.ok(desktop, "a contenção de altura começa em 1100 px");
  assert.match(desktop, /body\.tela-obsidiana\{[^}]*height:100dvh;[^}]*overflow:hidden/);
  assert.match(desktop, /\.grade\{[^}]*min-height:0;[^}]*grid-template-rows:repeat\(2,minmax\(0,1fr\)\)/);
  const regras = [...desktop.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
  for (const id of ["rotina", "avisos", "cotas", "sistema", "processos"]) {
    const regra = regras.find(([, seletores, corpo]) => seletores.trim().split(",").includes(`#${id}`) && /overflow:auto/.test(corpo));
    assert.ok(regra, `${id} deve rolar dentro do cartão`);
    assert.match(regra[2], /flex:1;min-height:0/);
    assert.match(centralHtml, new RegExp(`id="${id}" tabindex="0" aria-labelledby="t-[^"]+"`));
  }
  assert.match(desktop, /:focus-visible\{/);
  const compartilhado = readFileSync(new URL("../desktop/telas/obsidiana.css", import.meta.url), "utf8");
  assert.match(compartilhado, /\[tabindex\]\):focus-visible\s*\{\s*outline: 2px solid var\(--ciano\)/);
  const esfera = regras.find(([, seletores]) => seletores.trim().split(",").includes("#esfera"));
  assert.ok(esfera);
  assert.match(esfera[2], /clamp\(140px,32vh,300px\)/);
  assert.match(esfera[2], /aspect-ratio:1/);
  assert.match(css, /@media\(prefers-reduced-motion:reduce\)\{\.fase-arco,\.pulso\{animation:none\}\}/);
  assert.doesNotMatch(css, /max-height:350px/);
  assert.doesNotMatch(desktop, /(?:display:\s*none|visibility:\s*hidden|content-visibility:\s*hidden)/);
  const cartoes = centralHtml.match(/<section\b[^>]*class="card(?:\s[^"]*)?"[^>]*>/g) || [];
  assert.equal(cartoes.length, 4);
  const nucleo = centralHtml.match(/<section\b[^>]*class="card-hero nucleo"[^>]*>/g) || [];
  assert.equal(nucleo.length, 1);
  for (const cartao of [...cartoes, ...nucleo]) assert.doesNotMatch(cartao, /\bhidden\b/);
});

function iniciarVozCentral(dados: unknown) {
  const elementos = Object.fromEntries(["conexao", "arco", "fase-rotulo", "fase-texto", "mic", "stt"].map((id) => {
    const propriedades: Record<string, string | number> = {}, classes: Record<string, boolean> = {};
    return [id, {
      textContent: "",
      style: { setProperty: (nome: string, valor: string | number) => { propriedades[nome] = valor; } },
      classList: { toggle: (nome: string, ativa: boolean) => { classes[nome] = ativa; } },
      propriedades, classes,
    }] as const;
  }));
  const resposta = { dados };
  const leituras: string[] = [];
  const script = centralHtml.slice(centralHtml.indexOf("function renderVoz("), centralHtml.indexOf("let ouvindo=false;"));
  const fases = centralHtml.match(/const FASES=\{[^\n]+\};/)![0];
  const atualizar = runInNewContext(fases + "\nlet fase=null, nivelAlvo=0, ultimoEstado=null;\n" + script + "\natualizarVoz", {
    $: (id: string) => elementos[id], reduz: { matches: false },
    api: async (url: string) => {
      leituras.push(url);
      if (resposta.dados instanceof Error) throw resposta.dados;
      return resposta.dados;
    },
  }) as () => Promise<void>;
  return { elementos, resposta, leituras, atualizar };
}

test("central: voz só fica disponível com daemon ativo e fase válida", async () => {
  for (const [fase, rotulo] of [["espera", "Em espera"], ["ouvindo", "Ouvindo"], ["pensando", "Pensando"], ["falando", "Falando"]]) {
    const p = iniciarVozCentral({ daemon: true, fase, ouvi: "<b>Olá</b>", mudo: false });
    await p.atualizar();
    assert.equal(p.elementos.conexao.textContent, "Voz disponível");
    assert.equal(p.elementos["fase-rotulo"].textContent, rotulo);
    assert.equal(p.elementos.stt.textContent, "<b>Olá</b>");
    assert.deepEqual(p.leituras, ["/dados/voz"]);
  }
});

test("central: daemon ausente, estado inválido e falha de rede limpam a conexão anterior", async () => {
  const ativo = { daemon: true, fase: "falando", ouvi: "Última fala", mudo: false };
  for (const dados of [{ ...ativo, daemon: false }, { fase: "falando" },
    { ...ativo, fase: "inválida" }, { ...ativo, fase: "constructor" }, null, new Error("sem conexão")]) {
    const p = iniciarVozCentral(ativo);
    await p.atualizar();
    p.resposta.dados = dados;
    await p.atualizar();
    assert.equal(p.elementos.conexao.textContent, "Voz indisponível");
    assert.equal(p.elementos["fase-texto"].textContent, "Voz indisponível");
    assert.equal(p.elementos.stt.textContent, "");
    assert.equal(p.elementos.arco.propriedades["--forca"], .15);
    assert.equal(p.elementos.arco.classes.pulso, false);
    p.resposta.dados = ativo;
    await p.atualizar();
    assert.equal(p.elementos.conexao.textContent, "Voz disponível");
  }
});

class ElementoControle {
  className = "";
  children: ElementoControle[] = [];
  private conteudo = "";
  get textContent(): string { return this.conteudo + this.children.map((e) => e.textContent).join(""); }
  set textContent(valor: string) { this.conteudo = valor; this.children = []; }
  append(...filhos: (ElementoControle | string)[]) {
    this.children.push(...filhos.map((filho) => {
      if (typeof filho !== "string") return filho;
      const e = new ElementoControle(); e.textContent = filho; return e;
    }));
  }
  replaceChildren(...filhos: ElementoControle[]) { this.children = filhos; this.conteudo = ""; }
}

class ElementoRecurso extends ElementoControle {
  atributos: Record<string, string> = {};
  style: Record<string, string> = {};
  setAttribute(nome: string, valor: string) { this.atributos[nome] = valor; }
}

function iniciarRecursosCentral() {
  const elementos = { cotas: new ElementoRecurso(), sistema: new ElementoRecurso(), processos: new ElementoRecurso() };
  const documento = {
    visibilityState: "visible",
    getElementById: (id: keyof typeof elementos) => elementos[id],
    createElement: () => new ElementoRecurso(),
  };
  const chamadas: string[] = [];
  const script = centralHtml.slice(centralHtml.indexOf("function barra("), centralHtml.indexOf("let blocos ="));
  const funcoes = runInNewContext(
    centralHtml.slice(centralHtml.indexOf("function el("), centralHtml.indexOf("function status(")) + script + "\n({renderCotas,renderSistema,atualizarLeituras})",
    { document: documento, $: documento.getElementById,
      atualizarCentral: async () => { chamadas.push("central"); },
      api: async (url: string) => { chamadas.push(url); return { janelas: [] }; },
    },
  ) as { renderCotas: (d: unknown, agora: number) => void; renderSistema: (d: unknown) => void; atualizarLeituras: () => Promise<void> };
  return { ...funcoes, elementos, documento, chamadas };
}

test("central: cotas mostram percentual, renovação e aviso textual sem vermelho antes de 100%", () => {
  const agora = 2_000_000_000_000;
  for (const usado of [50, 85, 90, 100]) {
    const p = iniciarRecursosCentral();
    p.renderCotas({ janelas: [{ fornecedor: "claude", janela: "5h", usado, estado: "ok", lidaEm: agora, renovaEm: agora + 3 * 3600_000 }] }, agora);
    const linha = p.elementos.cotas.children[0];
    assert.match(linha.textContent, /Claude · 5h/);
    assert.ok(linha.textContent.includes(`${usado} %`));
    assert.match(linha.textContent, /renova em 3h/);
    const b = linha.children.find((e) => e.className.startsWith("barra")) as ElementoRecurso;
    assert.equal(b.atributos.role, "progressbar");
    assert.equal(b.atributos["aria-valuenow"], String(usado));
    if (usado === 100) {
      assert.match(linha.textContent, /estourou/);assert.match(b.className, /barra-estouro/);
    } else {
      assert.doesNotMatch(b.className, /barra-estouro/);assert.doesNotMatch(linha.textContent, /estourou/);
      if (usado > 85) assert.match(linha.textContent, /perto do limite/);
      else assert.doesNotMatch(linha.textContent, /perto do limite/);
    }
  }
});

test("central: cotas ausentes, velhas e vencidas não mostram barras; renovação longa usa dias", () => {
  const agora = 2_000_000_000_000;
  const janela = { fornecedor: "codex", janela: "7d", usado: 50, estado: "ok", lidaEm: agora, renovaEm: agora + 27 * 3600_000 };
  const p = iniciarRecursosCentral();
  p.renderCotas({ janelas: [janela] }, agora);
  assert.match(p.elementos.cotas.textContent, /renova em 1d 3h/);
  for (const alteracoes of [{ estado: "sem-leitura" }, { lidaEm: null }, { lidaEm: agora - 16 * 60_000 }, { renovaEm: agora - 1 }]) {
    p.renderCotas({ janelas: [{ ...janela, ...alteracoes }] }, agora);
    assert.match(p.elementos.cotas.textContent, /sem leitura/);
    assert.ok(!p.elementos.cotas.children[0].children.some((e) => e.className.startsWith("barra")));
    assert.doesNotMatch(p.elementos.cotas.textContent, /50 %|renova em/);
  }
  p.renderCotas(null, agora);assert.equal(p.elementos.cotas.textContent, "sem leitura");
});

test("central: sistema mantém GPU ausente como traço e lista os cinco processos como texto", () => {
  const p = iniciarRecursosCentral();
  p.renderSistema({ cpu: 25, ram: 75, disco: 40, gpu: null,
    processos: Array.from({ length: 6 }, (_, i) => ({ nome: `<b>processo ${i}</b>`, mb: 100 + i })) });
  assert.equal(p.elementos.sistema.children.length, 5);
  assert.equal(p.elementos.sistema.children[2].textContent, "GPU—");
  assert.equal(p.elementos.sistema.children[3].textContent, "VRAM—");
  assert.equal(p.elementos.processos.children.length, 5);
  assert.equal(p.elementos.processos.children[0].textContent, "<b>processo 0</b>100 MB");
  p.renderSistema({ gpu: { used_percentage: 42, memory_used: 1024, memory_total: 8192 } });
  assert.match(p.elementos.sistema.textContent, /GPU42 %VRAM1024 \/ 8192 MB/);
  const b = p.elementos.sistema.children[3].children[2] as ElementoRecurso;
  assert.equal(b.atributos["aria-valuenow"], "12.5");
  p.renderSistema(null);
  assert.equal(p.elementos.sistema.textContent, "RAM—CPU—GPU—VRAM—Disco—");
});

test("central: polling não busca cotas nem sistema com a aba oculta", async () => {
  const p = iniciarRecursosCentral();
  p.documento.visibilityState = "hidden";
  await p.atualizarLeituras();assert.deepEqual(p.chamadas, []);
  p.documento.visibilityState = "visible";
  await p.atualizarLeituras();assert.deepEqual(p.chamadas, ["central", "/dados/cotas"]);
  p.documento.visibilityState = "hidden";
  await p.atualizarLeituras();assert.equal(p.chamadas.length, 2);
});

test("central: timer de dez segundos e visibilitychange respeitam a visibilidade", async () => {
  const timers = new Map<number, () => unknown>(), eventos: Record<string, () => unknown> = {};
  const documento = { visibilityState: "hidden", addEventListener: (nome: string, fn: () => unknown) => { eventos[nome] = fn; } };
  let leituras = 0, voz = 0, avisos = 0;
  const atualizar = () => { if (documento.visibilityState === "visible") leituras++; };
  const script = centralHtml.slice(centralHtml.indexOf("async function repetir("), centralHtml.indexOf("</script>", centralHtml.indexOf("async function repetir(")));
  runInNewContext(script, { document: documento, atualizarLeituras: atualizar,
    atualizarVoz: () => { voz++; }, atualizarAvisos: () => { avisos++; }, relogio: () => {}, renderRotina: () => {},
    setInterval: (fn: () => unknown, ms: number) => { timers.set(ms, fn); }, setTimeout: () => {},
  });
  await timers.get(10000)!();await eventos.visibilitychange();
  assert.deepEqual([leituras, voz, avisos], [0, 0, 0]);
  documento.visibilityState = "visible";
  await eventos.visibilitychange();assert.deepEqual([leituras, voz, avisos], [1, 1, 1]);
  await timers.get(10000)!();assert.equal(leituras, 2);
});

test("central: cartões começam carregando sem números de exemplo e API envia o cabeçalho", async () => {
  for (const id of ["t-cotas", "t-recursos"]) {
    const cartao = centralHtml.match(new RegExp(`<section class="card" aria-labelledby="${id}">([\\s\\S]*?)</section>`))![1];
    assert.match(cartao, /Carregando…/);assert.doesNotMatch(cartao.replace(/<[^>]+>/g, ""), /\d|%|\bMB\b/);
  }
  const chamadas: { headers: Record<string, string> }[] = [];
  const script = centralHtml.slice(centralHtml.indexOf("async function api("), centralHtml.indexOf("function horario("));
  const api = runInNewContext(script + "\napi", { AbortSignal,
    fetch: async (_url: string, opcoes: { headers: Record<string, string> }) => { chamadas.push(opcoes);return { ok: true, text: async () => "{}" }; },
  }) as (url: string, corpo?: unknown) => Promise<unknown>;
  await api("/dados/cotas");await api("/api/avisos", { id: "a" });
  assert.ok(chamadas.every((c) => c.headers["X-Jarvis-Desktop"] === "1"));
  assert.equal(chamadas[1].headers["Content-Type"], "application/json");
});

function iniciarLeituraPainel(dados: unknown, ok = true) {
  const elementos: Record<string, ElementoControle> = {};
  for (const id of ["falta-sub", "falta", "sessoes-n", "sessoes"]) elementos[id] = new ElementoControle();
  const resposta = { dados, ok };
  const leituras: { url: string; cache: string }[] = [];
  const contexto = {
    document: { getElementById: (id: string) => elementos[id], createElement: () => new ElementoControle() },
    AbortSignal,
    fetch: async (url: string, opcoes: { cache: string }) => {
      leituras.push({ url, cache: opcoes.cache });
      if (resposta.dados instanceof Error) throw resposta.dados;
      return { ok: resposta.ok, json: async () => resposta.dados };
    },
  };
  const atualizar = runInNewContext(controleScript + "\natualizarPainel", contexto) as () => Promise<void>;
  return { elementos, resposta, leituras, atualizar };
}

const handoff = { titulo: "<b>Próxima sessão</b>", linhas: ["<b>Conferir a Central</b>", "Revisar o Controle"] };
const sessoes = [{ estado: "parada", projeto: "jarvis", titulo: "Revisar navegação" }];

test("controle: O que falta preserva título e linhas do HANDOFF como texto", async () => {
  const p = iniciarLeituraPainel({ handoff, sessoes });
  await p.atualizar();
  assert.equal(p.elementos["falta-sub"].textContent, handoff.titulo);
  assert.equal(p.elementos["falta-sub"].children.length, 0);
  assert.deepEqual(p.elementos.falta.children.map((e) => e.textContent), handoff.linhas);
  assert.ok(p.elementos.falta.children.every((e) => e.className === "linha" && e.children.length === 0));
  assert.equal(p.elementos["sessoes-n"].textContent, "1 sessões");
  assert.match(p.elementos.sessoes.textContent, /Revisar navegação/);
  assert.deepEqual(p.leituras, [{ url: "/dados/painel", cache: "no-store" }]);
});

test("controle: HANDOFF sem linhas válidas afeta apenas O que falta e aceita lista vazia", async () => {
  for (const linhas of [undefined, null, "texto", [""], ["   "], [3]]) {
    const p = iniciarLeituraPainel({ handoff: { titulo: "Próxima sessão", linhas }, sessoes });
    await p.atualizar();
    assert.equal(p.elementos["falta-sub"].textContent, "indisponível");
    assert.equal(p.elementos.falta.children.length, 0);
    assert.match(p.elementos.sessoes.textContent, /Revisar navegação/);
  }
  const p = iniciarLeituraPainel({ handoff: { titulo: "Sem pendências", linhas: [] }, sessoes });
  await p.atualizar();
  assert.equal(p.elementos["falta-sub"].textContent, "Sem pendências");
  assert.equal(p.elementos.falta.children.length, 0);
});

test("controle: HANDOFF ausente, inválido ou sem título não interrompe as sessões", async () => {
  for (const h of [undefined, null, "texto", {}, { linhas: handoff.linhas },
    { titulo: "", linhas: [] }, { titulo: "   ", linhas: [] }, { titulo: 3, linhas: [] }]) {
    const p = iniciarLeituraPainel({ handoff: h, sessoes });
    await p.atualizar();
    assert.equal(p.elementos["falta-sub"].textContent, "indisponível");
    assert.equal(p.elementos.falta.children.length, 0);
    assert.equal(p.elementos["sessoes-n"].textContent, "1 sessões");
    assert.match(p.elementos.sessoes.textContent, /Revisar navegação/);
  }
});

test("controle: falha geral limpa o HANDOFF anterior e permite recuperar na leitura seguinte", async () => {
  for (const [dados, ok] of [[{ handoff, sessoes }, false], [new Error("sem conexão"), true], [null, true]] as const) {
    const p = iniciarLeituraPainel({ handoff, sessoes });
    await p.atualizar();
    p.resposta.dados = dados; p.resposta.ok = ok;
    await p.atualizar();
    assert.equal(p.elementos["falta-sub"].textContent, "indisponível");
    assert.equal(p.elementos.falta.children.length, 0);
    assert.match(p.elementos.sessoes.textContent, /Sessões indisponíveis/);
    p.resposta.dados = { handoff, sessoes }; p.resposta.ok = true;
    await p.atualizar();
    assert.equal(p.elementos["falta-sub"].textContent, handoff.titulo);
    assert.deepEqual(p.elementos.falta.children.map((e) => e.textContent), handoff.linhas);
  }
});

const obsidiana = readFileSync(new URL("../desktop/telas/obsidiana.css", import.meta.url), "utf8");
const diaHtml = readFileSync(new URL("../desktop/telas/dia.html", import.meta.url), "utf8");

test("desktop Obsidiana: pilha Apple, escala em rem e blocos compartilhados", () => {
  assert.match(obsidiana, /font-family:\s*-apple-system, BlinkMacSystemFont, "SF Pro Text", Inter, system-ui, sans-serif/);
  assert.match(obsidiana, /font-size:\s*1rem/);
  assert.doesNotMatch(obsidiana, /Space Grotesk|fonts\.googleapis|monospace/);
  for (const [i, valor] of [0.25, 0.5, 0.75, 1, 1.5, 2].entries()) {
    const token = obsidiana.match(new RegExp(`--space-${i + 1}:\\s*([\\d.]+)rem`));
    assert.equal(Number(token?.[1]), valor);
  }
  assert.match(obsidiana, /--radius-card:\s*14px/);
  for (const classe of ["card", "card-hero", "linha", "btn-primary", "btn-secondary", "btn-ghost", "segmentado", "chip", "progresso", "barra", "selo", "vazio", "skel", "erro"]) {
    assert.match(obsidiana, new RegExp(`\\.${classe}\\s*(?:,[^{]+)?\\{`), classe);
  }
  assert.match(obsidiana, /:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--ciano\);[^}]*outline-offset:\s*2px/);
  assert.match(obsidiana, /prefers-reduced-motion:\s*reduce/);
  assert.match(obsidiana, /prefers-reduced-transparency:\s*reduce/);
  assert.match(obsidiana, /\.vidro\s*\{[^}]*background:\s*var\(--painel\)/);
  assert.doesNotMatch(obsidiana.match(/\.card, \.card-hero\s*\{([^}]+)\}/)?.[1] ?? "", /blur/);
});

test("desktop Obsidiana: as três telas herdam cores, fonte, controles e foco", () => {
  for (const html of [controleHtml, diaHtml, centralHtml]) {
    assert.doesNotMatch(html, /#[\da-f]{3,8}\b|fonts\.googleapis|font-family|Space Grotesk|monospace|(?<!sans-)\bserif\b/i);
    const css = html.match(/<style>([\s\S]*?)<\/style>/)![1];
    assert.doesNotMatch(css, /outline|(?:^|\})\s*(?:button|\.barra)\s*\{/);
    assert.match(html, /class="[^"]*\bcard\b/);
    assert.match(html, /role="status"/);
    assert.match(html, /Tente Atualizar/);
  }
  assert.match(controleHtml, /class="card-hero bloco" aria-labelledby="t-fila"/);
  assert.match(centralHtml, /class="card-hero nucleo"/);
  assert.match(controleHtml, /@media\(max-width:900px\)\{table\{min-width:760px\}\}/);
});

test("Dia: abas acessíveis usam cápsulas compartilhadas e apagar tem alvo de 44 px", () => {
  const hoje = diaHtml.match(/<button[^>]*id="tab-hoje"[^>]*>/)![0];
  for (const atributo of ['class="chip"', 'role="tab"', 'aria-selected="true"']) assert.ok(hoje.includes(atributo));
  assert.doesNotMatch(diaHtml, /\.apagar\s*\{[^}]*min-(?:width|height):(?:24|28|32)px/);
  assert.match(diaHtml, /'apagar hit btn-ghost'/);
  assert.match(obsidiana, /--hit:\s*44px/);
  assert.match(obsidiana, /\.hit\s*\{[^}]*min-width:\s*var\(--hit\);[^}]*min-height:\s*var\(--hit\)/);
  assert.match(obsidiana, /\.segmentado :is\([^}]*aria-selected=true[^}]*background:\s*var\(--ciano\);[^}]*color:\s*var\(--fundo\)/);
});

test("desktop Obsidiana: texto e contorno preservam contraste AA sobre superfícies opacas", () => {
  const tokens = Object.fromEntries([...obsidiana.matchAll(/--([\w-]+):\s*(#[\da-f]{6})\s*;/gi)].map((m) => [m[1], m[2]]));
  function luminance(hex: string) {
    const c = hex.slice(1).match(/../g)!.map((v) => parseInt(v, 16) / 255).map((v) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  }
  function ratio(a: string, b: string) {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  }
  assert.ok(ratio(tokens["texto-secundario"], tokens.painel) >= 4.5);
  for (const fundo of ["fundo", "painel"]) assert.ok(ratio(tokens.controle, tokens[fundo]) >= 3);
});
