"""Lógica pura do daemon de voz (sem microfone, rede ou som): testável com `python voz/test_logica.py`."""
import hashlib
import hmac
import json
import math
import re
import subprocess
from datetime import datetime, timedelta, timezone

RESULT = "\n\x01RESULT:"
PARADA = re.compile(r"^\W*(?:jarvis\W+)?(?:pode parar|encerrar (?:a )?conversa|tchau|obrigado,? jarvis|(?:pode )?ficar quieto|fica quieto|fique quieto|cala[- ]?a?[- ]?boca|cale-se|(?:já )?chega|silêncio|para de ouvir)\W*$", re.I)
# Whisper inventa estas frases quando recebe silêncio ou ruído.
ALUCINACAO = re.compile(r"^\W*(?:obrigad[oa]\.?|tchau\.?|legendas? pela comunidade.*|inscreva-se.*|…|\.+)\W*$", re.I)
PERSONA = ("(Responda por voz: no máximo duas frases curtas, tom formal de mordomo britânico, tratando o usuário por 'senhor'. "
           "Sem listas, sem markdown. Responda só ao que foi dito, sem repetir os dados do contexto. "
           "Se a fala não for pergunta nem pedido (ex.: 'tá certo', 'obrigado'), responda com no máximo cinco palavras.) ")
AGENDA = re.compile(r"\b(agenda|rotina|compromissos?|tarefas?|prazos?|o que (?:eu )?(?:tenho|tem)|que tenho)\b", re.I)
PERSONA_AGENDA = "(Para agenda, tarefas ou prazos: leia os itens relevantes, um após o outro, com dia e hora.) "


# Só pedido com cara de código passa pelo roteador (uma chamada de LLM a mais, ~30 s); o resto vai direto ao chat.
TECNICO = re.compile(r"\b(c[óo]digo|programa\w*|bug|refator\w*|implement\w*|componente|endpoint|reposit[óo]rio|flow|projeto|deploy|commit)\b|(?:adicion\w*|cri\w*|corrig\w*|alter\w*|mud\w*)\b.*\b(bot[ãa]o|p[áa]gina|layout|jarvis|webapp|projeto|aplicativo|app)\b", re.I)
PESSOAL = re.compile(r"\b(tarefas?|lembretes?|eventos?|compromissos?|notas?|di[áa]rio|mercado|h[áa]bitos?|estud\w*|lembr\w*|anot\w*|agend\w*|compr\w*)\b", re.I)
CODIGO = re.compile(r"\b(c[óo]digo|bug|endpoint|componente|refator\w*|implement\w*|reposit[óo]rio)\b", re.I)


def atalho_flow(pedido: str) -> bool:
    return bool(TECNICO.search(pedido)) and not PESSOAL.search(pedido)


def cookie(secret: str, agora_ms: int, dias: int = 30) -> str:
    """Mesmo formato de lib/auth.ts: `exp.hmac_sha256(exp, JARVIS_SESSION_SECRET)`."""
    exp = str(agora_ms + dias * 86_400_000)
    return f"{exp}." + hmac.new(secret.encode(), exp.encode(), hashlib.sha256).hexdigest()


def ler_env(texto: str) -> dict:
    out = {}
    for linha in texto.splitlines():
        m = re.match(r"\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$", linha)
        if m and not linha.lstrip().startswith("#"):
            out[m[1]] = m[2].strip("'\"")
    return out


# Tabela do DESIGN-DESKTOP.md (mesma do FASES de desktop/telas/voz.html): pontos, raio, ruído, brilho, arco (graus), força do arco.
FASES_VOZ = {
    "espera": {"n": 320, "r": 62, "ruido": 0.10, "brilho": 0.45, "arco": 30, "forca": 0.35, "rotulo": "STANDBY", "texto": "Em espera"},
    "ouvindo": {"n": 560, "r": 84, "ruido": 0.22, "brilho": 1.0, "arco": 70, "forca": 0.9, "rotulo": "● REC", "texto": "Ouvindo"},
    "pensando": {"n": 560, "r": 74, "ruido": 0.06, "brilho": 0.8, "arco": 120, "forca": 0.7, "rotulo": "PROCESSANDO", "texto": "Pensando"},
    "falando": {"n": 620, "r": 88, "ruido": 0.34, "brilho": 1.0, "arco": 50, "forca": 1.0, "rotulo": "▶ SAÍDA", "texto": "Falando"},
}
BRASILIA = timezone(timedelta(hours=-3))


def esfera(n: int, semente: int):
    """Esfera de Fibonacci: (y, raio no plano xz, ângulo base, ruído do raio, sorteio do tamanho). Mesma conta do DESIGN-DESKTOP."""
    s = semente

    def rnd():
        nonlocal s
        s = (s * 16807) % 2147483647
        return s / 2147483647

    ouro = math.pi * (3 - math.sqrt(5))
    pts = []
    for i in range(n):
        y = 1 - i / (n - 1) * 2
        pts.append((y, math.sqrt(1 - y * y), ouro * i, rnd() - 0.5, rnd()))
    return pts


HALOS_MAX = 40
_PONTOS_ORBE = {f: esfera(p["n"], 17) for f, p in FASES_VOZ.items()}


def plano_orbe(fase, giro, raio, brilho, ruido) -> list:
    """Projeta a esfera; discos só nos pontos grandes, halos nos até 40 mais à frente."""
    plano, candidatos = [], []
    for i, (y, rxz, th0, dr, sorteio) in enumerate(_PONTOS_ORBE[fase]):
        th = th0 + giro
        z = math.sin(th) * rxz
        frente = (z + 1) / 2
        k = raio * (1 + dr * ruido)
        tam = 1.2 + frente * 2.2 * sorteio
        op = min(1.0, (0.18 + frente * 0.8) * brilho)
        x, py = math.cos(th) * rxz * k, y * k
        plano.append(("quadrado" if tam < 2.4 else "disco", x, py, tam, op))
        if tam > 2.4:
            candidatos.append((frente, i))
    halos = {i for _, i in sorted(candidatos, reverse=True)[:HALOS_MAX]}
    return [(*pt, i in halos) for i, pt in enumerate(plano)]


def daemon_ativo(executa=subprocess.run) -> bool:
    """O estado em memória do Next não prova que o daemon vive: mesma regra de daemon_voz_ativo() em desktop/servidor.py."""
    try:
        p = executa(["systemctl", "--user", "is-active", "jarvis-voz"], capture_output=True, text=True, timeout=2, check=False)
        return p.returncode == 0 and p.stdout.strip() == "active"
    except (OSError, subprocess.SubprocessError):
        return False


def vista(d) -> dict:
    """Textos da janela a partir do JSON de /api/voz/estado (None = sem resposta); mesmas regras de renderVoz em voz.html."""
    d = d if isinstance(d, dict) else {}
    chave = d.get("fase")
    disponivel = d.get("daemon") is True and isinstance(chave, str) and chave in FASES_VOZ
    p = FASES_VOZ[chave if disponivel else "espera"]
    nivel = 0.0
    if disponivel and chave == "ouvindo" and not d.get("mudo"):
        try:
            nivel = float(d.get("nivel") or 0)
        except (TypeError, ValueError):
            nivel = 0.0
        nivel = min(1.0, max(0.0, nivel)) if nivel == nivel else 0.0
    rodape = "Sem estado atual da voz"
    if disponivel:
        rodape = "ESTADO ▸ " + p["texto"].upper()
        em = d.get("em")
        if isinstance(em, (int, float)) and not isinstance(em, bool) and em > 0:
            rodape += " · " + datetime.fromtimestamp(em / 1000, BRASILIA).strftime("%d/%m/%Y %H:%M:%S")
    return {
        "disponivel": disponivel,
        "fase": chave if disponivel else "espera",
        "rotulo": p["rotulo"] if disponivel else "INDISPONÍVEL",
        "texto": p["texto"],
        "microfone": ("Microfone mudo" if d.get("mudo") else "Microfone ativo") if disponivel else "Voz indisponível",
        "ouvi": (d.get("ouvi") or "Nenhuma fala ouvida") if disponivel else "Nenhuma fala ouvida",
        "resposta": (d.get("resposta") or "") if disponivel else "",
        "rodape": rodape,
        "nivel": nivel,
    }


def deve_fechar(fase: str, mudo: bool, espera_desde: float, agora: float, fecha_em: float) -> bool:
    """Fecha só em espera, com o microfone ativo, depois de mais de `fecha_em` segundos."""
    return fase == "espera" and not mudo and agora - espera_desde > fecha_em


def tira_resultado(bruto: str) -> str:
    i = bruto.find(RESULT)
    if i < 0:
        return bruto.strip()
    try:
        return str(json.loads(bruto[i + len(RESULT):])).strip()
    except ValueError:
        return bruto[:i].strip()


ACAO = re.compile(r"\b(?:lig|deslig|acend|apag|cri|marc|adicion|agend|registr|anot|remov|abr)(?:ad|ei|o|i)[ao]?s?\b|\bfeito\b|\bpronto\b", re.I)
PEDIDO_ACAO = re.compile(r"\b(?:abr\w*|abre|lig\w*|deslig\w*|acend\w*|apag\w*|cri\w*|marc\w*|adicion\w*|agend\w*|registr\w*|anot\w*|me lembr\w*)\b", re.I)


def afirma_sem_executar(pedido: str, bruto: str, resposta: str) -> bool:
    """Pedido de ação cuja resposta diz 'feito' sem a ferramenta ter rodado (o servidor só marca RESULT quando executa)."""
    return RESULT not in bruto and bool(PEDIDO_ACAO.search(pedido)) and bool(ACAO.search(resposta))


def limpa_fala(texto: str) -> str:
    """Tira markdown e símbolos que o sintetizador leria em voz alta."""
    t = texto.split("\n\nFontes:", 1)[0]
    t = re.sub(r"https?://\S+", "", t)
    t = re.sub(r"[*_`#>]+", "", t)
    t = re.sub(r"^\s*-\s+", "", t, flags=re.M)
    return re.sub(r"\s+", " ", t).strip()


def descarta(texto: str) -> bool:
    t = texto.strip()
    return len(re.sub(r"\W", "", t)) < 2 or bool(ALUCINACAO.match(t))


def tira_chamada(texto: str) -> str:
    return re.sub(r"^\W*(?:hey\W+|ei\W+|ô\W+)?jarvis\b\W*", "", texto.strip(), flags=re.I).strip()


class Fim:
    """Detecta o fim da frase por energia: espera a fala começar e fecha após `silencio_s` calado."""

    def __init__(self, limiar: float, bloco_s: float = 0.08, silencio_s: float = 0.9, espera_s: float = 4.0, max_s: float = 15.0):
        self.limiar, self.bloco = limiar, bloco_s
        self.silencio, self.espera, self.max = silencio_s, espera_s, max_s
        self.t = self.calado = 0.0
        self.falou = False

    def bloco_rms(self, rms: float) -> str:
        """'segue' | 'fim' (frase completa) | 'nada' (ninguém falou no prazo)."""
        self.t += self.bloco
        if rms >= self.limiar:
            self.falou, self.calado = True, 0.0
        elif self.falou:
            self.calado += self.bloco
        if self.falou and self.calado >= self.silencio:
            return "fim"
        if self.falou and self.t >= self.max:
            return "fim"
        if not self.falou and self.t >= self.espera:
            return "nada"
        return "segue"


ECO_PROPRIO = re.compile(r"não compreend|poderia repetir|[àa]s ordens quando precisar|pois não,? senhor|certamente,? senhor", re.I)


class Palmas:
    """Duas palmas ISOLADAS (0,16 a 0,9 s entre elas) chamam o Jarvis. Palma = bloco de 80 ms com pico alto e bem acima do ruído;
    voz e música sustentadas têm pico parecido mas rms alto, então só conta quando o pico é >= `nitidez` x o rms do bloco.
    Teclado mecânico também faz batidas secas, mas em sequência: por isso exige silêncio antes da 1ª e depois da 2ª
    (qualquer outra batida cancela), ou seja, exatamente duas."""

    SILENCIO_ANTES, SILENCIO_DEPOIS = 0.6, 0.5

    def __init__(self, pico_min: float = 0.55, nitidez: float = 5.0):
        self.pico_min, self.nitidez, self.t = pico_min, nitidez, 0.0
        self.picos: list[float] = []  # instantes das batidas dos últimos 2 s
        self.pendente: float | None = None  # 2ª palma esperando o silêncio depois dela

    def bloco(self, pico: float, rms: float, bloco_s: float = 0.08) -> bool:
        self.t += bloco_s
        batida = pico >= self.pico_min and pico >= self.nitidez * max(rms, 1e-6)
        if batida:
            if self.picos and self.t - self.picos[-1] < 0.16 - 1e-6:  # a mesma palma espalhada em dois blocos
                return False
            self.picos = [x for x in self.picos if self.t - x <= 2.0] + [self.t]
            self.pendente = None  # qualquer batida nova cancela a espera (era teclado, não palma)
            if len(self.picos) >= 2:
                p1, p2 = self.picos[-2:]
                isolada = len(self.picos) == 2 or self.picos[-3] <= p1 - self.SILENCIO_ANTES + 1e-6
                if 0.16 - 1e-6 <= p2 - p1 <= 0.9 + 1e-6 and isolada:
                    self.pendente = p2
            return False
        if self.pendente is not None and self.t - self.pendente >= self.SILENCIO_DEPOIS - 1e-6:
            self.reset()
            return True
        return False

    def reset(self):
        self.picos, self.pendente = [], None


JANELA_VAD = 10240  # 0,64 s: o Silero do faster-whisper não guarda estado entre chamadas, então olha sempre os últimos 0,64 s


def prob_fala(vad, recente) -> float:
    """Probabilidade de voz (0-1) no fim do áudio recente; ruído de sala e teclado dão perto de 0, ao contrário da energia."""
    import numpy as np
    a = np.concatenate(recente)[-JANELA_VAD:]
    a = a[len(a) % 512:] if len(a) % 512 else a
    if len(a) < 1024:
        return 0.0
    p = vad(a.astype(np.float32) / 32768)
    return float(np.max(p[-3:]))  # últimas ~96 ms


def frases(buf: str) -> tuple[list[str], str]:
    """Separa as frases completas de um texto que ainda está chegando; devolve (frases, resto)."""
    partes = re.split(r"(?<=[.!?…])\s+|\n+", buf)
    return [f.strip() for f in partes[:-1] if f.strip()], partes[-1]


# O Whisper escreve o nome de mil jeitos ("Javes", "Jeffs"...): normaliza antes de qualquer decisão.
NOME_ERRADO = re.compile(r"\b(?:j[aeéi]r?[vw][eiê]s|jeffs|jerves|jarves|jervis|javis|garvis|jarbis|jarvi)\b", re.I)
VOCABULARIO = ("Hey Jarvis. Jarvis, abre o Spotify. Liga a lâmpada. Desliga a tomada. Como está minha rotina? Qual minha agenda de hoje? "
               "Cria uma tarefa. Marca um lembrete. Redes de Computadores, Álgebra Linear, Obsidian, terminal, Discord, Gmail. "
               "Toca no Spotify, pausa a música, próxima faixa. Acende a lâmpada da sala, apaga a lâmpada, liga a tomada. "
               "Quais tarefas tenho hoje? Adiciona na lista de mercado. Qual o trabalho da faculdade? Abre o Moodle, o WhatsApp e o Chrome. "
               "Qual o clima para hoje? Previsão do tempo. Cotação do dólar.")

# Nomes de apps e dispositivos que o Whisper costuma escrever errado.
APP_ERRADO = [
    (re.compile(r"\bcl[ií]n(?:io|ia|a)\b", re.I), "clima"),
    (re.compile(r"\bclina\b", re.I), "clima"),
    (re.compile(r"\b(?:e?spot[iy]f[aeiy]|esp[oó]tif(?:ai|y|i)|spotifa[iy])\b", re.I), "Spotify"),
    (re.compile(r"\b(?:obisidian|obsidia[nm]|obsid[ií]an|ob[sc]idian)\b", re.I), "Obsidian"),
    (re.compile(r"\b(?:lampada|l[aâ]mpda|lampa)\b", re.I), "lâmpada"),
    (re.compile(r"\b(?:mudle|mudel|moodl[ei]?)\b", re.I), "Moodle"),
    (re.compile(r"\b(?:gu?[óo]g?le crome|chrome|crom)\b", re.I), "Chrome"),
    (re.compile(r"\b(?:uats?[ -]?ap+|whats ?app|zap ?zap)\b", re.I), "WhatsApp"),
    (re.compile(r"\bdiscord\b", re.I), "Discord"),
]


def corrige_nome(texto: str) -> str:
    texto = NOME_ERRADO.sub("Jarvis", texto)
    for padrao, certo in APP_ERRADO:
        texto = padrao.sub(certo, texto)
    return texto


def carrega_cuda() -> None:
    """Pré-carrega cuBLAS/cuDNN do venv (pip nvidia-*): o loader só lê LD_LIBRARY_PATH na partida do processo."""
    import ctypes
    import glob
    import sys
    base = glob.glob(f"{sys.prefix}/lib/python*/site-packages/nvidia")
    for nome in ("cublasLt", "cublas", "cudnn_ops", "cudnn_cnn", "cudnn_graph", "cudnn_engines_precompiled", "cudnn_engines_runtime_compiled", "cudnn_heuristic", "cudnn_adv", "cudnn"):
        for f in sorted(glob.glob(f"{base[0]}/*/lib/lib{nome}.so.*")) if base else []:
            try:
                ctypes.CDLL(f, mode=ctypes.RTLD_GLOBAL)
            except OSError:
                pass
            break


def fluxos_a_silenciar(saida_json: str) -> list[int]:
    """Índices (pactl) dos fluxos de áudio que estão tocando e não são do Jarvis: sem mudos, sem pausados, sem notificação, sem paplay."""
    try:
        fluxos = json.loads(saida_json)
    except ValueError:
        return []
    saida = []
    for f in fluxos:
        prop = f.get("properties", {})
        if f.get("mute") or f.get("corked") or prop.get("media.role") == "event" or prop.get("application.process.binary") in ("paplay", "pacat") or prop.get("application.name") == "paplay":
            continue
        saida.append(f["index"])
    return saida
