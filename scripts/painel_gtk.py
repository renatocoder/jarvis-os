#!/usr/bin/env python3
"""Painel nativo (GTK4, Vidro, só leitura), igual a docs/design-desktop/telas/painel.html: Flow, O que falta e
Sessões do Claude Code, atualizado a cada 10 s. Reserva de terminal: painel.py. Dados: painel_dados.py."""
import subprocess
import sys
import threading
import time
from pathlib import Path

RAIZ = Path(__file__).resolve().parent.parent
sys.path[:0] = [str(RAIZ / "voz"), str(RAIZ / "scripts")]

import gi  # noqa: E402

gi.require_version("Gtk", "4.0")
gi.require_version("Gdk", "4.0")
gi.require_version("Graphene", "1.0")
from gi.repository import Gdk, GLib, Graphene, Gtk  # noqa: E402

import painel_dados as dados  # noqa: E402
from janela import Cantos, rgba  # noqa: E402  (cantoneiras HUD e cor da voz)

CSS = b"""
window.jarvis { background-color: #04070C; background-image:
  radial-gradient(ellipse 900px 600px at 55% 30%, rgba(60,140,220,0.16), transparent 70%),
  radial-gradient(ellipse 520px 380px at 50% 46%, rgba(60,215,255,0.10), transparent 70%),
  radial-gradient(ellipse 600px 460px at 0% 100%, rgba(40,90,180,0.16), transparent 70%),
  radial-gradient(ellipse 500px 380px at 100% 0%, rgba(60,215,255,0.08), transparent 70%);
  color: #F2F2F0; font-family: "Space Grotesk", sans-serif; font-feature-settings: "tnum"; }
.topo { min-height: 56px; padding: 0 16px 0 20px; border-bottom: 1px solid rgba(255,255,255,0.08); background: rgba(255,255,255,0.03); }
.orbe { min-width: 26px; min-height: 26px; border-radius: 50%; background-image: radial-gradient(circle at 35% 30%, #fff, rgba(255,255,255,0.2) 45%, transparent 70%); box-shadow: 0 0 16px 2px rgba(255,255,255,0.4); }
.marca { font-size: 15px; font-weight: 600; letter-spacing: 0.32em; }
.cinza { font-size: 13px; color: #9A9C9F; }
.vidro { background-color: rgba(8, 17, 29, 0.80); background-image: linear-gradient(118deg, rgba(255,255,255,0.12), transparent 28%), linear-gradient(155deg, rgba(255,255,255,0.06), rgba(255,255,255,0.012) 45%, rgba(60,215,255,0.035)); border: 1px solid rgba(160,230,255,0.16); border-radius: 20px; box-shadow: inset 0 1px 0 rgba(255,255,255,0.26), 0 24px 60px -30px rgba(0,0,0,0.55); padding: 20px; }
.nav { min-width: 72px; min-height: 58px; border-radius: 14px; padding: 0; background: transparent; border: 0; box-shadow: none; color: #9A9C9F; font-size: 12px; font-weight: 600; letter-spacing: 0.12em; }
.nav:hover { background: rgba(60,215,255,0.08); color: #F2F2F0; }
.nav.ativo { background: rgba(255,255,255,0.16); color: #F2F2F0; box-shadow: inset 0 0 0 1px rgba(255,255,255,0.35); }
.rot { font-size: 14px; font-weight: 700; letter-spacing: 0.24em; color: #C8C9CB; }
.losango { color: #3CD7FF; font-size: 11px; text-shadow: 0 0 8px #3CD7FF; }
.ponto { min-width: 8px; min-height: 8px; border-radius: 50%; background: #3CD7FF; box-shadow: 0 0 10px #3CD7FF; }
.tarefa { padding: 16px; border-radius: 14px; background: rgba(255,255,255,0.05); border: 1px solid rgba(60,215,255,0.28); }
.t-nome { font-size: 15px; }
.t-sub { font-size: 12px; color: #9A9C9F; }
.t-fase { font-size: 12px; color: #9CEBFF; }
.seg { min-height: 4px; border-radius: 4px; background: rgba(255,255,255,0.12); }
.seg.feito { background: #F2F2F0; }
.seg.agora { background: #3CD7FF; box-shadow: 0 0 8px #3CD7FF; }
.tag { font-size: 12px; font-weight: 600; padding: 4px 10px; border-radius: 99px; }
.tag.ativa, .tag.n-ativa { background: rgba(127,214,164,0.14); color: #BFF0D3; }
.tag.parada, .tag.n-parada { background: rgba(255,255,255,0.12); color: #C8C9CB; }
.tag.apagar, .tag.n-apagar { background: rgba(255,141,124,0.12); color: #FFB3A7; }
.cab-ses { font-size: 12px; color: #9A9C9F; min-height: 32px; }
.ses { min-height: 46px; border-top: 1px solid rgba(255,255,255,0.07); font-size: 14px; }
.ses .dim { color: #C8C9CB; }
.falta { padding: 14px; border-radius: 14px; background: rgba(255,255,255,0.04); border: 1px solid rgba(255,255,255,0.10); }
.f-tit { font-size: 12px; font-weight: 600; color: #C8C9CB; }
.f-txt { font-size: 14px; }
.abrir { min-height: 44px; border-radius: 12px; border: 1px solid rgba(255,255,255,0.14); background: rgba(255,255,255,0.05); color: #F2F2F0; font-size: 14px; box-shadow: none; }
.abrir:hover { background: rgba(255,255,255,0.10); }
.fecha { min-width: 36px; min-height: 36px; border-radius: 10px; padding: 0; background: transparent; border: 0; box-shadow: none; color: #9A9C9F; }
scrolledwindow, scrolledwindow viewport { background: transparent; }
"""

NAV = (("CENTRAL", "view-app-grid-symbolic"), ("PAINEL", "utilities-terminal-symbolic"),
       ("ORQUESTRA", "applications-engineering-symbolic"), ("ROTINA", "preferences-system-time-symbolic"),
       ("VOZ", "audio-input-microphone-symbolic"))


def rot(txt, *cls, **kw):
    w = Gtk.Label(label=txt, xalign=0, **kw)
    for c in cls:
        w.add_css_class(c)
    return w


def caixa(vertical=True, spacing=0, *cls, **kw):
    b = Gtk.Box(orientation=Gtk.Orientation.VERTICAL if vertical else Gtk.Orientation.HORIZONTAL, spacing=spacing, **kw)
    for c in cls:
        b.add_css_class(c)
    return b


def vidro(filho, **kw):
    """Cartão de vidro com cantoneiras ciano (o ::after do HTML)."""
    sobre = Gtk.Overlay(**kw)
    filho.add_css_class("vidro")
    sobre.set_child(filho)
    sobre.add_overlay(Cantos())
    return sobre


def titulo(txt, extra=None):
    topo = caixa(False, 10)
    if extra == "ponto":
        topo.append(caixa(False, 0, "ponto", valign=Gtk.Align.CENTER))
    topo.append(rot("◆", "losango"))
    topo.append(rot(txt.upper(), "rot"))
    return topo


class Fundo(Gtk.Widget):
    """Grade de pontos ciano (24 px) por baixo e linhas de varredura (3 px) por cima: o fundo de engenharia do design."""

    def __init__(self, varredura):
        super().__init__(can_target=False, hexpand=True, vexpand=True)
        self.varredura = varredura

    def do_snapshot(self, snap):
        w, h = self.get_width(), self.get_height()
        if self.varredura:
            cor = rgba((1, 1, 1), 0.022)
            for y in range(0, h, 3):
                snap.append_color(cor, Graphene.Rect().init(0, y, w, 1))
        else:
            cor = rgba((0.235, 0.843, 1), 0.12)
            for y in range(0, h, 24):
                for x in range(0, w, 24):
                    snap.append_color(cor, Graphene.Rect().init(x, y, 1.4, 1.4))


class Painel(Gtk.ApplicationWindow):
    def __init__(self, app):
        super().__init__(application=app, default_width=1440, default_height=900, title="Jarvis · Painel")
        self.add_css_class("jarvis")
        self.set_titlebar(Gtk.Box())

        # cabeçalho
        self.hora = rot("", "cinza", hexpand=True, halign=Gtk.Align.END)
        fecha = Gtk.Button(icon_name="window-close-symbolic", tooltip_text="Fechar")
        fecha.add_css_class("fecha")
        fecha.connect("clicked", lambda *_: self.close())
        topo = caixa(False, 16, "topo", valign=Gtk.Align.START)
        topo.append(caixa(False, 0, "orbe", valign=Gtk.Align.CENTER))
        topo.append(rot("JARVIS", "marca"))
        topo.append(rot("/ Painel", "cinza"))
        topo.append(self.hora)
        topo.append(fecha)

        # menu lateral (só o Painel está ativo)
        menu = caixa(True, 4, halign=Gtk.Align.CENTER)
        for nome, icone in NAV:
            b = Gtk.Button(tooltip_text=nome.title())
            b.add_css_class("nav")
            if nome == "PAINEL":
                b.add_css_class("ativo")
            col = caixa(True, 6, halign=Gtk.Align.CENTER, valign=Gtk.Align.CENTER)
            col.append(Gtk.Image(icon_name=icone, pixel_size=20))
            col.append(Gtk.Label(label=nome))
            b.set_child(col)
            menu.append(b)
        nav = vidro(menu, valign=Gtk.Align.FILL)
        menu.set_margin_top(0)
        menu.get_parent().set_size_request(88, -1)
        menu.add_css_class("nav-vidro")

        # Flow
        self.n_flow = rot("", "cinza", hexpand=True, halign=Gtk.Align.END)
        self.cartoes = Gtk.FlowBox(selection_mode=Gtk.SelectionMode.NONE, min_children_per_line=2, max_children_per_line=2,
                                   column_spacing=12, row_spacing=12, homogeneous=True)
        cab = caixa(False, 0)
        cab.append(titulo("Flow rodando", "ponto"))
        cab.append(self.n_flow)
        flow = caixa(True, 14)
        flow.append(cab)
        flow.append(self.cartoes)

        # Sessões
        self.contagem = caixa(False, 10)
        cab = caixa(False, 12)
        cab.append(titulo("Sessões do Claude Code"))
        cab.append(rot("ativa < 15 min · apagar = parada há > 2 dias", "cinza", hexpand=True, halign=Gtk.Align.END))
        self.linhas = caixa(True, 0)
        tabela = caixa(True, 0)
        tabela.append(self.linha(("Estado", "Idade", "Tamanho", "Projeto", "Título"), "cab-ses"))
        tabela.append(self.linhas)
        rolar = Gtk.ScrolledWindow(vexpand=True, hscrollbar_policy=Gtk.PolicyType.NEVER, child=tabela)
        ses = caixa(True, 12)
        for w in (cab, self.contagem, rolar, rot("Só leitura: nada é apagado por aqui.", "cinza")):
            ses.append(w)

        # O que falta
        self.cab_falta = rot("", "cinza", margin_top=6)
        self.itens = caixa(True, 10, margin_top=14)
        abrir = Gtk.Button(label="Abrir HANDOFF.md", valign=Gtk.Align.END, vexpand=True)
        abrir.add_css_class("abrir")
        abrir.connect("clicked", lambda *_: subprocess.Popen(["xdg-open", str(RAIZ / "HANDOFF.md")]))
        falta = caixa(True, 0)
        falta.append(titulo("O que falta"))
        falta.append(self.cab_falta)
        falta.append(Gtk.ScrolledWindow(vexpand=True, hscrollbar_policy=Gtk.PolicyType.NEVER, child=self.itens))
        falta.append(abrir)

        esq = caixa(True, 16, hexpand=True)
        esq.append(vidro(flow))
        esq.append(vidro(ses, vexpand=True))
        dir_ = vidro(falta)
        dir_.set_size_request(420, -1)
        corpo = caixa(False, 16, margin_top=16, margin_bottom=16, margin_start=16, margin_end=16, vexpand=True)
        for w in (nav, esq, dir_):
            corpo.append(w)

        pagina = caixa(True, 0)
        pagina.append(topo)
        pagina.append(corpo)
        sobre = Gtk.Overlay(child=Fundo(False))
        sobre.add_overlay(pagina)
        sobre.add_overlay(Fundo(True))
        sobre.set_measure_overlay(pagina, True)
        self.set_child(Gtk.WindowHandle(child=sobre))  # arrastar move a janela
        tecla = Gtk.EventControllerKey()
        tecla.connect("key-pressed", lambda _c, k, *_: self.close() if k == Gdk.KEY_Escape else None)
        self.add_controller(tecla)
        self.atualiza()
        GLib.timeout_add_seconds(10, self.atualiza)

    @staticmethod
    def linha(cels, *cls):
        """Linha da tabela: colunas 96 · 64 · 72 · 150 · resto (como o grid do HTML)."""
        b = caixa(False, 12, *cls)
        for c, larg in zip(cels, (96, 64, 72, 150, -1)):
            if isinstance(c, str):
                c = rot(c, ellipsize=3, hexpand=larg < 0)
            c.set_size_request(larg, -1)
            b.append(c)
        return b

    def atualiza(self):
        def coleta():  # ver.sh e os .jsonl são lentos: fora da thread da interface
            GLib.idle_add(self.mostra, dados.flow_tarefas(), dados.falta(), dados.sessoes())
        threading.Thread(target=coleta, daemon=True).start()
        return True

    @staticmethod
    def limpa(c):
        while (f := c.get_first_child()):
            c.remove(f)

    def mostra(self, tarefas, falta, sessoes):
        self.hora.set_label(f"Atualizado às {time.strftime('%H:%M:%S')} · a cada 10 s")
        self.n_flow.set_label(f"{len(tarefas)} tarefa{'s' if len(tarefas) != 1 else ''}")
        self.cartoes.remove_all()
        for pedido, dev, ult, fase in tarefas:
            c = caixa(True, 0, "tarefa")
            c.append(rot(pedido[:60], "t-nome", ellipsize=3))
            c.append(rot(f"{dev} · nível —", "t-sub", margin_top=4, margin_bottom=12))
            barras = caixa(False, 4, homogeneous=True)
            for i in range(1, 5):
                barras.append(caixa(False, 0, "seg", "feito" if i < fase else "agora" if i == fase else "x"))
            c.append(barras)
            c.append(rot(f"fase {fase} de 4 · {dados.FASES_FLOW[fase - 1]}", "t-fase", margin_top=8))
            self.cartoes.append(c)
        if not tarefas:
            c = caixa(True, 0, "tarefa")
            c.append(rot("Nada rodando", "t-nome"))
            c.append(rot("o Flow está livre", "t-sub", margin_top=4))
            self.cartoes.append(c)

        cab, linhas = falta
        self.cab_falta.set_label(f"do HANDOFF.md · {cab}"[:60])
        self.limpa(self.itens)
        for l in linhas or ["Falta: (HANDOFF.md sem Falta/Próximo)"]:
            tit, _, txt = l.removeprefix("- ").partition(":")
            c = caixa(True, 4, "falta")
            c.append(rot(tit.strip(), "f-tit"))
            c.append(rot(txt.strip()[:320], "f-txt", wrap=True, max_width_chars=40))
            self.itens.append(c)

        self.limpa(self.contagem)
        n = {e: sum(1 for s in sessoes if s[0] == e) for e in ("ativa", "parada", "apagar")}
        for e, txt in (("ativa", f"{n['ativa']} ativas"), ("parada", f"{n['parada']} paradas"), ("apagar", f"{n['apagar']} podem ser apagadas")):
            self.contagem.append(rot(txt, "tag", "n-" + e))
        self.limpa(self.linhas)
        for estado, ida, mb, proj, tit, _ in sessoes:
            tag = caixa(False, 0, valign=Gtk.Align.CENTER)
            tag.append(rot(estado, "tag", estado, valign=Gtk.Align.CENTER))
            self.linhas.append(self.linha((tag,rot(ida, "dim"), rot(f"{mb:.1f} MB", "dim"), proj, tit), "ses"))
        return False


class App(Gtk.Application):
    def __init__(self):
        super().__init__(application_id="br.jarvis.Painel")
        self.win = None

    def do_activate(self):
        if self.win:
            self.win.present()
            return
        css = Gtk.CssProvider()
        css.connect("parsing-error", lambda _p, sec, err: print("CSS:", sec.get_start_location().lines, err, file=sys.stderr))
        css.load_from_data(CSS)
        Gtk.StyleContext.add_provider_for_display(Gdk.Display.get_default(), css, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION)
        self.win = Painel(self)
        self.win.present()


if __name__ == "__main__":
    sys.exit(App().run([sys.argv[0]]))
