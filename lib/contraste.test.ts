import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { contarTexto } from "./rebranding.ts";

const css = readFileSync(new URL("../app/globals.css", import.meta.url), "utf8");
const root = css.match(/:root\s*\{([\s\S]*?)\}/)?.[1];
const dark = css.match(/@media\s*\(prefers-color-scheme:\s*dark\)\s*\{\s*:root\s*\{([\s\S]*?)\}\s*\}/)?.[1];
assert.ok(root, "bloco :root claro encontrado");
assert.ok(dark, "bloco dark encontrado");

function tokens(block: string) {
  return Object.fromEntries([...block.matchAll(/(--c-[\w-]+)\s*:\s*(#[\da-fA-F]{6})\s*;/g)].map((m) => [m[1].slice(4), m[2].toLowerCase()]));
}
const themes = { claro: tokens(root), noturno: tokens(dark) };
function luminance(hex: string) {
  const channels = hex.slice(1).match(/../g)!.map((v) => parseInt(v, 16) / 255).map((v) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}
function ratio(a: string, b: string) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

test("tokens existem nos dois temas e não há auto-referência no @theme", () => {
  const required = ["bg", "panel", "raised", "line", "fg", "ink", "muted", "up", "down", "accent", "on-accent", ...Array.from({ length: 10 }, (_, i) => `g${i + 1}`)];
  for (const [theme, values] of Object.entries(themes)) {
    for (const name of required) assert.ok(values[name], `${name} ausente no tema ${theme}`);
    assert.equal(new Set(Array.from({ length: 10 }, (_, i) => values[`g${i + 1}`])).size, 10, `paleta do grafo distinta em ${theme}`);
  }
  assert.doesNotMatch(css.match(/@theme inline\s*\{([\s\S]*?)\}/)?.[1] ?? "", /--color-([\w-]+)\s*:\s*var\(--color-\1\)/);
});

test("pares de texto e elementos gráficos mantêm contraste nos dois temas", () => {
  for (const [theme, c] of Object.entries(themes)) {
    for (const foreground of ["muted", "ink", "fg", "up", "down"]) {
      for (const background of ["bg", "panel", "raised"]) {
        if (foreground === "fg" && background === "raised") continue;
        assert.ok(ratio(c[foreground], c[background]) >= 4.5, `${foreground} sobre ${background} abaixo de 4,5:1 em ${theme}: ${ratio(c[foreground], c[background]).toFixed(2)}`);
      }
    }
    for (const background of ["bg", "panel", "raised"]) {
      assert.ok(ratio(c.accent, c[background]) >= 3, `accent sobre ${background} abaixo de 3:1 em ${theme}`);
      assert.ok(ratio(c.up, c[background]) >= 4.5, `up sobre ${background} abaixo de 4,5:1 em ${theme}`);
      assert.ok(ratio(c.down, c[background]) >= 4.5, `down sobre ${background} abaixo de 4,5:1 em ${theme}`);
    }
    assert.ok(ratio(c.accent, c.bg) >= 4.5, `accent como texto sobre bg em ${theme}`);
    assert.ok(ratio(c["on-accent"], c.accent) >= 4.5, `on-accent sobre accent em ${theme}`);
  }
});

test("arquivos visuais do escopo não contêm cores hex", () => {
  for (const file of ["../components/Charts.tsx", "../components/Nav.tsx", "../components/ui.tsx", "../components/Graph.tsx"]) {
    assert.doesNotMatch(readFileSync(new URL(file, import.meta.url), "utf8"), /#[0-9a-fA-F]{3,8}\b/, `${file} contém hex`);
  }
});

test("Donut mantém oito cores temáticas e uma nona fatia diferente por opacidade", () => {
  const charts = readFileSync(new URL("../components/Charts.tsx", import.meta.url), "utf8");
  const list = charts.match(/const FATIAS\s*=\s*\[([^\]]+)\]/)?.[1];
  assert.ok(list, "lista FATIAS encontrada");
  const colors = [...list.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  assert.ok(colors.length >= 8);
  assert.ok(colors.every((c) => !/raised|line/.test(c)));
  assert.notEqual(`${colors[0]}|1`, `${colors[8 % colors.length]}|0.65`);
  assert.match(charts, /fillOpacity=\{i < FATIAS\.length \? 1 : 0\.65\}/);
});

test("Obsidiana escura compartilha fundo, texto e ciano com o desktop", () => {
  const desktop = readFileSync(new URL("../desktop/telas/obsidiana.css", import.meta.url), "utf8");
  for (const [web, name] of [["bg", "fundo"], ["fg", "texto"], ["accent", "ciano"]]) {
    const value = desktop.match(new RegExp(`--${name}\\s*:\\s*(#[\\da-fA-F]{6})\\s*;`))?.[1];
    assert.ok(value, `--${name} encontrado no desktop`);
    assert.equal(themes.noturno[web], value.toLowerCase(), `${web} alinhado a --${name}`);
  }
});

test("Obsidiana mantém o contorno dos controles a 3:1 sobre fundo e painel", () => {
  for (const [theme, c] of Object.entries(themes)) {
    // Separadores usam line; campos e botões secundários usam muted.
    for (const background of ["bg", "panel"]) {
      assert.ok(ratio(c.muted, c[background]) >= 3, `contorno muted sobre ${background} em ${theme}`);
    }
  }
});

test("Obsidiana permite accent como texto sobre painel a 4,5:1", () => {
  for (const [theme, c] of Object.entries(themes)) {
    assert.ok(ratio(c.accent, c.panel) >= 4.5, `accent sobre panel em ${theme}: ${ratio(c.accent, c.panel).toFixed(2)}`);
  }
});

test("Obsidiana não usa terracota como accent em nenhum tema", () => {
  for (const [theme, c] of Object.entries(themes)) {
    const [r, g, b] = c.accent.slice(1).match(/../g)!.map((v) => parseInt(v, 16) / 255);
    const max = Math.max(r, g, b);
    const delta = max - Math.min(r, g, b);
    assert.ok(delta > 0, `accent cromático em ${theme}`);
    const hue = ((max === r ? (g - b) / delta : max === g ? (b - r) / delta + 2 : (r - g) / delta + 4) * 60 + 360) % 360;
    assert.ok(hue < 10 || hue > 45, `accent fora de 10°–45° em ${theme}: ${hue.toFixed(1)}°`);
  }
});

test("Obsidiana usa pilha Apple sem fontes baixadas", () => {
  for (const name of ["sans", "display"]) {
    const stack = css.match(new RegExp(`--font-${name}\\s*:\\s*([^;]+);`))?.[1] ?? "";
    assert.match(stack, /-apple-system/);
    assert.match(stack, /BlinkMacSystemFont/);
    assert.match(stack, /["']SF Pro Text["']/);
    assert.match(stack, /\bInter\b/);
    assert.match(stack, /system-ui/);
  }
  assert.doesNotMatch(css, /Fraunces|Instrument|Space Grotesk|font-fraunces|font-instrument/i);
  const layout = readFileSync(new URL("../app/layout.tsx", import.meta.url), "utf8");
  assert.doesNotMatch(layout, /next\/font\/google/);
});

test("Obsidiana declara a escala de espaçamento 4/8/12/16/24/32", () => {
  for (const [i, px] of [4, 8, 12, 16, 24, 32].entries()) {
    const value = css.match(new RegExp(`--space-${i + 1}\\s*:\\s*([\\d.]+)(px|rem)\\s*;`));
    assert.ok(value, `--space-${i + 1} declarado em px ou rem`);
    assert.equal(Number(value[1]) * (value[2] === "rem" ? 16 : 1), px);
  }
});

test("Obsidiana mantém as dez cores do grafo a 3:1 sobre o fundo", () => {
  for (const [theme, c] of Object.entries(themes)) {
    for (let i = 1; i <= 10; i++) {
      assert.ok(ratio(c[`g${i}`], c.bg) >= 3, `g${i} sobre bg em ${theme}: ${ratio(c[`g${i}`], c.bg).toFixed(2)}`);
    }
  }
});

test("Hoje e seus componentes usam apenas tokens e tipografia Obsidiana", () => {
  for (const file of ["../app/page.tsx", "../components/Habits.tsx", "../components/Pausa.tsx", "../components/Music.tsx"]) {
    const source = readFileSync(new URL(file, import.meta.url), "utf8");
    assert.doesNotMatch(source, /#[0-9a-f]{3,8}\b|serif|Grotesk|orange|amber|text-\[/i, file);
  }
});

test("Hoje mantém um único destaque e só identifica atraso quando há tarefas atrasadas", () => {
  const page = readFileSync(new URL("../app/page.tsx", import.meta.url), "utf8");
  assert.equal((page.match(/\bcard-hero\b/g) ?? []).length, 1);
  assert.match(page, /className="container-leitura/);
  assert.match(page, /urgent\.some\([\s\S]*?data-estado="atrasado">Atrasado/);
  assert.match(page, /className="lista-agrupada"/);
});

test("player usa material com fallback opaco, progresso acessível e movimento opcional", () => {
  const music = readFileSync(new URL("../components/Music.tsx", import.meta.url), "utf8");
  assert.match(music, /material-backdrop/);
  assert.match(music, /motion-reduce:/);
  assert.match(music, /<progress[^>]*className="progresso"[^>]*value=\{progress\}[^>]*max=[^>]*aria-label=/);
  assert.match(music, /role="alert"/);
  assert.match(css, /\.material-backdrop\s*\{\s*background:\s*var\(--c-panel\)/);
  assert.match(css, /@supports[^\{]*backdrop-filter/);
  assert.match(css, /prefers-reduced-motion:\s*reduce[\s\S]*?\.music-flutuante[^}]*animation:\s*none\s*!important;\s*transition:\s*none\s*!important/);
});

test("vidro do player preserva AA mesmo sobre os extremos de luminosidade", () => {
  const opacity = Number(css.match(/color-mix\(in srgb, var\(--c-panel\) (\d+)%/)?.[1]) / 100;
  assert.ok(opacity > 0 && opacity < 1, "opacidade semântica do material encontrada");
  for (const [theme, c] of Object.entries(themes)) {
    for (const behind of [0, 255]) {
      const background = `#${c.panel.slice(1).match(/../g)!.map((channel) =>
        Math.round(parseInt(channel, 16) * opacity + behind * (1 - opacity)).toString(16).padStart(2, "0")
      ).join("")}`;
      for (const foreground of ["fg", "ink", "muted", "accent"]) {
        assert.ok(ratio(c[foreground], background) >= 4.5, `${foreground} sobre vidro em ${theme}, fundo ${behind}`);
      }
    }
  }
});

test("Pausa mantém vídeo proporcional, expansão acessível e Marcador compartilhado", () => {
  const pausa = readFileSync(new URL("../components/Pausa.tsx", import.meta.url), "utf8");
  assert.match(pausa, /aspect-video/);
  assert.match(pausa, /aria-expanded=\{open\}/);
  assert.match(pausa, /aria-controls=\{videoId\}/);
  assert.match(pausa, /duration-200 motion-reduce:transition-none/);
  assert.match(pausa, /<Marcador type="submit" done=\{done\} disabled=\{locked\}/);
});

test("fallbacks de Hoje preservam geometria, status e recuperação sem vermelho", () => {
  const loading = readFileSync(new URL("../app/loading.tsx", import.meta.url), "utf8");
  const error = readFileSync(new URL("../app/error.tsx", import.meta.url), "utf8");
  assert.match(loading, /aria-busy="true"/);
  assert.match(loading, /role="status"/);
  assert.match(loading, /card-hero/);
  assert.match(loading, /lista-agrupada/);
  assert.match(error, /role="alert"/);
  assert.match(error, /btn-secondary/);
  assert.doesNotMatch(error, /\b(?:down|red)\b/);
});

test("Tarefas e seus componentes usam apenas tokens e tipografia Obsidiana", () => {
  for (const file of ["../app/tarefas/page.tsx", "../components/Calendar.tsx", "../components/CalendarioMes.tsx", "../components/DragSlot.tsx", "../components/EventDialog.tsx", "../components/ApagarTarefa.tsx"]) {
    const source = readFileSync(new URL(file, import.meta.url), "utf8");
    assert.doesNotMatch(source, /#[0-9a-f]{3,8}\b|serif|Grotesk|orange|amber|text-\[/i, file);
    assert.doesNotMatch(source, /rounded-(?:md|lg|xl)\b|backdrop:bg-black/, file);
  }
});

test("Tarefas agrupa vistas e listas com uma única ação primária", () => {
  const page = readFileSync(new URL("../app/tarefas/page.tsx", import.meta.url), "utf8");
  assert.match(page, /className="segmentado"/);
  assert.match(page, /<Link[^>]*aria-current=\{vista === v \? "page" : undefined\}[^>]*className="chip"/);
  assert.ok((page.match(/className="(?:card )?lista-agrupada/g) ?? []).length > 1);
  assert.match(page, /<Linha as="li">/);
  assert.equal((page.match(/\bbtn-primary\b/g) ?? []).length, 1);
  assert.match(page, /<summary[^>]*btn-primary[^>]*>\+ Nova tarefa<\/summary>/);
  assert.match(page, /<form action=\{addTask\} className="card /);
  assert.match(page, /className="btn-secondary">Adicionar/);
  assert.match(page, /className="btn-secondary">Sincronizar Google/);
  assert.match(page, /Nada aberto[\s\S]*href="#nova-tarefa"[^>]*>Nova tarefa/);
});

test("Tarefas reserva vermelho para atraso com texto e mantém erros do Google neutros", () => {
  const page = readFileSync(new URL("../app/tarefas/page.tsx", import.meta.url), "utf8");
  const calendar = readFileSync(new URL("../components/Calendar.tsx", import.meta.url), "utf8");
  for (const source of [page, calendar]) {
    for (const line of source.split("\n").filter((line) => line.includes("text-down"))) {
      assert.match(line, /Atrasad/);
      assert.match(line, /data-estado="atrasado"/);
    }
    assert.match(source, /data-estado="atrasado">Atrasado/);
  }
  assert.match(page, /late && info\.mostraCirculo && !t\.done && <span[^>]*data-estado="atrasado"/);
  assert.match(calendar, /const late = info\.mostraCirculo && !t\.done && t\.due! < now/);
  const google = page.slice(page.indexOf("function GoogleBar()"), page.indexOf("// Atrasadas (na Semana)"));
  assert.doesNotMatch(google, /text-down/);
  assert.match(google, /role=\{g\.error \? "alert" : undefined\}/);
  assert.match(google, /href="\/api\/google" className="btn-secondary[^\"]*">Reconectar/);
  for (const file of ["../components/EventDialog.tsx", "../components/DragSlot.tsx", "../components/ApagarTarefa.tsx"]) {
    assert.doesNotMatch(readFileSync(new URL(file, import.meta.url), "utf8"), /(?:text|ring)-down/);
  }
});

test("Tarefas anuncia carregamento e oculta o esqueleto das tecnologias assistivas", () => {
  const loading = readFileSync(new URL("../app/tarefas/loading.tsx", import.meta.url), "utf8");
  assert.match(loading, /aria-busy="true"/);
  assert.match(loading, /role="status"[^>]*>Carregando tarefas…/);
  assert.match(loading, /aria-hidden="true" className="skel /);
  assert.match(loading, /aria-hidden="true" className="card /);
});

test("Tarefas preserva os campos das actions e o Check compartilhado", () => {
  const page = readFileSync(new URL("../app/tarefas/page.tsx", import.meta.url), "utf8");
  const calendar = readFileSync(new URL("../components/Calendar.tsx", import.meta.url), "utf8");
  const form = page.slice(page.indexOf("<form action={addTask}"), page.indexOf("</form>"));
  for (const name of ["title", "due", "time", "course"]) assert.match(form, new RegExp(`name="${name}"`));
  for (const source of [page, calendar]) {
    assert.match(source, /<form action=\{setDone\}/);
    assert.match(source, /name="file" value=\{t\.file\}/);
    assert.match(source, /name="done" value=\{t\.done \? "0" : "1"\}/);
    assert.match(source, /<Marcador type="submit" done=\{t\.done\} aria-label=\{t\.done \? `Reabrir \$\{t\.name\}` : `Concluir \$\{t\.name\}`\}/);
  }
  assert.match(calendar, /export function Check\(\{ t \}: \{ t: Task \}\)/);
  const remove = readFileSync(new URL("../components/ApagarTarefa.tsx", import.meta.url), "utf8");
  assert.match(remove, /aria-label=\{`Apagar \$\{name\}`\}/);
  assert.match(remove, /className="btn-ghost/);
});

const lerSaude = (arquivo: string) => readFileSync(new URL(`../${arquivo}`, import.meta.url), "utf8");

test("Saúde e Mercado usam apenas tokens e tipografia Obsidiana", () => {
  for (const arquivo of ["app/saude/page.tsx", "app/saude/loading.tsx", "app/saude/error.tsx", "app/mercado/page.tsx", "components/Logbook.tsx"]) {
    const source = lerSaude(arquivo);
    const contagem = contarTexto(arquivo, source);
    for (const metrica of ["hex", "bgInkBotao", "fontMono", "textoPequeno", "roundedBorder"] as const) {
      assert.equal(contagem[metrica], 0, `${arquivo}: ${metrica}`);
    }
    assert.doesNotMatch(source, /bg-ink|font-mono|outline-none|serif|Grotesk|orange|amber/i, arquivo);
  }
});

test("Saúde agrupa blocos e mantém uma ação primária", () => {
  const page = lerSaude("app/saude/page.tsx");
  const cards = page.match(/<Card\b|className="[^"\n]*\bcard\b/g) ?? [];
  assert.ok(cards.length >= 4, "blocos usam Card ou .card");
  assert.ok((page.match(/\bbtn-primary\b/g) ?? []).length <= 1);
  assert.match(page, /<details\b/);
  assert.match(page, /container-leitura/);
  assert.doesNotMatch(page, /border-t border-line pt-4/);
  assert.match(page, /<Hero[^>]*>\{kgText\(lastKg\.kg\)\}/);
  assert.match(page, /Meta: \{kgText\(GOAL_KG\)\}/);
  assert.match(page, /<Linha><Link href="\/mercado" className="hit [^"]*min-h-\[var\(--hit\)\]/);
  assert.match(lerSaude("app/mercado/page.tsx"), /<ul className="card lista-agrupada"/);
});

test("Saúde anuncia carregamento", () => {
  const loading = lerSaude("app/saude/loading.tsx");
  assert.match(loading, /aria-busy="true"/);
  assert.match(loading, /role="status"[^>]*>Carregando Saúde…/);
  assert.match(loading, /aria-hidden="true" className="skel /);
  assert.match(loading, /<Card\b/);
});

test("Saúde recupera erro sem vermelho", () => {
  const error = lerSaude("app/saude/error.tsx");
  assert.match(error, /^"use client"/);
  assert.match(error, /<Card\b/);
  assert.match(error, /role="alert"/);
  assert.match(error, /className="btn-secondary" onClick=\{\(\) => reset\(\)\}/);
  assert.match(error, /Tentar de novo/);
  assert.doesNotMatch(error, /text-down|red/);
  assert.doesNotMatch(lerSaude("components/Logbook.tsx"), /text-down/);
});

test("Saúde mantém campos e actions", () => {
  const page = lerSaude("app/saude/page.tsx");
  assert.match(page, /import \{ setWeight \} from "\.\/actions"/);
  const weight = page.match(/<form action=\{setWeight\}[\s\S]*?<\/form>/)?.[0] ?? "";
  assert.match(weight, /name="date" value=\{now\}/);
  assert.match(weight, /name="kg" inputMode="decimal"/);
  assert.match(weight, /className="btn-primary">Salvar/);
  const mercado = lerSaude("app/mercado/page.tsx");
  assert.match(mercado, /import \{ addToList, clearBought, toggleBought \} from "\.\/actions"/);
  for (const action of ["addToList", "clearBought", "toggleBought"]) {
    assert.match(mercado, new RegExp(`<form action=\\{${action}\\}`));
  }
  for (const name of ["text", "section", "line"]) assert.match(mercado, new RegExp(`name="${name}"`));
  assert.match(mercado, /className="btn-secondary">Limpar comprados/);
});

test("Relógio sem dados mostra estado vazio", () => {
  const page = lerSaude("app/saude/page.tsx");
  const inicio = page.indexOf("if (!any) return (");
  const fim = page.indexOf("const stages =", inicio);
  assert.ok(inicio >= 0 && fim > inicio, "ramo sem dados encontrado");
  const vazio = page.slice(inicio, fim);
  assert.match(vazio, /<h2 className="section">Relógio/);
  assert.match(vazio, /Sem dados do relógio ainda/);
  assert.match(vazio, /Configure o app HC Webhook no celular/);
  assert.match(vazio, /text-muted/);
});

const arquivosTrabalho = ["app/trabalho/page.tsx", "components/Trabalho.tsx", "app/trabalho/loading.tsx", "app/trabalho/error.tsx"];
const lerTrabalho = (arquivo: string) => readFileSync(new URL(`../${arquivo}`, import.meta.url), "utf8");

test("Trabalho e seus componentes usam apenas tokens e tipografia Obsidiana", () => {
  for (const arquivo of arquivosTrabalho) {
    const source = lerTrabalho(arquivo);
    assert.doesNotMatch(source, /#[0-9a-f]{3,8}\b|bg-ink|text-\[|font-serif|Grotesk|orange|terracota/i, arquivo);
    assert.equal(contarTexto(arquivo, source).roundedBorder, 0, arquivo);
  }
});

test("Trabalho agrupa listas e mantém uma ação primária", () => {
  const page = lerTrabalho("app/trabalho/page.tsx");
  assert.match(page, /import \{[^}]*\bCard\b[^}]*\bLinha\b[^}]*\} from "@\/components\/ui"/);
  assert.equal(arquivosTrabalho.reduce((total, arquivo) => total + (lerTrabalho(arquivo).match(/\bbtn-primary\b/g) ?? []).length, 0), 1);
  assert.match(page, /<fieldset[^>]*className="segmentado\b/);
  assert.match(page, /className="chip [^"]*has-\[:checked\]:bg-accent[^"]*has-\[:focus-visible\]:outline-accent/);
  assert.match(page, /aria-current=\{isToday \? "date" : undefined\}/);
  assert.match(page, /space-y-8/);
  assert.ok((page.match(/<Card className="lista-agrupada/g) ?? []).length >= 4);
  assert.doesNotMatch(page, /className="card"|border-t border-line pt-4|\btruncate\b/);
});

test("Trabalho só sinaliza atraso com texto", () => {
  const page = lerTrabalho("app/trabalho/page.tsx");
  const prazo = page.match(/\{t\.due && <div[\s\S]*?<\/div>\}/)?.[0] ?? "";
  assert.match(prazo, /!ehProva\(t\) && !t\.done && t\.due < now \? "text-down"/);
  assert.match(prazo, /!ehProva\(t\) && !t\.done && t\.due < now && <span className="selo" data-estado="atrasado">Atrasado/);
  assert.equal((page.match(/\btext-down\b/g) ?? []).length, 1);
  assert.match(page, /className="selo">Prova/);
  for (const arquivo of arquivosTrabalho.slice(1)) assert.doesNotMatch(lerTrabalho(arquivo), /text-down|data-estado="atrasado"/);
});

test("Abas de referência acessíveis", () => {
  const reference = lerTrabalho("components/Trabalho.tsx");
  assert.match(reference, /segmentado/);
  assert.ok((/aria-selected/.test(reference) && /onKeyDown/.test(reference)) || /aria-pressed/.test(reference));
  assert.match(reference, /aria-pressed=\{tab === k\}/);
  assert.match(reference, /className="chip/);
  assert.doesNotMatch(reference, /role="tab(?:list)?"/);
  assert.match(reference, /<pre[^>]*tabIndex=\{0\}[^>]*overflow-auto[^>]*bg-raised[^>]*font-mono[^>]*>\{x\.sql\}<\/pre>/);
  assert.match(reference, /btn-ghost/);
});

test("Trabalho anuncia carregamento", () => {
  const loading = lerTrabalho("app/trabalho/loading.tsx");
  assert.match(loading, /<Title>Trabalho<\/Title>/);
  assert.match(loading, /aria-busy="true"/);
  assert.match(loading, /role="status"[^>]*>Carregando o trabalho…/);
  assert.match(loading, /aria-hidden="true" className="skel /);
  assert.match(loading, /<Card className="lista-agrupada"/);
});

test("Trabalho recupera erro sem vermelho", () => {
  const error = lerTrabalho("app/trabalho/error.tsx");
  assert.match(error, /^"use client"/);
  assert.match(error, /<Card\b/);
  assert.match(error, /role="alert"/);
  assert.match(error, /className="btn-secondary" onClick=\{\(\) => reset\(\)\}/);
  assert.match(error, /Tentar de novo/);
  assert.doesNotMatch(error, /text-down|red/);
});

test("Trabalho preserva campos das actions", () => {
  const page = lerTrabalho("app/trabalho/page.tsx");
  const campos: Record<string, string[]> = {
    addEntry: ['type="hidden" name="date" value={now}', 'name="kind" value={k}', 'name="text"', 'required maxLength={500}'],
    addQuery: ['name="title"', 'required maxLength={80}', 'name="note"', 'maxLength={300}', 'name="sql"', 'required rows={5} spellCheck={false}'],
    addTerm: ['name="term"', 'required maxLength={60}', 'name="meaning"', 'required maxLength={300}'],
    toggleItem: ['type="hidden" name="file" value={x.file}', 'type="hidden" name="line" value={x.line}', 'type="hidden" name="text" value={x.text}', '<Marcador'],
    addTask: ['type="hidden" name="area" value="trabalho"', 'name="title"', 'autoComplete="off" required', 'name="due" type="date"'],
    setDone: ['type="hidden" name="file" value={t.file}', 'type="hidden" name="done" value={t.done ? "0" : "1"}', '<Marcador type="submit" done={t.done}'],
  };
  for (const [action, esperados] of Object.entries(campos)) {
    const form = page.match(new RegExp(`<form action=\\{${action}\\}[\\s\\S]*?<\\/form>`))?.[0] ?? "";
    for (const esperado of esperados) assert.ok(form.includes(esperado), `${action} mantém ${esperado}`);
  }
  assert.match(page, /<input type="radio" name="kind" value=\{k\} defaultChecked=\{k === "fiz"\} className="sr-only"/);
});
