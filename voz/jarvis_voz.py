"""Jarvis por voz: ouve o microfone do PC, ativa com "hey Jarvis", executa pelo servidor local e responde falando.

Roda como serviço de usuário (jarvis-voz.service). Áudio só em memória; só vai a 127.0.0.1 depois do gatilho.
Mudo: `touch ~/.cache/jarvis-voz-mudo` (apague para voltar) ou `systemctl --user stop jarvis-voz`.
"""
import json
import os
import re
import subprocess
import sys
import threading
import time
import urllib.request
import uuid
import wave
from pathlib import Path

import collections

import numpy as np

from comandos import comando_local, fala_data, fala_hora, fala_hora_em
from modulos import codigo as modulo_codigo, web as modulo_web, encontra as encontra_modulo
from logica import ECO_PROPRIO, Palmas, prob_fala, PARADA, PESSOAL, CODIGO, atalho_flow, Fim, fluxos_a_silenciar, ACAO, PEDIDO_ACAO, RESULT, VOCABULARIO, carrega_cuda, cookie, corrige_nome, frases, descarta, ler_env, limpa_fala, tira_chamada, tira_resultado

AQUI = Path(__file__).resolve().parent
RAIZ = AQUI.parent
ENV = {**ler_env((RAIZ / ".env.local").read_text()), **os.environ}
URL = ENV.get("JARVIS_VOZ_URL", "http://127.0.0.1:3000")
LIMIAR = float(ENV.get("JARVIS_VOZ_LIMIAR", "0.3"))
ENERGIA = float(ENV.get("JARVIS_VOZ_ENERGIA", "0.02"))  # rms (0-1) que conta como fala
MUDO = Path.home() / ".cache" / "jarvis-voz-mudo"
INTERROMPE = float(ENV.get("JARVIS_VOZ_INTERROMPE", "2.5"))  # múltiplo da ENERGIA que conta como você falando por cima dele
INTERROMPE_MIN = float(ENV.get("JARVIS_VOZ_INTERROMPE_MIN", "0.12"))  # rms mínimo para cortar a fala dele (eco do próprio alto-falante fica abaixo)
GANHO_WAKE = float(ENV.get("JARVIS_VOZ_GANHO", "3"))  # amplifica o áudio só para o detector do "hey Jarvis" (voz baixa)
DEBUG_AUDIO = ENV.get("JARVIS_VOZ_DEBUG_AUDIO") == "1"  # modo opcional de depuração (23/10/2026): guarda as frases em ~/.cache, 7 dias, só local
DEBUG_DIR = Path.home() / ".cache" / "jarvis-voz-debug"
BLOCO = 1280  # 80 ms a 16 kHz (o tamanho que o openWakeWord espera)
SILENCIO_CONVERSA = 5.0  # depois de uma resposta; mais que isso parece escuta infinita e capta conversa paralela


def saida() -> list[str]:
    """Onde ele fala, sem configurar nada: o mesmo aparelho do microfone (headset USB/Bluetooth); senão o padrão do sistema;
    HDMI e saída sem nada ligado nunca valem (era o motivo de não ouvir a resposta). JARVIS_VOZ_SAIDA força outro sink."""
    if ENV.get("JARVIS_VOZ_SAIDA"):
        return [f"--device={ENV['JARVIS_VOZ_SAIDA']}"]

    def pactl(*a):
        return subprocess.run(["pactl", *a], capture_output=True, text=True).stdout

    try:
        sinks = [l.split("\t")[1] for l in pactl("list", "short", "sinks").splitlines() if "\t" in l]
        sinks = [n for n in sinks if not n.endswith(".monitor") and "HDMI" not in n and "pro-output" not in n]
        for chave in ("usb", "bluez"):  # headset ligado: fala nele, mesmo que o padrão do sistema seja outro
            for n in sinks:
                if chave in n:
                    return [f"--device={n}"]
        padrao = pactl("get-default-sink").strip()
        if padrao in sinks:
            return []
        for n in sinks:  # padrão do sistema inútil (HDMI): alto-falante do notebook
            if "Speaker" in n:
                return [f"--device={n}"]
    except Exception:
        pass
    return []


def fonte() -> str:
    """Microfone: JARVIS_VOZ_FONTE força um; senão o USB (headset) se estiver ligado, senão o interno (Mic1).
    O padrão do sistema pode ser o Mic2 (entrada P2): sem nada espetado, ele só entrega silêncio."""
    if ENV.get("JARVIS_VOZ_FONTE"):
        return ENV["JARVIS_VOZ_FONTE"]
    try:
        nomes = [l.split("\t")[1] for l in subprocess.run(["pactl", "list", "short", "sources"], capture_output=True, text=True).stdout.splitlines() if "\t" in l]
        nomes = [n for n in nomes if n.startswith("alsa_input.") and not n.endswith(".monitor")]
        for chave in ("usb", "bluez", "Mic1"):
            for n in nomes:
                if chave in n:
                    return n
    except Exception:
        pass
    return ""


def limita_ganho(alvo: str):
    """Microfone acima de 100% satura (pico 1.000) e o Whisper entende outra coisa; trava em 70% sem mexer se já estiver menor."""
    try:
        v = subprocess.run(["pactl", "get-source-volume", alvo or "@DEFAULT_SOURCE@"], capture_output=True, text=True).stdout
        if (m := re.search(r"(\d+)%", v)) and int(m.group(1)) > 100:
            subprocess.run(["pactl", "set-source-volume", alvo or "@DEFAULT_SOURCE@", "70%"], check=False)
            log("ganho do microfone estava em", m.group(1) + "%, baixei para 70%")
    except Exception:
        pass


def abre_mic(alvo: str):
    limita_ganho(alvo)
    return subprocess.Popen(["pw-record", *(["--target", alvo] if alvo else []), "--rate", "16000", "--channels", "1", "--format", "s16", "-"],
                            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)


def rms_de(b: np.ndarray) -> float:
    return float(np.sqrt(np.mean((b.astype(np.float32) / 32768) ** 2)))


def log(*a):
    print(time.strftime("%H:%M:%S"), *a, file=sys.stderr, flush=True)


def musica(acao: str) -> str:
    """Spotify local via playerctl (instantâneo). Devolve o estado: 'Playing', 'Paused' ou '' se não há player."""
    try:
        r = subprocess.run(["playerctl", "-p", "spotify", acao], capture_output=True, text=True, timeout=3)
        return r.stdout.strip()
    except Exception:
        return ""


def players_tocando() -> list[str]:
    """Todo player MPRIS (Spotify, YouTube no navegador, mpv…) que está tocando agora."""
    try:
        nomes = subprocess.run(["playerctl", "-l"], capture_output=True, text=True, timeout=3).stdout.split()
        return [n for n in nomes if subprocess.run(["playerctl", "-p", n, "status"], capture_output=True, text=True, timeout=3).stdout.strip() == "Playing"]
    except Exception:
        return []


def pausa_players() -> list[str]:
    tocando = players_tocando()
    for n in tocando:
        subprocess.run(["playerctl", "-p", n, "pause"], capture_output=True, timeout=3, check=False)
    return tocando


def silencia_fluxos(mudo: bool = True, indices: list[int] | None = None) -> list[int]:
    """Muta o que ainda toca e não tem controle MPRIS (ex.: vídeo sem player). Devolve os índices mutados."""
    try:
        if indices is None:
            indices = fluxos_a_silenciar(subprocess.run(["pactl", "-f", "json", "list", "sink-inputs"], capture_output=True, text=True, timeout=3).stdout)
        for i in indices:
            subprocess.run(["pactl", "set-sink-input-mute", str(i), "1" if mudo else "0"], capture_output=True, timeout=3, check=False)
        return indices
    except Exception:
        return []


def avisa(texto: str, titulo: str = "Jarvis"):
    subprocess.run(["notify-send", "-t", "4000", "-a", "Jarvis", titulo, texto[:300]], check=False)


def post(caminho: str, corpo: bytes, tipo: str, timeout: int = 120) -> str:
    req = urllib.request.Request(URL + caminho, data=corpo, method="POST", headers={
        "Content-Type": tipo, "Origin": URL, "Cookie": "jarvis_auth=" + cookie(ENV["JARVIS_SESSION_SECRET"], int(time.time() * 1000))})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read().decode()


modulo_codigo.post = post
modulo_web.post = post


def post_stream(caminho: str, corpo: bytes, tipo: str, timeout: int = 180):
    """Como `post`, mas entrega o texto conforme chega."""
    req = urllib.request.Request(URL + caminho, data=corpo, method="POST", headers={
        "Content-Type": tipo, "Origin": URL, "Cookie": "jarvis_auth=" + cookie(ENV["JARVIS_SESSION_SECRET"], int(time.time() * 1000))})
    with urllib.request.urlopen(req, timeout=timeout) as r:
        while (b := r.read1(512)):
            yield b.decode(errors="ignore")


def estado(fase: str, **campos) -> bool:
    """Conta à janela de voz em que fase a voz está; devolve se a janela está aberta. Falha de rede nunca derruba a voz."""
    try:
        r = post("/api/voz/estado", json.dumps({"fase": fase, **campos}).encode(), "application/json", timeout=1)
        return bool(json.loads(r).get("vivo"))
    except Exception:
        return True  # sem saber, não abre outra janela


class Interrompido(Exception):
    """O botão da janela pediu pausa no meio de uma conversa."""


class Voz:
    def __init__(self):
        from openwakeword.model import Model
        from piper import PiperVoice
        m = AQUI / "modelos"
        self.wake = Model(wakeword_model_paths=[str(m / "hey_jarvis_v0.1.onnx")], melspec_onnx_model_path=str(m / "melspectrogram.onnx"),
                          embedding_onnx_model_path=str(m / "embedding_model.onnx"))
        self.abortar, self.gatilho = threading.Event(), threading.Event()  # botão da janela: pausar / ouvir agora
        self.tts = PiperVoice.load(str(m / ENV.get("JARVIS_VOZ_MODELO", "pt_BR-faber-medium.onnx")))
        self.stt = self.carrega_stt()
        self.palmas = Palmas(float(ENV.get("JARVIS_VOZ_PALMAS_PICO", "0.55")))
        try:  # VAD (Silero, já vem com o faster-whisper): fim de fala por voz e não por energia, que o ruído da sala enganava
            from faster_whisper.vad import get_vad_model
            self.vad = get_vad_model()
        except Exception as e:
            log("VAD indisponível, fim de fala por energia:", e)
            self.vad = None
        self.alvo = fonte()
        log("microfone:", self.alvo or "padrão do sistema")
        self.mic = abre_mic(self.alvo)
        self.historico: list[dict] = []
        self.confusos = 0
        self.mexeu_musica = False
        self.piso = 0.005  # ruído de fundo (rms), medido enquanto espera o gatilho
        self.aberta_em = 0.0
        self.pre: list[np.ndarray] = []  # áudio captado ao ser interrompido, vira o começo da próxima frase
        self.trava_fala = threading.RLock()
        self.trava_foco, self.foco, self.pausados, self.mudos, self.mexeu_musica = threading.Lock(), 0, [], [], False
        modulo_web.retorno = self.retorno_pesquisa

    @staticmethod
    def carrega_stt():
        """Whisper local na GPU (faster-whisper); sem VRAM ou sem a lib, devolve None e a voz usa o /api/transcribe."""
        try:
            carrega_cuda()
            from faster_whisper import WhisperModel
        except Exception as e:
            log("faster-whisper indisponível:", e)
            return None
        for nome in [ENV.get("JARVIS_VOZ_STT", "small")]:  # medium/turbo não cabem na GPU ao lado do qwen2.5:7b (testado em 23/10/2026)
            try:
                m = WhisperModel(nome, device="cuda", compute_type="int8_float16")
                log("transcrição local:", nome)
                return m
            except Exception as e:  # VRAM cheia (o Ollama ocupa a maior parte)
                log(f"{nome} não coube na GPU:", e)
        return None

    def janela(self):
        """Abre o pop-up nativo (janela.py, GTK4) a cada "hey Jarvis". Instância única: se já está aberto, só reaparece."""
        estado("ouvindo", mudo=False)
        subprocess.Popen(["/usr/bin/python3", str(AQUI / "janela.py")], cwd=AQUI, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)

    def bloco(self) -> np.ndarray:
        b = self.mic.stdout.read(BLOCO * 2)
        for _ in range(5):  # o pw-record morre quando o microfone muda ou o áudio reinicia: reabre em vez de derrubar o serviço
            if len(b) >= BLOCO * 2:
                break
            log("microfone fechou; reabrindo")
            try:
                self.mic.kill()
            except Exception:
                pass
            time.sleep(1)
            self.mic = abre_mic(self.alvo)
            b = self.mic.stdout.read(BLOCO * 2)
        if len(b) < BLOCO * 2:
            raise RuntimeError("microfone fechou")
        return np.frombuffer(b, dtype=np.int16)

    def descarta_audio(self):
        """Joga fora o que o microfone juntou enquanto falávamos (senão ele ouve a própria voz)."""
        os.set_blocking(self.mic.stdout.fileno(), False)
        try:
            while self.mic.stdout.read(65536):
                pass
        except (BlockingIOError, OSError):
            pass
        os.set_blocking(self.mic.stdout.fileno(), True)

    def fala(self, texto: str):
        """Fala o texto; se você falar por cima (~0,25 s), corta na hora e guarda o começo da sua fala em self.pre."""
        with self.trava_fala:
            return self._fala(texto)

    def foco_entra(self):
        """Música e qualquer outro áudio param enquanto o Jarvis ouve ou fala. Reentrante: conversa e aviso falado podem se sobrepor."""
        with self.trava_foco:
            self.foco += 1
            if self.foco == 1:
                self.mexeu_musica = False
                self.pausados = pausa_players()
                self.mudos = silencia_fluxos()

    def foco_sai(self):
        with self.trava_foco:
            self.foco = max(0, self.foco - 1)
            if self.foco:
                return
            silencia_fluxos(False, self.mudos)
            # volta de onde parou, a não ser que o pedido tenha sido sobre o Spotify (aí quem decide é o pedido)
            for n in self.pausados:
                if n == "spotify" and self.mexeu_musica:
                    continue
                subprocess.run(["playerctl", "-p", n, "play"], capture_output=True, timeout=3, check=False)
            self.pausados, self.mudos = [], []

    def retorno_pesquisa(self, texto: str):
        t = limpa_fala(texto)
        self.foco_entra()
        try:
            self.fala(t)
        finally:
            self.foco_sai()
            avisa(t, "Jarvis pesquisou")

    def _fala(self, texto: str):
        t = limpa_fala(texto)
        if not t:
            return False
        parar, acabou, captado = threading.Event(), threading.Event(), []

        def escuta():
            altos = 0
            while not (parar.is_set() or acabou.is_set()):
                b = self.bloco()
                captado.append(b)
                altos = altos + 1 if rms_de(b) >= max(ENERGIA * INTERROMPE, INTERROMPE_MIN) else 0  # o alto-falante do notebook entra no microfone
                if altos >= 3 or self.abortar.is_set():
                    parar.set()

        th = threading.Thread(target=escuta, daemon=True)
        th.start()
        p = subprocess.Popen(["paplay", *saida(), "--raw", "--rate=22050", "--format=s16le", "--channels=1"], stdin=subprocess.PIPE)
        try:
            for c in self.tts.synthesize(t):
                if parar.is_set():
                    break
                p.stdin.write(c.audio_int16_bytes)
        except BrokenPipeError:
            pass
        if parar.is_set():
            p.kill()
        else:
            p.stdin.close()
        p.wait()
        acabou.set()
        th.join()
        if parar.is_set():
            log("interrompido")
            self.pre = captado[-10:]  # inclui o começo da sua fala
        else:
            self.descarta_audio()
        return parar.is_set()

    def nivel(self, rms: float):
        """Manda o volume da sua voz (0-1) para as esferas, ~7x por segundo, sem travar a captura."""
        agora = time.time()
        self.pico_nivel = max(getattr(self, "pico_nivel", 0.0), rms)
        if agora - getattr(self, "nivel_em", 0.0) < 0.15:
            return
        valor, self.pico_nivel, self.nivel_em = min(1.0, self.pico_nivel / 0.12), 0.0, agora
        def envia():
            try:
                post("/api/voz/estado", json.dumps({"nivel": round(valor, 2)}).encode(), "application/json", timeout=1)
            except Exception:
                pass  # a esfera só perde um quadro
        threading.Thread(target=envia, daemon=True).start()

    def grava(self, espera_s: float) -> np.ndarray | None:
        """Grava uma frase; None se ninguém falou dentro de `espera_s`."""
        energia = min(ENERGIA, max(0.006, 3 * self.piso))
        fim, blocos = Fim(0.5 if self.vad else energia, espera_s=espera_s, silencio_s=0.9 if self.vad else 1.0, max_s=40.0), []
        recente = collections.deque(maxlen=8)  # 0,64 s para o VAD
        pend, self.pre = self.pre, []
        while True:
            if self.abortar.is_set():
                raise Interrompido
            b = pend.pop(0) if pend else self.bloco()
            self.nivel(rms_de(b))
            blocos.append(b)
            recente.append(b)
            estado = fim.bloco_rms(prob_fala(self.vad, list(recente)) if self.vad else rms_de(b))
            if estado == "nada":
                return None
            if estado == "fim":
                return np.concatenate(blocos)

    def guarda(self, pcm: np.ndarray):
        DEBUG_DIR.mkdir(parents=True, exist_ok=True)
        for f in DEBUG_DIR.glob("*.wav"):
            if time.time() - f.stat().st_mtime > 7 * 86400:
                f.unlink()
        with wave.open(str(DEBUG_DIR / f"{time.strftime('%Y%m%d-%H%M%S')}.wav"), "wb") as w:
            w.setnchannels(1)
            w.setsampwidth(2)
            w.setframerate(16000)
            w.writeframes(pcm.tobytes())

    def transcreve(self, pcm: np.ndarray) -> str:
        if DEBUG_AUDIO:
            self.guarda(pcm)
        x = pcm.astype(np.float32) / 32768
        pico = float(np.abs(x).max())
        if 0 < pico < 0.5:  # voz baixa: normaliza (até 15x)
            x = x * min(0.5 / pico, 15.0)
        log(f"nível: pico {pico:.3f}, piso {self.piso:.4f}")
        if self.stt:
            try:
                segs, _ = self.stt.transcribe(x, language="pt", beam_size=1, initial_prompt=VOCABULARIO, hotwords="Jarvis",
                                              vad_filter=True, condition_on_previous_text=False)
                return " ".join(g.text.strip() for g in segs).strip()
            except RuntimeError as e:  # GPU sem memória na hora: usa o Whisper do servidor
                log("transcrição local falhou, usando o servidor:", e)
        return json.loads(post("/api/transcribe", x.tobytes(), "application/octet-stream")).get("text", "").strip()

    def executa(self, pedido: str):
        """Gera as frases da resposta assim que ficam prontas, para falar sem esperar o fim."""
        if PESSOAL.search(pedido) and CODIGO.search(pedido):
            yield "Você quer primeiro a ação pessoal ou a alteração de código? Separe os dois pedidos."
            return
        modulo = encontra_modulo(pedido)
        if modulo is not None and modulo not in (modulo_codigo, modulo_web):
            fala = modulo.executa(pedido)
            if fala is not None:  # None: o módulo não tratou, segue para o chat
                yield fala
                return
        # "Que horas abre..." é pesquisa; não pode virar consulta da hora atual.
        local = None if modulo in (modulo_codigo, modulo_web) else comando_local(pedido)
        if local:
            for c in local:
                if c.get("local") == "hora_em":
                    yield fala_hora_em(c["tz"], c["nome"])
                    continue
                if c.get("local") == "fuso_desconhecido":
                    yield f"Não sei o fuso de {c['nome'].capitalize()}, diga o nome de uma cidade grande."
                    continue
                if c.get("local") in ("hora", "data"):
                    yield fala_hora() if c["local"] == "hora" else fala_data()
                    continue
                if c.get("local") == "fechar_janela":
                    subprocess.run(["pkill", "-f", "voz/janela.py"], check=False)
                    yield "Fechando."
                    continue
                r = json.loads(post("/api/voz/acao", json.dumps({"reqId": str(uuid.uuid4()), **c}).encode(), "application/json", timeout=60))
                log("local:", c["acao"], "->", r.get("msg"))
                yield r.get("msg") or "Feito."
            return
        if modulo is modulo_web or modulo_web.pergunta(pedido):
            # O retorno assíncrono espera a confirmação falada deste gerador.
            with self.trava_fala:
                yield modulo_web.executa(pedido)
            return
        req = str(uuid.uuid4())
        ultimas = self.historico[-6:]
        recebido = threading.Event()

        def avisa_demora():
            with self.trava_fala:
                if not recebido.is_set() and not self.abortar.is_set():
                    self.fala("Um momento, senhor.")

        aviso = threading.Timer(2.0, avisa_demora)
        aviso.daemon = True
        aviso.start()
        try:
            if atalho_flow(pedido):
                fala = modulo_codigo.executa(pedido, ultimas, req_id=req)
                if fala is not None:
                    recebido.set()
                    aviso.cancel()
                    yield fala
                    return
            msgs = [*ultimas, {"role": "user", "content": pedido}]
            bruto, visto, buf, seguradas = "", "", "", []
            for pedaco in post_stream("/api/chat", json.dumps({"reqId": req, "messages": msgs, "rapido": True, "voz": True}).encode(), "application/json"):
                if pedaco:
                    recebido.set()
                    aviso.cancel()
                bruto += pedaco
                texto = bruto.split(RESULT, 1)[0]
                buf, visto = buf + texto[len(visto):], texto
                if RESULT in bruto:
                    continue  # ferramenta rodou: vale só o resultado dela, dito ao fim
                prontas, buf = frases(buf)
                for f in prontas:
                    if ACAO.search(f):  # "feito" só depois de saber se a ferramenta rodou
                        seguradas.append(f)
                    else:
                        yield f
            if RESULT in bruto:
                yield tira_resultado(bruto)
            elif seguradas and PEDIDO_ACAO.search(pedido):
                log("recusei resposta sem execução:", seguradas)
                yield "Perdão, senhor, não executei nada. Poderia repetir o pedido?"
            else:
                yield from [*seguradas, buf.strip()] if buf.strip() else seguradas
        finally:
            recebido.set()
            aviso.cancel()
            aviso.join()

    def turno(self, pcm: np.ndarray) -> str:
        """Trata uma frase; devolve 'parar' se ele encerrou a conversa, senão 'segue'."""
        estado("pensando")
        texto = corrige_nome(self.transcreve(pcm))
        log("ouvi:", texto)
        if descarta(texto) or ECO_PROPRIO.search(texto):  # captou a própria voz (eco): nunca responde a si mesmo
            estado("ouvindo")
            return "segue"
        if PARADA.match(texto):
            avisa("Às ordens quando precisar, senhor.")
            self.fala("Às ordens quando precisar, senhor.")
            return "parar"
        pedido = tira_chamada(texto)
        if not pedido:
            return "segue"
        if re.search(r"m[uú]sica|spotify|\btoc[ae]r?\b|\bplay\b|pausa|volume|\bsom\b", pedido, re.I):
            self.mexeu_musica = True
        avisa(pedido, "Jarvis ouviu")
        estado("pensando", ouvi=pedido, resposta="")
        falado, gen = [], self.executa(pedido)
        try:
            for fr in gen:
                log("resposta:", fr)
                falado.append(fr)
                estado("falando", resposta=" ".join(falado))
                if self.fala(fr) or self.abortar.is_set():  # você falou por cima (ou pausou): para de gerar
                    break
        except Exception as e:  # servidor fora, Ollama travado…
            log("erro:", e)
            erro = "Perdão, senhor, não consegui concluir o pedido."
            falado.append(erro)
            self.fala(erro)
        finally:
            gen.close()
        resposta = " ".join(falado)
        self.confusos = self.confusos + 1 if "não compreendi" in resposta else 0
        estado("ouvindo", resposta=resposta)
        avisa(limpa_fala(resposta))
        self.historico = [*self.historico, {"role": "user", "content": pedido}, {"role": "assistant", "content": resposta}][-12:]
        if self.confusos >= 2:  # não entendeu duas vezes seguidas: para em vez de entrar em loop
            log("duas respostas 'não compreendi' seguidas: encerrei a conversa")
            self.confusos = 0
            return "parar"
        return "segue"

    def conversa(self):
        """Depois do gatilho: atende e continua ouvindo sem exigir "Jarvis" até "pode parar" ou 30 s calado."""
        primeira = True
        while not self.abortar.is_set():
            pcm = self.grava(6.0 if primeira else SILENCIO_CONVERSA)
            if pcm is None:
                if primeira:
                    self.fala("Pois não, senhor?")
                    primeira = False
                    continue
                return
            primeira = False
            if self.turno(pcm) == "parar":
                return

    def vigia(self):
        """Busca os comandos do botão da janela de voz (pausar / ouvir agora) e conta o estado de mudo."""
        while True:
            time.sleep(0.4)
            try:
                c = json.loads(post("/api/voz/comando", b'{"consumir":true}', "application/json", timeout=2)).get("comando")
            except Exception:
                continue
            if c == "pausar":
                MUDO.parent.mkdir(parents=True, exist_ok=True)
                MUDO.touch()
                self.abortar.set()
                log("pausado pelo botão")
                estado("espera", mudo=True)
            elif c == "ouvir":
                MUDO.unlink(missing_ok=True)
                self.gatilho.set()
                log("ouvir agora (botão)")

    def laco(self):
        MUDO.unlink(missing_ok=True)  # pausa do botão não sobrevive a reinício: ficava mudo sem ninguém saber
        log("pronto: diga 'hey Jarvis' (ou duas palmas)")
        estado("espera", mudo=MUDO.exists())
        threading.Thread(target=self.vigia, daemon=True).start()
        pico_wake, pico_rms, placar_em, fonte_em = 0.0, 0.0, time.time(), time.time()
        while True:
            if time.time() - fonte_em >= 15:  # headset plugado ou tirado: troca o microfone sem reiniciar o serviço
                fonte_em, novo = time.time(), fonte()
                if novo != self.alvo:
                    log("microfone:", novo or "padrão do sistema")
                    self.mic.kill()
                    self.alvo, self.mic = novo, abre_mic(novo)
            b = self.bloco()
            manual = self.gatilho.is_set()
            if manual:
                self.gatilho.clear()
                self.abortar.clear()
            elif MUDO.exists():
                continue
            elif self.abortar.is_set():
                self.abortar.clear()
            r = rms_de(b)
            if r < 3 * self.piso:  # só fundo: acompanha o piso devagar
                self.piso = 0.995 * self.piso + 0.005 * r
            score = max(self.wake.predict(np.clip(b.astype(np.float32) * GANHO_WAKE, -32768, 32767).astype(np.int16)).values())
            pico_wake, pico_rms = max(pico_wake, score), max(pico_rms, r)
            if time.time() - placar_em >= 10:  # calibração é por microfone: mostra o que o detector está ouvindo
                log(f"placar: wake {pico_wake:.2f} (limiar {LIMIAR}) · rms {pico_rms:.3f} (piso {self.piso:.4f})")
                pico_wake, pico_rms, placar_em = 0.0, 0.0, time.time()
            if score >= 0.1 and score < LIMIAR:
                log(f"quase ({score:.2f}, limiar {LIMIAR})")
            palmas = self.palmas.bloco(float(np.abs(b).max()) / 32768, r)
            if score < LIMIAR and not manual and not palmas:
                continue
            log("gatilho manual (botão)" if manual else "gatilho (duas palmas)" if palmas and score < LIMIAR else f"gatilho ({score:.2f})")
            self.wake.reset()
            if manual:
                estado("ouvindo", mudo=False)  # o toque veio da janela que já está aberta
            else:
                self.janela()
            # Apito em segundo plano e sem descartar o áudio: quem diz "hey Jarvis, liga a luz" já está falando o pedido.
            subprocess.Popen(["paplay", *saida(), "/usr/share/sounds/freedesktop/stereo/message.oga"])
            # A música no alto-falante entra no microfone e vira "frase" (a letra era transcrita como pedido): pausa enquanto escuta.
            self.foco_entra()
            try:
                self.conversa()
            except Interrompido:
                pass
            finally:
                self.foco_sai()
            self.abortar.clear()
            self.wake.reset()
            self.descarta_audio()
            estado("espera", mudo=MUDO.exists())
            log("de volta à espera")


if __name__ == "__main__":
    v = Voz()
    try:  # esquenta o modelo da voz para a primeira frase não esperar a carga na GPU
        urllib.request.urlopen(urllib.request.Request(URL + "/api/chat", headers={"Cookie": "jarvis_auth=" + cookie(ENV["JARVIS_SESSION_SECRET"], int(time.time() * 1000))}), timeout=150).read()
    except Exception as e:
        log("aquecimento falhou:", e)
    v.laco()
