"""Janela do Jarvis por voz: programa nativo (GTK4), sem navegador. Pop-up transparente e sem moldura, direção "Vidro".

Igual à tela Voz do painel (desktop/telas/voz.html): textos e regras vêm de logica.vista(), a lógica pura testada.
Lê a fase em /api/voz/estado e manda pausar/ouvir em /api/voz/comando (mesmos endpoints da janela de voz).
Instância única: o daemon chama `python3 janela.py` a cada "hey Jarvis"; se já está aberta, só reaparece.
Fecha sozinha depois de FECHA_EM s em espera com o microfone ativo. Esc fecha na hora; arrasta pelo cartão.
Roda no python do SISTEMA (/usr/bin/python3: tem gi; o .venv do daemon não tem).
Desenho: docs/design-desktop/DESIGN-DESKTOP.md (esfera branca de partículas, ciano só nos detalhes).
GTK4 não tem backdrop-filter: o vidro aqui é só transparência (sem desfoque do que está atrás).
"""
import json
import math
import sys
import threading
import time
import urllib.request
from pathlib import Path

import gi

gi.require_version("Gtk", "4.0")
gi.require_version("Gdk", "4.0")
gi.require_version("Graphene", "1.0")
gi.require_version("Gsk", "4.0")
from gi.repository import Gdk, GLib, Graphene, Gsk, Gtk  # noqa: E402

from logica import FASES_VOZ, cookie, daemon_ativo, deve_fechar, ler_env, plano_orbe, vista  # noqa: E402  (puro, sem numpy)

RAIZ = Path(__file__).resolve().parent.parent
ENV = ler_env((RAIZ / ".env.local").read_text())
URL = ENV.get("JARVIS_VOZ_URL", "http://127.0.0.1:3000")
FECHA_EM = 6.0  # segundos em espera até a janela sumir
CIANO, CIANO_CLARO, BRANCO = (0.235, 0.843, 1.0), "#9CEBFF", (1.0, 1.0, 1.0)  # #3CD7FF, #9CEBFF e branco
GIRO = {"espera": 0.25, "ouvindo": 0.5, "pensando": 1.4, "falando": 0.8}  # rad/s da esfera
CSS = b"""
window.jarvis { background: transparent; }
.cartao { background-color: rgba(4, 7, 12, 0.62); background-image: linear-gradient(155deg, rgba(255,255,255,0.06), rgba(255,255,255,0.012) 45%, rgba(60,215,255,0.035)); border: 1px solid rgba(160, 230, 255, 0.18); border-radius: 30px; padding: 16px 16px 18px; color: #F2F2F0; box-shadow: inset 0 1px 0 rgba(255,255,255,0.28), 0 24px 60px -26px rgba(0,0,0,0.55); }
.marca, .tag, .rodape { font-family: "JetBrains Mono", monospace; font-size: 11px; letter-spacing: 0.06em; color: #8E9196; }
.tag.ouvindo, .tag.falando { color: #C8C9CB; }
.tag.pensando { color: #9CEBFF; }
.fase { font-family: "Space Grotesk", sans-serif; font-size: 15px; font-weight: 700; letter-spacing: 0.24em; color: #F5F5F3; text-shadow: 0 0 12px rgba(60,215,255,0.6); }
.microfone { font-family: "Space Grotesk", sans-serif; font-size: 15px; color: #C8C9CB; }
.rot { font-family: "JetBrains Mono", monospace; font-size: 11px; letter-spacing: 0.06em; color: #8E9196; }
.ouvi { font-family: "Space Grotesk", sans-serif; font-size: 13px; color: #C8C9CB; }
.resposta { font-family: "Space Grotesk", sans-serif; font-size: 15px; color: #E8E8E6; }
.pausa, .ouvir { border-radius: 99px; min-width: 44px; min-height: 44px; padding: 0; box-shadow: none; color: #F2F2F0; background: rgba(255,255,255,0.08); border: 1px solid rgba(255,255,255,0.30); }
.pausa:hover, .ouvir:hover { background: rgba(255,255,255,0.16); }
.pausa:disabled, .ouvir:disabled { opacity: 0.4; }
"""
LADO = 220  # palco da esfera, px
reduz_movimento = False  # ponytail: não lê a preferência do sistema; ligar à gtk-enable-animations se importar


def chama(caminho: str, corpo: dict | None = None, timeout: int = 2):
    req = urllib.request.Request(URL + caminho, data=json.dumps(corpo).encode() if corpo is not None else None,
                                 method="POST" if corpo is not None else "GET",
                                 headers={"Content-Type": "application/json", "Origin": URL,
                                          "Cookie": "jarvis_auth=" + cookie(ENV["JARVIS_SESSION_SECRET"], int(time.time() * 1000))})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read())


def rgba(cor, alfa):
    c = Gdk.RGBA()
    c.red, c.green, c.blue, c.alpha = *cor, alfa
    return c


def disco(snap, cx, cy, w, h, raio, cor, alfa):
    """Retângulo arredondado (disco quando raio = metade) preenchido; Snapshot do GTK4, sem cairo."""
    caixa = Graphene.Rect().init(cx - w / 2, cy - h / 2, w, h)
    rr = Gsk.RoundedRect()
    tam = Graphene.Size().init(raio, raio)
    rr.init(caixa, tam, tam, tam, tam)
    snap.push_rounded_clip(rr)
    snap.append_color(rgba(cor, alfa), caixa)
    snap.pop()


class Orbe(Gtk.Widget):
    """Esfera de partículas brancas: a fase muda tamanho, densidade, ruído e brilho, nunca a cor. Anéis ciano em volta."""

    def __init__(self, janela):
        super().__init__(halign=Gtk.Align.CENTER)
        self.janela = janela
        self.set_size_request(LADO, LADO)
        self.giro = 0.0
        self.antes = time.time()
        self.nivel_suave = 0.0
        self.atual = {"raio": 62.0, "brilho": 0.0675, "arco": 30.0, "alfa": 0.15}  # suaviza a troca de fase (começa indisponível)
        marcas = Gtk.Snapshot()
        ticks = rgba(CIANO, 0.6)
        for i in range(60):
            marcas.save()
            marcas.rotate(i * 6)
            marcas.append_color(ticks, Graphene.Rect().init(-0.6, -LADO / 2, 1.2, 7))
            marcas.restore()
        self.marcas = marcas.to_node()
        self.arcos = {}

    def _arcos(self, arco):
        arco = int(arco)
        if arco not in self.arcos:
            snap = Gtk.Snapshot()
            for g in range(0, arco, 2):
                for lado in (0, 180):
                    r = math.radians(g + lado)
                    disco(snap, 96 * math.cos(r), 96 * math.sin(r), 2.4, 2.4, 1.2, CIANO, 1)
            self.arcos[arco] = snap.to_node()
        return self.arcos[arco]

    def do_snapshot(self, snap):
        j, t = self.janela, time.time()
        dt, self.antes = min(t - self.antes, 0.1), t
        fase = j.fase
        p = FASES_VOZ[fase]
        ruido, vel = p["ruido"], GIRO[fase] if j.disponivel else 0.0  # sem daemon a esfera para de girar
        alvo = {"raio": p["r"], "brilho": p["brilho"] if j.disponivel else p["brilho"] * 0.15, "arco": p["arco"],
                "alfa": p["forca"] if j.disponivel else 0.15}
        self.nivel_suave += (j.nivel - self.nivel_suave) * min(1.0, dt * 10)
        if reduz_movimento:
            pass
        elif fase == "ouvindo":  # cresce com o volume da sua voz
            alvo["raio"] *= 1 + 0.32 * self.nivel_suave
            ruido += 0.18 * self.nivel_suave
        elif fase == "falando":  # pulsa com a fala
            alvo["raio"] *= 1 + 0.05 * math.sin(t * 6.5) + 0.03 * math.sin(t * 17.1)
        elif fase == "pensando":  # respira devagar
            alvo["raio"] *= 1 + 0.03 * math.sin(t * 4)
        for k, v in alvo.items():
            self.atual[k] += (v - self.atual[k]) * min(1.0, dt * 8)
        a = self.atual
        if not reduz_movimento:
            self.giro += dt * vel
        snap.save()
        snap.translate(Graphene.Point().init(LADO / 2, LADO / 2))
        movimento = 0 if reduz_movimento or not j.disponivel else t  # indisponível: anéis parados, como no voz.html
        # anel de marcas (6 em 6 graus), gira devagar
        snap.save()
        snap.rotate(movimento * 12)
        snap.append_node(self.marcas)
        snap.restore()
        # dois arcos opostos, em sentido contrário
        snap.save()
        snap.rotate(-movimento * 20)
        snap.push_opacity(a["alfa"])
        snap.append_node(self._arcos(a["arco"]))
        snap.pop()
        snap.restore()
        # esfera
        for tipo, x, py, tam, op, halo in plano_orbe(fase, self.giro, a["raio"], a["brilho"], ruido):
            if halo:
                disco(snap, x, py, tam * 2.6, tam * 2.6, tam * 1.3, BRANCO, op * 0.12)
            if tipo == "quadrado":
                snap.append_color(rgba(BRANCO, op), Graphene.Rect().init(x - tam / 2, py - tam / 2, tam, tam))
            else:
                disco(snap, x, py, tam, tam, tam / 2, BRANCO, op)
        snap.restore()


class Cantos(Gtk.Widget):
    """Cantoneiras HUD: quatro L ciano nos cantos do cartão (braços de 20 px, 2 px)."""

    def __init__(self):
        super().__init__(can_target=False)

    def do_snapshot(self, snap):
        w, h, b, e = self.get_width(), self.get_height(), 20, 2
        cor = rgba(CIANO, 1)
        for x, y, dx, dy in ((0, 0, 1, 1), (w, 0, -1, 1), (0, h, 1, -1), (w, h, -1, -1)):
            snap.append_color(cor, Graphene.Rect().init(x if dx > 0 else x - b, y if dy > 0 else y - e, b, e))
            snap.append_color(cor, Graphene.Rect().init(x if dx > 0 else x - e, y if dy > 0 else y - b, e, b))


class Janela(Gtk.ApplicationWindow):
    def __init__(self, app):
        super().__init__(application=app, resizable=False, default_width=264, default_height=-1, title="Jarvis")
        self.add_css_class("jarvis")
        self.set_titlebar(Gtk.Box())  # barra vazia: sem ela o COSMIC desenha a dele
        self.fase, self.mudo, self.disponivel, self.enviando, self.espera_desde = "espera", False, False, False, time.time()
        self.nivel = 0.0
        caixa = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=10)
        caixa.add_css_class("cartao")
        caixa.set_size_request(264, -1)
        topo = Gtk.Box()
        marca = Gtk.Label(label="JARVIS // VOZ", xalign=0, hexpand=True)
        marca.add_css_class("marca")
        self.tag = Gtk.Label(label="INDISPONÍVEL", xalign=1)
        self.tag.set_css_classes(["tag", "espera"])
        topo.append(marca)
        topo.append(self.tag)
        self.orbe = Orbe(self)
        self.rotulo = Gtk.Label(label="EM ESPERA")
        self.rotulo.add_css_class("fase")
        self.microfone = Gtk.Label(label="Voz indisponível")
        self.microfone.add_css_class("microfone")
        self.pausar = Gtk.Button(icon_name="media-playback-pause-symbolic", tooltip_text="Pausar", sensitive=False)
        self.ouvir = Gtk.Button(icon_name="audio-input-microphone-symbolic", tooltip_text="Ouvir", sensitive=False)
        for b, acao, css in ((self.pausar, "pausar", "pausa"), (self.ouvir, "ouvir", "ouvir")):
            b.add_css_class(css)
            b.connect("clicked", lambda _b, a=acao: self.comando(a))
        botoes = Gtk.Box(spacing=8, halign=Gtk.Align.CENTER)
        botoes.append(self.pausar)
        botoes.append(self.ouvir)
        transcricao = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=4)
        self.ouvi = Gtk.Label(label="Nenhuma fala ouvida", xalign=0, wrap=True, max_width_chars=30)
        self.ouvi.add_css_class("ouvi")
        self.resposta = Gtk.Label(xalign=0, wrap=True, max_width_chars=30, natural_wrap_mode=Gtk.NaturalWrapMode.WORD)
        self.resposta.add_css_class("resposta")
        for nome, texto in (("Ouvi", self.ouvi), ("Resposta", self.resposta)):
            rot = Gtk.Label(label=nome, xalign=0)
            rot.add_css_class("rot")
            transcricao.append(rot)
            transcricao.append(texto)
        self.rodape = Gtk.Label(label="Sem estado atual da voz", xalign=0, wrap=True, max_width_chars=34)
        self.rodape.add_css_class("rodape")
        for w in (topo, self.orbe, self.rotulo, self.microfone, botoes, transcricao, self.rodape):
            caixa.append(w)
        sobre = Gtk.Overlay()
        sobre.set_child(caixa)
        sobre.add_overlay(Cantos())
        arrasto = Gtk.WindowHandle()  # arrastar o cartão move a janela
        arrasto.set_child(sobre)
        self.set_child(arrasto)
        tecla = Gtk.EventControllerKey()
        tecla.connect("key-pressed", lambda _c, k, *_: self.close() if k == Gdk.KEY_Escape else None)
        self.add_controller(tecla)
        self._fonte_quadro = GLib.timeout_add(33, self._quadro)
        self.connect("close-request", self._para_quadro)
        self.connect("unrealize", self._para_quadro)  # também remove a fonte se destruída diretamente
        GLib.timeout_add(200, self.pergunta)

    def _quadro(self):
        if self.get_mapped() and self.is_visible() and self.orbe.get_mapped():
            self.orbe.queue_draw()
        return True

    def _para_quadro(self, *_):
        if self._fonte_quadro is not None:
            GLib.source_remove(self._fonte_quadro)
            self._fonte_quadro = None
        return False

    def comando(self, acao: str):
        if not self.disponivel or self.enviando:
            return
        self.enviando = True
        for b in (self.pausar, self.ouvir):
            b.set_sensitive(False)

        def vai():
            self._tenta(lambda: chama("/api/voz/comando", {"acao": acao}))
            GLib.idle_add(self._enviado)
        threading.Thread(target=vai, daemon=True).start()

    def _enviado(self):
        self.enviando = False
        for b in (self.pausar, self.ouvir):
            b.set_sensitive(self.disponivel)

    @staticmethod
    def _tenta(f):
        try:
            return f()
        except Exception:
            return None

    def pergunta(self):
        def vai():
            e = self._tenta(lambda: chama("/api/voz/estado"))  # GET também diz ao daemon que a janela está viva
            if isinstance(e, dict):  # estado velho no Next não prova daemon vivo: systemctl, fora da thread do GTK
                e = {**e, "daemon": daemon_ativo()}
            GLib.idle_add(self.aplica, e)  # None = sem resposta: INDISPONÍVEL
        threading.Thread(target=vai, daemon=True).start()
        return True

    def aplica(self, e):
        v = vista(e)
        mudo = bool(isinstance(e, dict) and e.get("mudo")) and v["disponivel"]
        if (v["fase"], mudo) != (self.fase, self.mudo):
            self.espera_desde = time.time()  # o timer recomeça a cada troca de fase
        self.fase, self.mudo, self.disponivel, self.nivel = v["fase"], mudo, v["disponivel"], v["nivel"]
        self.tag.set_label(v["rotulo"])
        self.tag.set_css_classes(["tag", v["fase"]])
        self.rotulo.set_label(v["texto"].upper())  # text-transform: uppercase do voz.html
        self.microfone.set_label(v["microfone"])
        self.ouvi.set_label(v["ouvi"])
        self.resposta.set_label(v["resposta"])
        self.rodape.set_label(v["rodape"])
        for b in (self.pausar, self.ouvir):
            b.set_sensitive(v["disponivel"] and not self.enviando)
        if deve_fechar(self.fase, self.mudo, self.espera_desde, time.time(), FECHA_EM):
            self.close()


class App(Gtk.Application):
    def __init__(self):
        super().__init__(application_id="br.jarvis.Voz")
        self.win = None

    def do_activate(self):
        if self.win:  # segundo "hey Jarvis" com a janela aberta
            self.win.espera_desde = time.time()
            self.win.present()
            return
        css = Gtk.CssProvider()
        css.connect("parsing-error", lambda _p, sec, err: print("CSS:", sec.get_start_location().lines, err, file=sys.stderr))
        css.load_from_data(CSS)
        Gtk.StyleContext.add_provider_for_display(Gdk.Display.get_default(), css, Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION)
        self.win = Janela(self)
        self.win.present()


if __name__ == "__main__":
    sys.exit(App().run([sys.argv[0]]))
