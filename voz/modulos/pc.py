"""Consultas locais do PC, só leitura. psutil é carregado apenas ao consultar recursos."""
import csv
import re
import subprocess
import unicodedata

from comandos import norma

ALTERACAO = re.compile(
    r"\b(?:(?:reinici|inici|encerr|finaliz|liber|limp|instal|desinstal|format|alter|configur|"
    r"habilit|desabilit|ativ|desativ)(?:a|ar|e)|(?:deslig|lig|apag)(?:a|ar|ue)|"
    r"remov(?:a|e|er)|parar|pare|mat[ae]r?|restart|reboot|start|stop|kill)\b"
    r"|\bpara (?:o |os )?(?:servicos?|processos?)\b"
)
OUTRO_PEDIDO = re.compile(
    r"\b(?:tarefas?|lembretes?|lembr\w*|anot\w*|agend\w*|estud\w*|compr\w*|custa|preco|"
    r"explic\w*|aprend\w*|implement\w*|codigo|bug|refator\w*)\b|\bo que (?:e|significa)\b"
)
CONSULTA = re.compile(
    r"^(?:como|qual|quais|quanto|quanta|me |mostr|lista|consul|verifi|veja|ve |ver |"
    r"status|estado|situacao|resumo|uso|consumo|espaco|tem |esta |ta )|\b(?:livre|disponivel|rodando|esta|ta)\b"
)
RECURSOS = (
    ("ram", r"\bram\b|\bmemoria(?: livre| disponivel| em uso| total| fisica| do pc| do computador)\b|\b(?:uso|consumo|quanto|quanta) (?:de |da )?memoria\b"),
    ("disco", r"\b(?:disco|ssd|hd|armazenamento)\b"),
    ("cpu", r"\b(?:cpu|processador)\b"),
    ("gpu", r"\b(?:gpu|vram|placa de video)\b"),
)


def _alvos(texto: str) -> list[str]:
    t = norma(texto)
    if OUTRO_PEDIDO.search(t):
        return []
    if re.search(r"\b(?:servicos?|systemd)\b", t):
        alvos = ["servicos"]
    elif re.search(r"\bprocessos?\b", t):
        alvos = ["processos"]
    else:
        alvos = [nome for nome, regra in RECURSOS if re.search(regra, t)]
        if not alvos and re.search(r"\b(?:como (?:esta|ta|vai|anda)|status|estado|situacao|resumo|saude)\b.*\b(?:pc|computador)\b", t):
            alvos = ["ram", "disco", "cpu", "gpu"]
    curto = re.fullmatch(r"(?:ram|memoria ram|disco|ssd|hd|cpu|processador|gpu|vram|placa de video|processos|servicos)(?: do (?:pc|sistema|usuario))?", t)
    return alvos if CONSULTA.search(t) or ALTERACAO.search(t) or curto else []


def casa(texto: str) -> bool:
    return bool(_alvos(texto))


def _numero(valor: float) -> str:
    return f"{valor:.1f}".replace(".", ",")


def _gib(valor: int) -> str:
    return _numero(valor / 1024 ** 3) + " GiB"


def _recurso(alvo: str) -> str:
    import psutil

    try:
        if alvo == "ram":
            m = psutil.virtual_memory()
            return f"RAM: {_gib(m.available)} disponíveis de {_gib(m.total)}; {_numero(m.percent)}% em uso."
        if alvo == "disco":
            d = psutil.disk_usage("/")
            return f"Disco do sistema: {_gib(d.free)} livres de {_gib(d.total)}; {_numero(d.percent)}% em uso."
        if alvo == "cpu":
            return f"CPU: {_numero(psutil.cpu_percent(interval=0.2))}% em uso."
        processos = []
        for p in psutil.process_iter(["pid", "name", "memory_info"]):
            try:
                info = p.info
                if info["memory_info"] is not None:
                    processos.append((info["memory_info"].rss, info["pid"], info["name"] or "sem nome"))
            except psutil.Error:  # processo encerrou ou não permite consulta
                continue
        maiores = sorted(processos, reverse=True)[:5]
        if not maiores:
            return "Nenhum processo acessível para consulta."
        return "Processos com maior uso de RAM: " + "; ".join(
            f"{nome}, PID {pid}, {_gib(rss)}" for rss, pid, nome in maiores
        ) + "."
    except psutil.Error:
        return f"Não consegui consultar {alvo} neste momento."


def _leitura(argumentos: list[str]) -> str:
    return subprocess.run(argumentos, shell=False, capture_output=True, text=True, check=True, timeout=3).stdout


def _numero_gpu(valor: str) -> str | None:
    return None if valor.strip() in ("N/A", "[N/A]") else _numero(float(valor))


def _gpu() -> str:
    saida = _leitura(["nvidia-smi", "--query-gpu=name,utilization.gpu,memory.used,memory.total", "--format=csv,noheader,nounits"])
    placas = []
    for linha in csv.reader(saida.splitlines(), skipinitialspace=True):
        if not linha:
            continue
        nome, uso, usada, total = linha
        uso, usada, total = (_numero_gpu(valor) for valor in (uso, usada, total))
        carga = f"{uso}% em uso" if uso is not None else "uso indisponível"
        placas.append(f"{nome}: {carga}; VRAM {usada or 'indisponível'} de {total or 'indisponível'} MiB")
    return "; ".join(placas) + "." if placas else "Nenhuma GPU NVIDIA disponível para consulta."


def _nome_servico(texto: str) -> re.Match | None:
    # Mantém os separadores do nome para removê-lo antes de procurar verbos.
    t = "".join(c for c in unicodedata.normalize("NFD", texto.lower()) if unicodedata.category(c) != "Mn")
    nome = re.search(r"\bservico\s+(?:(?:do usuario|do sistema)\s+)?([a-z0-9][a-z0-9_.@:-]{0,127})(?=$|[\s?!,])", t.rstrip(" .?!"))
    return nome if nome and nome[1] not in ("do", "de", "com", "em", "esta", "ta") else None


def _servicos(texto: str) -> str:
    # Preserva ponto, hífen e @ do nome; norma() serve só para reconhecer a intenção.
    t = "".join(c for c in unicodedata.normalize("NFD", texto.lower()) if unicodedata.category(c) != "Mn")
    escopo = "--system" if re.search(r"\bdo sistema\b", t) else "--user"
    base = ["systemctl", escopo, "--no-pager", "--no-ask-password"]
    if re.search(r"[;&|`$\\\n\r]", t):
        return "Informe apenas o nome do serviço que deseja consultar."
    nome = _nome_servico(t)
    if nome:
        unidade = nome[1] if nome[1].endswith(".service") else nome[1] + ".service"
        try:
            saida = _leitura([*base, "show", "--property=Id,LoadState,ActiveState,SubState", "--", unidade])
        except subprocess.CalledProcessError as erro:
            if "LoadState=not-found" not in (erro.stdout or "").splitlines():
                raise
            return f"Serviço {unidade} não encontrado nesse escopo."
        dados = dict(linha.split("=", 1) for linha in saida.splitlines() if "=" in linha)
        if dados.get("LoadState") == "not-found":
            return f"Serviço {unidade} não encontrado nesse escopo."
        if not dados.get("ActiveState") or not dados.get("SubState"):
            return "O systemd não informou o estado do serviço."
        return f"Serviço {unidade}: {dados['ActiveState']}, {dados['SubState']}."
    if re.search(r"\bservico\b", t):
        return "Informe o nome do serviço que deseja consultar."
    falhos = bool(re.search(r"\bfalh\w*\b", t))
    saida = _leitura([*base, "list-units", "--type=service", "--all", "--plain", "--no-legend", *(["--state=failed"] if falhos else [])])
    servicos = [linha.split(None, 4) for linha in saida.splitlines()]
    servicos = [s for s in servicos if len(s) >= 4 and s[0].endswith(".service")]
    if not servicos:
        return "Nenhum serviço com falha nesse escopo." if falhos else "Nenhum serviço encontrado nesse escopo."
    return f"{len(servicos)} serviços {'com falha' if falhos else 'encontrados'}; " + "; ".join(
        f"{s[0]}: {s[2]}, {s[3]}" for s in servicos[:5]
    ) + "."


def executa(texto: str) -> str:
    alvos = _alvos(texto)
    if not alvos:
        return "Não reconheci uma consulta do PC."
    nome = _nome_servico(texto) if "servicos" in alvos else None
    intencao = nome.string[:nome.start(1)] + " " + nome.string[nome.end(1):] if nome else texto
    if ALTERACAO.search(norma(intencao)):
        return "O módulo PC só faz consultas; não altera recursos, processos ou serviços."
    respostas = []
    for alvo in alvos:
        try:
            respostas.append(_gpu() if alvo == "gpu" else _servicos(texto) if alvo == "servicos" else _recurso(alvo))
        except ImportError:
            respostas.append("A consulta de recursos do PC requer psutil no ambiente da voz.")
        except (OSError, subprocess.SubprocessError, ValueError, csv.Error):
            respostas.append(f"Não consegui consultar {alvo} neste momento.")
    return " ".join(respostas)
