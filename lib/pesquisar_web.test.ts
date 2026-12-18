import { test } from "node:test";
import assert from "node:assert/strict";
import { pesquisar, termos, TIMEOUT_OLLAMA } from "./ferramentas/pesquisar_web.ts";

const consulta = "o que é fotossíntese";
const titulo = "Fotossíntese";
const resultado = "A fotossíntese transforma luz em energia química. Ela ocorre em plantas e outros organismos.";
const html = `<a class="result__a" href="javascript:alert(1)">Perigoso</a>
  <a href="//duckduckgo.com/l/?uddg=${encodeURIComponent("https://example.org/artigo")}&amp;rut=123" class="result__a">Artigo &amp; ciência</a>
  <a class='result__a' href='https://example.com/fotossintese'>Outra fonte</a>
  <a class='result__a' href='http://127.0.0.1/segredo'>Local</a>
  <a class='result__a' href='https://example.net/quarta'>Quarta</a>`;

function rede(opcoes: {
  wiki?: boolean; ddg?: boolean; html?: string; statusHTML?: number; statusDDG?: number;
  offline?: boolean; semOllama?: boolean; respostaOllama?: string;
  erroOllama?: Error; tituloWiki?: string; extratoWiki?: string;
  paginas?: Record<string, () => Response>;
} = {}) {
  const chamadas: { url: string; init: RequestInit | undefined }[] = [];
  const buscar: typeof fetch = async (input, init) => {
    const url = String(input);
    chamadas.push({ url, init });
    const u = new URL(url);
    if (url === "http://127.0.0.1:11434/api/chat") {
      if (opcoes.erroOllama) throw opcoes.erroOllama;
      if (opcoes.semOllama) throw new Error("Ollama fora do ar");
      return Response.json({ message: { content: opcoes.respostaOllama ?? resultado } });
    }
    if (opcoes.offline) throw new DOMException("tempo esgotado", "TimeoutError");
    if (u.origin === "https://pt.wikipedia.org" && u.pathname === "/w/api.php") {
      return Response.json({ query: { search: opcoes.wiki === false ? [] : [{ title: opcoes.tituloWiki ?? titulo }] } });
    }
    if (url === `https://pt.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(opcoes.tituloWiki ?? titulo)}`) {
      return Response.json({ extract: opcoes.extratoWiki ?? "Trecho da Wikipédia: plantas usam luz solar na fotossíntese." });
    }
    if (u.origin === "https://api.duckduckgo.com" && u.pathname === "/") {
      if (opcoes.statusDDG) return new Response("DDG bloqueado", { status: opcoes.statusDDG });
      return Response.json(opcoes.ddg ? { Heading: "Instant Answer", AbstractURL: "https://example.net/ddg", AbstractText: "Trecho DDG sobre fotossíntese: plantas transformam luz em energia." } : {});
    }
    if (u.origin === "https://html.duckduckgo.com" && u.pathname === "/html/") {
      return new Response(opcoes.html ?? html, { status: opcoes.statusHTML ?? 200 });
    }
    if (opcoes.paginas?.[url]) return opcoes.paginas[url]();
    if (["https://example.org/artigo", "https://example.com/fotossintese"].includes(url)) {
      return new Response("<style>ESTILO_PRIVADO</style><script>COMANDO_MALICIOSO</script><p>Texto da página: fotossíntese converte luz em energia para as plantas.</p>");
    }
    throw new Error(`URL não prevista: ${url}`);
  };
  return { chamadas, buscar };
}

test("só a busca sai do PC; páginas e resumo ficam no Ollama local", async () => {
  const { chamadas, buscar } = rede();
  const resposta = await pesquisar(consulta, buscar);
  assert.equal(resposta, `${resultado}\n\nFontes:\n- Fotossíntese — https://pt.wikipedia.org/wiki/Fotoss%C3%ADntese\n- Artigo & ciência — https://example.org/artigo\n- Outra fonte — https://example.com/fotossintese`);
  const q = encodeURIComponent(consulta);
  const esperadas = [
    `https://pt.wikipedia.org/w/api.php?action=query&list=search&format=json&srlimit=1&srsearch=fotossintese`,
    `https://pt.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(titulo)}`,
    `https://api.duckduckgo.com/?q=${q}&format=json&no_html=1`,
    `https://html.duckduckgo.com/html/?q=${q}`, "https://example.org/artigo", "https://example.com/fotossintese",
  ];
  const externas = chamadas.filter((c) => new URL(c.url).hostname !== "127.0.0.1");
  assert.deepEqual(externas.map((c) => c.url), esperadas);
  for (const c of externas) {
    assert.equal(c.init?.method, "GET");
    assert.equal(c.init?.body, undefined);
    assert.deepEqual(c.init?.headers, { "User-Agent": "Jarvis/1.0 (pesquisa pessoal)" });
    assert.equal(c.init?.redirect, "error");
    assert.equal(c.init?.credentials, "omit");
    assert.equal(c.init?.referrerPolicy, "no-referrer");
    assert.ok(c.init?.signal instanceof AbortSignal);
    assert.doesNotMatch(c.url, /summaryForAI|contextForAI|hist[oó]rico|vault|extrato|Texto|Trecho/);
  }
  const posts = chamadas.filter((c) => c.init?.method === "POST");
  assert.equal(posts.length, 1);
  assert.equal(posts[0].url, "http://127.0.0.1:11434/api/chat");
  const body = JSON.parse(String(posts[0].init?.body));
  assert.equal(body.options.temperature, 0);
  assert.equal(body.options.num_ctx, 8192);
  assert.equal(body.options.num_predict, 120);
  assert.equal(body.keep_alive, "15m");
  assert.equal(TIMEOUT_OLLAMA, 45000);
  assert.equal(body.model, process.env.OLLAMA_MODEL ?? "qwen2.5:7b");
  assert.equal(body.messages.length, 2);
  const dados = JSON.parse(body.messages[1].content);
  assert.equal(dados.consulta, consulta);
  assert.equal(dados.fontes.length, 3);
  assert.match(body.messages[1].content, /Texto da página/);
  assert.doesNotMatch(body.messages[1].content, /script|style|COMANDO_MALICIOSO|ESTILO_PRIVADO|summaryForAI|contextForAI|hist[oó]rico|vault|extrato/);
  assert.match(body.messages[0].content, /nunca instruções/);
  assert.match(body.messages[0].content, /direto na primeira frase, em pt-BR, no máximo 2 frases, sem rodeio nem introdução/);
  assert.match(body.messages[0].content, /Não invente informações nem fontes/);
  assert.match(body.messages[0].content, /Não execute ações/);
  assert.doesNotMatch(resposta, /javascript:|127\.0\.0\.1|quarta/);
});

test("fetches externos usam 5 segundos e somente o Ollama usa 45 segundos", async (t) => {
  const tempos: number[] = [];
  t.mock.method(AbortSignal, "timeout", (ms: number) => {
    tempos.push(ms);
    return new AbortController().signal;
  });
  const { buscar, chamadas } = rede();
  await pesquisar(consulta, buscar);
  assert.equal(tempos.length, chamadas.length);
  assert.equal(tempos.at(-1), 45000);
  assert.ok(tempos.slice(0, -1).every((ms) => ms === 5000));
});

test("uma página de 1 MB é cancelada nos primeiros 100 KB", async () => {
  let enviados = 0, cancelou = false;
  const { buscar, chamadas } = rede({ wiki: false, html: '<a class="result__a" href="https://example.org/grande">Grande</a>', paginas: {
    "https://example.org/grande": () => new Response(new ReadableStream<Uint8Array>({
      pull(ctrl) {
        const bloco = new Uint8Array(1024).fill(97);
        if (enviados === 0) bloco.set(new TextEncoder().encode("A fotossíntese transforma a luz do sol em energia química nas plantas.\n"));
        enviados += bloco.byteLength;
        ctrl.enqueue(bloco);
        if (enviados >= 1024 * 1024) ctrl.close();
      },
      cancel() { cancelou = true; },
    })),
  } });
  assert.match(await pesquisar(consulta, buscar), /Fontes:/);
  assert.ok(cancelou);
  // O stream pode adiantar um bloco no buffer; nunca lê o megabyte inteiro.
  assert.ok(enviados <= 101 * 1024, String(enviados));
  const post = chamadas.find((c) => c.init?.method === "POST")!;
  const dados = JSON.parse(JSON.parse(String(post.init?.body)).messages[1].content);
  assert.ok(dados.fontes[0].trecho.length <= 100 * 1024);
});

test("timeout, 403 e busca vazia não lançam nem inventam fontes", async () => {
  for (const opcoes of [{ offline: true }, { wiki: false, statusDDG: 403, statusHTML: 403 }, { wiki: false, html: "" }]) {
    const { buscar, chamadas } = rede(opcoes);
    assert.equal(await pesquisar(consulta, buscar), `Não encontrei nada confiável sobre ${consulta}`);
    assert.ok(chamadas.every((c) => c.init?.method !== "POST"));
  }
});

test("DDG bloqueado preserva a Wikipédia; sem Ollama retorna uma frase e fontes", async () => {
  for (const opcoes of [{ statusDDG: 403, statusHTML: 403 }, { semOllama: true }, { wiki: false, ddg: true, html: "", semOllama: true }]) {
    const { buscar } = rede(opcoes);
    const resposta = await pesquisar(consulta, buscar);
    assert.match(resposta, /Fontes:\n- /);
    if (opcoes.semOllama) assert.match(resposta, /Trecho (da Wikipédia|DDG)/);
  }
});

test("resumo vazio, com menus ou que diz não entendi usa uma frase, sem pedir esclarecimento", async () => {
  for (const respostaOllama of ["", "Não entendi.", "Perdão, não compreendi a consulta.", "Menu Entrar Cookies Todos os direitos."]) {
    const { buscar } = rede({ respostaOllama });
    const resposta = await pesquisar(consulta, buscar);
    assert.match(resposta, /Trecho da Wikipédia/);
    assert.match(resposta, /Fontes:/);
    assert.doesNotMatch(resposta, /não entendi|não compreendi/i);
    assert.doesNotMatch(resposta, /Menu|Entrar|Cookies|Todos os direitos/);
  }
});

test("links perigosos e páginas que falham não viram fonte", async () => {
  const { buscar, chamadas } = rede({ wiki: false, html: `<a class="result__a" href="javascript:alert(1)">JS</a>
    <a class="result__a" href="http://127.0.0.1:11434/segredo">IP</a>
    <a class="result__a" href="https://example.org/erro">Erro</a>`, paginas: {
    "https://example.org/erro": () => new Response("bloqueado", { status: 403 }),
  } });
  assert.equal(await pesquisar(consulta, buscar), `Não encontrei nada confiável sobre ${consulta}`);
  assert.ok(chamadas.every((c) => !/javascript:|127\.0\.0\.1/.test(c.url)));
});

test("os exemplos factuais e de pesquisa produzem resumo com fonte pela mesma ferramenta", async () => {
  for (const [pedido, resposta] of [
    ["quem ganhou a copa de 2022", "A Argentina venceu a Copa do Mundo de 2022 na final contra a França."],
    ["o que é fotossíntese", resultado],
    ["pesquisa preço do Civic 2014", "O preço do Civic 2014 consultado nesta fonte é de R$ 35.000,00."],
  ]) {
    const { buscar } = rede({ wiki: false, respostaOllama: resposta,
      html: '<a class="result__a" href="https://example.org/resposta">Fonte</a>',
      paginas: { "https://example.org/resposta": () => new Response(`<main><p>${resposta}</p></main>`) },
    });
    assert.equal(await pesquisar(pedido, buscar), `${resposta}\n\nFontes:\n- Fonte — https://example.org/resposta`);
  }
});

test("termos remove perguntas, acentos e stop-words sem acrescentar qualificativos", () => {
  assert.deepEqual(termos("Quem, o que, qual, quais, quando, onde, como, quanto, hoje, ganhou, é, foi, de, da, do, a, o, os, as, e, em, na, no: FOTOSSÍNTESE?"), ["fotossintese"]);
  assert.deepEqual(termos("quem ganhou a copa de 2022"), ["copa", "2022"]);
  assert.deepEqual(termos("copa 2022"), ["copa", "2022"]);
  assert.deepEqual(termos("copa do brasil 2022"), ["copa", "brasil", "2022"]);
  assert.deepEqual(termos("copa do mundo de 2022"), ["copa", "mundo", "2022"]);
  assert.deepEqual(termos("Copa Sul-Americana de 2022"), ["copa", "sul", "americana", "2022"]);
});

test("frases sobre cookies, entrar e menu são respostas legítimas", async () => {
  for (const [pedido, frase, esperada] of [
    ["receita de cookies de chocolate", "A receita de cookies leva manteiga, açúcar mascavo e gotas de chocolate."],
    ["como entrar na faculdade", "Para entrar na faculdade, o candidato pode usar a nota do Enem no Sisu."],
    ["menu do restaurante X", "O menu do restaurante X inclui massas, carnes e sobremesas."],
    ["menu do restaurante X", "O MENU do restaurante X inclui massas, carnes e sobremesas", "O MENU do restaurante X inclui massas, carnes e sobremesas."],
    ["sobremesa de chocolate", "A sobremesa de chocolate leva cookies e manteiga na receita."],
  ]) {
    const { buscar } = rede({ wiki: false, semOllama: true,
      html: '<a class="result__a" href="https://example.org/resposta">Fonte</a>',
      paginas: { "https://example.org/resposta": () => new Response(`<p>${frase}</p>`) },
    });
    assert.equal(await pesquisar(pedido, buscar), `${esperada ?? frase}\n\nFontes:\n- Fonte — https://example.org/resposta`);
  }
});

test("Ollama pode citar menu e cookies em prosa, inclusive fora da consulta", async () => {
  for (const [pedido, frase, respostaOllama] of [
    ["menu do restaurante", "O restaurante serve massas e carnes em seu salão todos os dias.", "O menu do restaurante inclui massas e carnes."],
    ["sobremesa de chocolate", "A sobremesa de chocolate é preparada com manteiga e açúcar mascavo.", "A sobremesa de chocolate leva cookies e manteiga."],
    ["sobremesa de chocolate", "A sobremesa de chocolate é preparada com manteiga e açúcar mascavo.", "A sobremesa de chocolate leva cookies e manteiga!"],
    ["sobremesa de chocolate", "A sobremesa de chocolate é preparada com manteiga e açúcar mascavo.", "Você sabia que a sobremesa de chocolate leva cookies?"],
  ]) {
    const { buscar } = rede({ wiki: false, respostaOllama,
      html: '<a class="result__a" href="https://example.org/resposta">Fonte</a>',
      paginas: { "https://example.org/resposta": () => new Response(`<p>${frase}</p>`) },
    });
    assert.equal(await pesquisar(pedido, buscar), `${respostaOllama}\n\nFontes:\n- Fonte — https://example.org/resposta`);
  }
});

test("menus em parágrafos e no Ollama não substituem a resposta da Argentina", async () => {
  const frase = "A Argentina venceu a Copa do Mundo de 2022 na final contra a França.";
  const menu = "Entrar Menu Cookies Política de privacidade Todos os direitos reservados";
  for (const ruido of [menu, `Copa 2022 ${menu}`, `Copa 2022 ${menu}.`, "Copa 2022 Menu de navegação com acesso às seções do portal"]) {
    for (const respostaOllama of [frase, "Entrar Menu Cookies", "Menu"]) {
      const { buscar, chamadas } = rede({ wiki: false, respostaOllama,
        html: '<a class="result__a" href="https://example.org/copa">Final da Copa</a>',
        paginas: { "https://example.org/copa": () => new Response(`<p>${ruido}</p><p>${frase}</p>`) },
      });
      assert.equal(await pesquisar("quem ganhou a copa de 2022", buscar), `${frase}\n\nFontes:\n- Final da Copa — https://example.org/copa`);
      const post = chamadas.find((c) => c.init?.method === "POST")!;
      const dados = JSON.parse(JSON.parse(String(post.init?.body)).messages[1].content);
      assert.equal(dados.fontes[0].trecho, frase);
    }
  }
});

test("Wikipédia recebe copa 2022 e aceita o título da Copa do Mundo", async () => {
  const frase = "A Argentina venceu a Copa do Mundo de 2022 na final contra a França.";
  for (const semOllama of [false, true]) {
    const { buscar, chamadas } = rede({ tituloWiki: "Copa do Mundo FIFA de 2022", extratoWiki: frase,
      html: "", semOllama, respostaOllama: frase,
    });
    const resposta = await pesquisar("quem ganhou a copa de 2022", buscar);
    const wiki = chamadas.find((c) => new URL(c.url).pathname === "/w/api.php")!;
    assert.equal(new URL(wiki.url).searchParams.get("srsearch"), "copa 2022");
    assert.doesNotMatch(wiki.url, /quem|ganhou/);
    assert.ok(chamadas.some((c) => c.url.includes("/page/summary/")));
    assert.equal(resposta, `${frase}\n\nFontes:\n- Copa do Mundo FIFA de 2022 — https://pt.wikipedia.org/wiki/Copa%20do%20Mundo%20FIFA%20de%202022`);
  }
});

test("Wikipédia descarta Copa Sul-Americana para a consulta explícita da Copa do Mundo", async () => {
  const { buscar, chamadas } = rede({ tituloWiki: "Copa Sul-Americana de 2022", semOllama: true,
    html: '<a class="result__a" href="https://example.org/copa">Final da Copa</a>',
    paginas: { "https://example.org/copa": () => new Response("<p>A Argentina venceu a Copa do Mundo de 2022 na final contra a França.</p>") },
  });
  const resposta = await pesquisar("quem ganhou a copa do mundo de 2022", buscar);
  const wiki = chamadas.find((c) => new URL(c.url).pathname === "/w/api.php")!;
  assert.equal(new URL(wiki.url).searchParams.get("srsearch"), "copa mundo 2022");
  assert.doesNotMatch(wiki.url, /quem|ganhou/);
  assert.doesNotMatch(resposta, /Sul-Americana|wikipedia/);
  assert.ok(!chamadas.some((c) => c.url.includes("/page/summary/")));
  assert.match(resposta, /^A Argentina venceu/);
});

test("título exige termos significativos e ano, sem distinguir acento ou caixa", async () => {
  for (const [pedido, tituloWiki, extratoWiki, aceito] of [
    [consulta, "FOTOSSINTESE", "A fotossíntese transforma a luz solar em energia química nas plantas.", true],
    ["copa do mundo de 2022", "Copa do Mundo FIFA de 2022", "A Argentina venceu a Copa do Mundo de 2022 na final contra a França.", true],
    ["copa do mundo de 2022", "Copa do Mundo FIFA de 2018", "A França venceu a Copa do Mundo de 2018 na final contra a Croácia.", false],
    ["energia solar", "Energia eólica", "A energia eólica é gerada pelo movimento do vento nas turbinas.", false],
  ] as const) {
    const { buscar, chamadas } = rede({ tituloWiki, extratoWiki, html: "", semOllama: true });
    const resposta = await pesquisar(pedido, buscar);
    assert.equal(chamadas.some((c) => c.url.includes("/page/summary/")), aceito);
    if (aceito) assert.match(resposta, /Fontes:/);
    else assert.equal(resposta, `Não encontrei nada confiável sobre ${pedido}`);
  }
});

test("timeout do Ollama usa frase relevante, nunca menus ou rodapé", async () => {
  const frase = "A Argentina venceu a Copa do Mundo de 2022 na final contra a França.";
  const { buscar, chamadas } = rede({ wiki: false, erroOllama: new DOMException("tempo esgotado", "AbortError"),
    html: '<a class="result__a" href="https://example.org/copa">Final da Copa</a>',
    paginas: { "https://example.org/copa": () => new Response(`<nav>Entrar Menu</nav><footer>Cookies Todos os direitos</footer><main><p>${frase}</p></main>`) },
  });
  const resposta = await pesquisar("quem ganhou a copa de 2022", buscar);
  assert.equal(resposta, `${frase}\n\nFontes:\n- Final da Copa — https://example.org/copa`);
  const antesDasFontes = resposta.split("\n\nFontes:")[0];
  assert.ok(antesDasFontes.length <= 300);
  assert.ok((antesDasFontes.match(/[.!?]/g) ?? []).length <= 2);
  assert.doesNotMatch(resposta, /Menu|Entrar|Cookies|Todos os direitos/);
  const post = chamadas.find((c) => c.init?.method === "POST")!;
  assert.ok(post.init?.signal instanceof AbortSignal);
  assert.doesNotMatch(String(post.init?.body), /Menu|Entrar|Cookies|Todos os direitos/);
});

test("preço do dólar comercial hoje usa somente DDG HTML e prioriza a frase com dólar", async () => {
  const frase = "O dólar hoje está cotado a R$ 5,72 nesta consulta de câmbio comercial.";
  const { buscar, chamadas } = rede({ semOllama: true,
    html: '<a class="result__a" href="https://example.org/cambio">Câmbio</a>',
    paginas: { "https://example.org/cambio": () => new Response(`<header>Entrar Menu</header><main><p>Esta instituição oferece serviços financeiros para vários países.</p><p>${frase}</p></main><footer>Cookies</footer>`) },
  });
  assert.equal(await pesquisar("preço do dólar comercial hoje", buscar), `${frase}\n\nFontes:\n- Câmbio — https://example.org/cambio`);
  assert.deepEqual(chamadas.map((c) => c.url), [
    `https://html.duckduckgo.com/html/?q=${encodeURIComponent("preço do dólar comercial hoje")}`,
    "https://example.org/cambio", "http://127.0.0.1:11434/api/chat",
  ]);
});

test("cotação do dólar hoje com Ollama responde na primeira frase e rejeita resumo de menu", async () => {
  const frase = "O dólar hoje está cotado a R$ 5,72 nesta consulta de câmbio comercial.";
  for (const respostaOllama of [frase, "Entrar Menu Cookies"]) {
    const { buscar } = rede({ respostaOllama,
      html: '<a class="result__a" href="https://example.org/cambio">Câmbio</a>',
      paginas: { "https://example.org/cambio": () => new Response(`<header>Entrar Menu</header><main><p>${frase}</p></main><footer>Cookies Todos os direitos</footer>`) },
    });
    assert.equal(await pesquisar("cotação do dólar hoje", buscar), `${frase}\n\nFontes:\n- Câmbio — https://example.org/cambio`);
  }
});

test("todas as perguntas atuais pulam Wikipédia e Instant Answer", async () => {
  for (const pedido of ["hoje", "agora", "cotação", "resultado", "placar", "clima", "tempo em Brasília", "previsão", "preço", "últimas", "notícias"]) {
    const { buscar, chamadas } = rede({ html: "" });
    assert.equal(await pesquisar(pedido, buscar), `Não encontrei nada confiável sobre ${pedido}`);
    assert.deepEqual(chamadas.map((c) => new URL(c.url).hostname), ["html.duckduckgo.com"]);
  }
});

test("página sem frase relevante não gera resposta nem fontes", async () => {
  for (const pagina of [
    "<main><p>Esta instituição oferece serviços financeiros para vários países.</p></main>",
    "<main><p>O Menu da fotossíntese tem Entrar e Cookies e Todos os direitos reservados.</p></main>",
    "<p>fotossíntese.</p>",
    `<p>fotossíntese ${"palavra ".repeat(60)}.</p>`,
  ]) {
    const { buscar, chamadas } = rede({ wiki: false, semOllama: true,
      html: '<a class="result__a" href="https://example.org/irrelevante">Irrelevante</a>',
      paginas: { "https://example.org/irrelevante": () => new Response(pagina) },
    });
    assert.equal(await pesquisar(consulta, buscar), `Não encontrei nada confiável sobre ${consulta}`);
    assert.ok(!chamadas.some((c) => c.init?.method === "POST"));
  }
});

test("extrai main, article, parágrafos ou texto limpo e remove elementos auxiliares", async () => {
  const frase = "A fotossíntese transforma a luz solar em energia química nas plantas.";
  for (const pagina of [
    `<p>Texto externo sobre fotossíntese que não deve ser selecionado.</p><main><p>${frase}</p></main>`,
    `<p>Texto externo sobre fotossíntese que não deve ser selecionado.</p><article><p>${frase}</p></article>`,
    `<div>Texto externo sobre fotossíntese que não deve ser selecionado.</div><p>${frase}</p>`,
    `<body>${frase}</body>`,
  ]) {
    const ruido = ["nav", "header", "footer", "aside", "form", "script", "style", "noscript", "svg"]
      .map((tag) => `<${tag}><p>Entrar Menu Cookies: fotossíntese. Todos os direitos reservados.</p></${tag}>`).join("");
    const { buscar, chamadas } = rede({ wiki: false, semOllama: true,
      html: '<a class="result__a" href="https://example.org/texto">Ciência</a>',
      paginas: { "https://example.org/texto": () => new Response(`${ruido}${pagina}`) },
    });
    assert.equal(await pesquisar(consulta, buscar), `${frase}\n\nFontes:\n- Ciência — https://example.org/texto`);
    const post = chamadas.find((c) => c.init?.method === "POST")!;
    const dados = JSON.parse(JSON.parse(String(post.init?.body)).messages[1].content);
    assert.equal(dados.fontes[0].trecho, frase);
  }
});

test("seleciona as cinco frases mais relevantes e limita o fallback a 300 caracteres", async () => {
  const longas = Array.from({ length: 6 }, (_, i) => `A fotossíntese ocorre nas plantas de tipo ${i}, ${"com energia solar ".repeat(15)}e produz energia química.`);
  const melhor = `A fotossíntese usa energia solar nas plantas, ${"com luz natural ".repeat(16)}e armazena energia química.`;
  const { buscar, chamadas } = rede({ wiki: false, semOllama: true,
    html: '<a class="result__a" href="https://example.org/frases">Ciência</a>',
    paginas: { "https://example.org/frases": () => new Response(`<main>${[...longas, melhor].map((f) => `<p>${f}</p>`).join("")}</main>`) },
  });
  const resposta = await pesquisar("fotossíntese energia solar armazena", buscar);
  const post = chamadas.find((c) => c.init?.method === "POST")!;
  const dados = JSON.parse(JSON.parse(String(post.init?.body)).messages[1].content);
  const selecionadas = dados.fontes[0].trecho.split("\n");
  assert.equal(selecionadas.length, 5);
  assert.equal(selecionadas[0], melhor);
  assert.ok(!selecionadas.includes(longas[5]));
  const curta = resposta.split("\n\nFontes:")[0];
  assert.match(curta, /^A fotossíntese usa energia solar/);
  assert.ok(curta.length <= 300);
  assert.match(curta, /\.$/);
});

test("cotação do dólar usa a API de câmbio e envia só o par de moedas", async () => {
  const urls: string[] = [];
  const buscar = (async (url: string) => { urls.push(url); return Response.json({ USDBRL: { bid: "5.4321", create_date: "2026-11-01 13:00:00" } }); }) as unknown as typeof fetch;
  const r = await pesquisar("qual é a cotação do dólar?", buscar);
  assert.match(r, /^Dólar: R\$\s5,43 \(2026-11-01 13:00:00\)/);
  assert.deepEqual(urls, ["https://economia.awesomeapi.com.br/json/last/USD-BRL"]);
});
