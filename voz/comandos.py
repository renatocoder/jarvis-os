"""Comandos de voz entendidos por regra, sem modelo (0 ms, nunca inventa): lâmpada, tomada, música, abrir app, volume, fechar a janela.

`comando_local(texto)` devolve uma lista de pedidos `{"acao", "args"}` (ações de `lib/acoes.ts`, via /api/voz/acao),
`{"local": "fechar_janela"}` ou None quando não é um comando claro; aí a frase segue para o modelo.
"""
import re
import unicodedata
from datetime import datetime
from zoneinfo import ZoneInfo

DIAS = ["segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado", "domingo"]
MESES = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"]

# Ao mudar esta tabela, atualize também FUSOS em lib/ferramentas/hora_em.ts.
FUSOS = {
    "japao": {"nome": "Tóquio", "tz": "Asia/Tokyo"},
    "toquio": {"nome": "Tóquio", "tz": "Asia/Tokyo"},
    "lisboa": {"nome": "Lisboa", "tz": "Europe/Lisbon"},
    "portugal": {"nome": "Lisboa", "tz": "Europe/Lisbon"},
    "nova york": {"nome": "Nova York", "tz": "America/New_York"},
    "nova iorque": {"nome": "Nova York", "tz": "America/New_York"},
    "los angeles": {"nome": "Los Angeles", "tz": "America/Los_Angeles"},
    "chicago": {"nome": "Chicago", "tz": "America/Chicago"},
    "toronto": {"nome": "Toronto", "tz": "America/Toronto"},
    "cidade do mexico": {"nome": "Cidade do México", "tz": "America/Mexico_City"},
    "mexico": {"nome": "Cidade do México", "tz": "America/Mexico_City"},
    "buenos aires": {"nome": "Buenos Aires", "tz": "America/Argentina/Buenos_Aires"},
    "argentina": {"nome": "Buenos Aires", "tz": "America/Argentina/Buenos_Aires"},
    "santiago": {"nome": "Santiago", "tz": "America/Santiago"},
    "chile": {"nome": "Santiago", "tz": "America/Santiago"},
    "londres": {"nome": "Londres", "tz": "Europe/London"},
    "inglaterra": {"nome": "Londres", "tz": "Europe/London"},
    "paris": {"nome": "Paris", "tz": "Europe/Paris"},
    "franca": {"nome": "Paris", "tz": "Europe/Paris"},
    "madri": {"nome": "Madri", "tz": "Europe/Madrid"},
    "espanha": {"nome": "Madri", "tz": "Europe/Madrid"},
    "roma": {"nome": "Roma", "tz": "Europe/Rome"},
    "italia": {"nome": "Roma", "tz": "Europe/Rome"},
    "berlim": {"nome": "Berlim", "tz": "Europe/Berlin"},
    "alemanha": {"nome": "Berlim", "tz": "Europe/Berlin"},
    "moscou": {"nome": "Moscou", "tz": "Europe/Moscow"},
    "russia": {"nome": "Moscou", "tz": "Europe/Moscow"},
    "dubai": {"nome": "Dubai", "tz": "Asia/Dubai"},
    "mumbai": {"nome": "Mumbai", "tz": "Asia/Kolkata"},
    "india": {"nome": "Mumbai", "tz": "Asia/Kolkata"},
    "pequim": {"nome": "Pequim", "tz": "Asia/Shanghai"},
    "china": {"nome": "Pequim", "tz": "Asia/Shanghai"},
    "seul": {"nome": "Seul", "tz": "Asia/Seoul"},
    "coreia": {"nome": "Seul", "tz": "Asia/Seoul"},
    "sydney": {"nome": "Sydney", "tz": "Australia/Sydney"},
    "australia": {"nome": "Sydney", "tz": "Australia/Sydney"},
}


def _limpar_termo(t: str) -> str:
    t = re.sub(r"(?:^|\s)(?:agora|hoje|ai|aqui|ja)(?:\s+(?:agora|hoje|ai|aqui|ja))*$", "", t).strip()
    return re.sub(r"^(?:(?:o|a|os|as)(?:\s+|$))+", "", t).strip()


def lugar_do_pedido(pedido: str):
    p = norma(pedido)
    if not re.search(r"\bque (?:horas?|dia)\b", p):
        return None
    # A última preposição delimita o termo; "mexico" cobre "Cidade do México".
    termo = re.fullmatch(r".*\b(?:em|no|na|de|do|da)\s+(.+)", p)
    if not termo:
        return None
    lugar = _limpar_termo(termo[1])
    if lugar in FUSOS:
        return FUSOS[lugar]
    explicito = re.fullmatch(r"(?:que horas sao|que dia e) (?:em|no|na) .+", p)
    return {"desconhecido": lugar} if lugar and explicito else None


def fala_hora_em(tz: str, nome: str, agora: datetime | None = None) -> str:
    a = (agora or datetime.now(ZoneInfo("UTC"))).astimezone(ZoneInfo(tz))
    return f"Em {nome} são {a:%H:%M} de {DIAS[a.weekday()]}, {a.day} de {MESES[a.month - 1]}."


def fala_hora(agora: datetime | None = None) -> str:
    """Hora falada em Brasília (UTC−3), sem depender do modelo: "São dez horas e dezesseis minutos."."""
    a = agora or datetime.now(ZoneInfo("America/Sao_Paulo"))
    h = f"{a.hour} hora{'s' if a.hour != 1 else ''}"
    m = "" if a.minute == 0 else f" e {a.minute} minuto{'s' if a.minute != 1 else ''}"
    return ("É " if a.hour == 1 else "São ") + h + m + "."


def fala_data(agora: datetime | None = None) -> str:
    a = agora or datetime.now(ZoneInfo("America/Sao_Paulo"))
    return f"Hoje é {DIAS[a.weekday()]}, {a.day} de {MESES[a.month - 1]} de {a.year}."


def norma(t: str) -> str:
    t = unicodedata.normalize("NFD", t.lower())
    t = "".join(c for c in t if unicodedata.category(c) != "Mn")
    t = re.sub(r"\b(jarvis|por favor|pra mim|pfv|ai|ei|ok)\b", " ", re.sub(r"[^\w\s]", " ", t))
    return re.sub(r"\s+", " ", t).strip()


APPS = {  # o que ele fala -> chave de APPS em lib/acoes.ts
    "spotify": "spotify", "navegador": "navegador", "zen": "navegador", "internet": "navegador", "browser": "navegador", "chrome": "chrome",
    "vs code": "codigo", "vscode": "codigo", "codigo": "codigo", "editor": "codigo", "obsidian": "obsidian", "terminal": "terminal", "console": "terminal",
    "arquivos": "arquivos", "gerenciador de arquivos": "arquivos", "configuracoes": "configuracoes", "ajustes": "configuracoes", "discord": "discord",
    "teams": "teams", "dbeaver": "dbeaver", "monitor": "monitor", "monitor do sistema": "monitor", "gerenciador de tarefas": "monitor",
    "gmail": "gmail", "email": "gmail", "e mail": "gmail", "whatsapp": "whatsapp", "zap": "whatsapp", "painel": "jarvis", "painel do jarvis": "jarvis",
}
LAMPADA = r"lampada|lampadas|luz|luzes|lampad\w*"
LIGA = r"(?<!des)(?:lig(?:a|ue|ar)|acend(?:e|a|er))\b"
DESLIGA = r"(?:deslig(?:a|ue|ar)|apag(?:a|ue|ar))\b"


def comando_local(texto: str):
    t = norma(texto)
    if not t:
        return None
    if re.search(r"\b(?:fech\w+|some|esconde|tira)\b.*\bjanela\b|^(?:pode )?fechar$|^fecha (?:isso|ai|esse popup|o popup)$", t):
        return [{"local": "fechar_janela"}]

    lugar = lugar_do_pedido(texto)
    if lugar:
        if "desconhecido" in lugar:
            return [{"local": "fuso_desconhecido", "nome": lugar["desconhecido"]}]
        return [{"local": "hora_em", **lugar}]

    if re.search(r"\bque horas?\b|\bhoras? (?:sao|e)\b|\b(?:me )?(?:diz|fala|diga|fale) (?:a|as) horas?\b", t):
        return [{"local": "hora"}]
    if re.search(r"\bque dia (?:e |eh )?hoje\b|\bdata de hoje\b|\bem que dia (?:estamos|to|estou)\b", t):
        return [{"local": "data"}]

    pedidos = []
    for alvo, nome in ((LAMPADA, "luz"), ("tomada", "tomada")):
        if not re.search(rf"\b(?:{alvo})\b", t):
            continue
        if re.search(DESLIGA, t):
            pedidos.append({"acao": f"{nome}_desligar", "args": {"ligar": False}})
        elif re.search(rf"{LIGA}", t):
            pedidos.append({"acao": f"{nome}_ligar", "args": {"ligar": True}})
        elif re.search(r"\b(?:esta|ta|tem|ainda|ligad\w*|acesa\w*|apagad\w*)\b", t):
            pedidos.append({"acao": f"{nome}_estado", "args": {}})
    if pedidos:
        return pedidos

    # música: comando curto, senão "passa a hora" ou "volta pra casa" iriam para o Spotify
    musica = re.search(r"\b(?:musica|faixa|som|spotify|playlist)\b", t) is not None
    curto = len(t.split()) <= 4
    if re.search(r"\b(?:proxima|passa|passar|pula|pular|avanca)\b", t) and (musica or curto) and not re.search(r"\b(?:hora|tela|pagina)\b", t):
        return [{"acao": "musica", "args": {"acao": "proxima"}}]
    if re.search(r"\b(?:volta|voltar|anterior|retrocede)\b", t) and (musica or curto) and not re.search(r"\b(?:tela|pagina|janela)\b", t):
        return [{"acao": "musica", "args": {"acao": "anterior"}}]
    if re.search(r"\b(?:pausa|pausar|pause|para|parar)\b", t) and musica:
        return [{"acao": "musica", "args": {"acao": "pausar"}}]
    if re.fullmatch(r"(?:play|continua|continuar|retoma|retomar|despausa|toca|tocar)(?: (?:a |o )?(?:musica|som|spotify))?", t):
        return [{"acao": "musica", "args": {"acao": "tocar"}}]
    m = re.fullmatch(r"(?:toca|tocar|coloca|poe|bota) (?:a musica |o album |a banda |o artista |a playlist )?(.{2,80})", t)
    if m and not re.fullmatch(r"(?:a |o )?(?:musica|som)", m[1]):
        return [{"acao": "tocar_musica", "args": {"busca": m[1]}}]

    m = re.fullmatch(r"(?:abre|abrir|abra|inicia|iniciar|executa) (?:o |a |os |as )?(.{2,40})", t)
    if m and m[1] in APPS:
        return [{"acao": "abrir_app", "args": {"app": APPS[m[1]]}}]

    if re.search(r"\bvolume\b|\b(?:silencia|silenciar|muta|mutar)\b", t):
        if re.search(r"\b(?:silencia|silenciar|muta|mutar|mudo)\b", t):
            return [{"acao": "volume", "args": {"acao": "silenciar"}}]
        if re.search(r"\b(?:volta|ativa|liga|tira do mudo)\b.*\b(?:som|volume)\b", t):
            return [{"acao": "volume", "args": {"acao": "som"}}]
        n = re.search(r"\b(\d{1,3})\b", t)
        if n and re.search(r"\b(?:em|para|pra|volume)\b", t):
            return [{"acao": "volume", "args": {"acao": "definir", "nivel": min(100, int(n[1]))}}]
        if re.search(r"\b(?:aumenta|aumentar|sobe|subir|mais alto|maior)\b", t):
            return [{"acao": "volume", "args": {"acao": "aumentar"}}]
        if re.search(r"\b(?:abaixa|abaixar|diminui|diminuir|baixa|baixar|desce|descer|mais baixo|menor)\b", t):
            return [{"acao": "volume", "args": {"acao": "diminuir"}}]
    return None
