#!/usr/bin/env python3
"""Jarvis Obsidiana: python3 desktop/servidor.py — http://127.0.0.1:3100.
Requer o Jarvis em 127.0.0.1:3000 e .env.local na raiz do repositório,
com JARVIS_SESSION_SECRET (e JARVIS_VAULT, se personalizado).
/ e as cinco telas aposentadas redirecionam para /controle.html.
/controle.html reúne Flow, agentes, sistema, sessões, voz e avisos em uma leitura.
/dia.html une rotina e agenda; /rotina.html e /agenda.html redirecionam para ela.
/dia.html e /carro.html leem /dados/* (proxy autenticado das mesmas APIs do site).
As rotas /dados/* permanecem disponíveis, incluindo /dados/ultron e /dados/projetos.
/menu.js fornece o menu único: Controle, Dia, Site, Carro e Voz, com GET e HEAD.
Só stdlib; o vault é somente leitura. A autenticação fica neste servidor local.
Testes isolados: python3 -m unittest desktop/test_servidor.py.
"""
import http.client
import json
import math
import os
import re
import shutil
import stat
import subprocess
import sys
import threading
import time
import unicodedata
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urljoin, urlsplit

AQUI = Path(__file__).resolve().parent
sys.path.insert(0, str(AQUI.parent / "scripts"))
import painel_dados  # noqa: E402
sys.path.insert(0, str(AQUI.parent / "voz"))
from logica import cookie, ler_env  # noqa: E402

TELAS = AQUI / "telas"
HOST, PORTA = "127.0.0.1", 3100
NOME_TELA = re.compile(r"^/([a-z0-9_-]+\.html)$")
TELAS_ANTIGAS = {"/" + nome + ".html": "/controle.html"
                 for nome in ("painel", "orquestrador", "ultron", "projetos")}
TELAS_DO_DIA = {"/rotina.html": "/dia.html", "/agenda.html": "/dia.html"}
BRASILIA = timezone(timedelta(hours=-3))
MAX_CORPO = 64 * 1024
AREAS_SITE = ("/saude", "/estudos", "/financeiro", "/tarefas", "/faculdade", "/trabalho", "/email", "/mercado")
PREFIXOS_SITE = ("/_next/", *(area + "/" for area in AREAS_SITE))
# public/ contém só sw.js, desnecessário às páginas; não expor um service worker no desktop.
HOP = {"connection", "keep-alive", "proxy-authenticate", "proxy-authorization",
       "te", "trailer", "transfer-encoding", "upgrade", "proxy-connection"}
ROTINA = re.compile(r"^\s*- \[([ xX])\]\s+(\d{1,2}:\d{2})(?:\s*[–-]\s*(\d{1,2}:\d{2}))?\s+(.*)$")
TAGS = {"urgente", "prioridade", "importante", "se-possivel", "refeicao"}
ID_TAREFA = re.compile(r"^[\w-]+$")
ID_FLOW = re.compile(r"t\d+-[0-9a-f]{8}")
SHA_FLOW = re.compile(r"[0-9a-fA-F]{7,40}")
FLOW_ROOT = Path.home() / ".cache" / "jarvis-flow"
ACOES_OPERACAO = {"/dados/flow/aprovar", "/dados/flow/recusar", "/dados/flow/reenfileirar",
                  "/dados/flow/interruptor", "/dados/servico/pausar-fila",
                  "/dados/servico/retomar-fila", "/dados/servico/reiniciar"}
ORDEM = ("especificação", "pesquisa", "dev", "gate", "revisão", "correção", "aprovação")
INICIAIS = {"claude": "C", "codex": "X", "gemini": "G", "local": "L", "voce": "V"}
ANSI = re.compile(r"\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[[0-?]*[ -/]*[@-~]|\x1b[@-_]")
COMANDOS_FLOW = {"listar", "publicar", "aprovar", "recusar", "limpar"}
CORPO_RECUSADO = object()  # _corpo_json já respondeu o erro HTTP
PROJETOS_MANUAIS = {"webapp", "ultron-lp", "ultron-videos"}
DINHEIRO = re.compile(r"preco|cobr|lead|financ|deploy|pag(ar|o|amento)|valor|assinatura|orcamento|publica|stripe|pix|fatura|pluggy|r\$")


def validar_pedido(dados, projetos):
    """Retorna o argv de uma tarefa nova ou uma mensagem de erro, sem efeitos."""
    if not isinstance(dados, dict) or set(dados) != {"pedido", "projeto"}:
        return "Envie somente pedido e projeto"
    pedido, projeto = dados["pedido"], dados["projeto"]
    if not isinstance(pedido, str) or not isinstance(projeto, str):
        return "Pedido e projeto precisam ser texto"
    if any(c != "\n" and unicodedata.category(c) in ("Cc", "Cf", "Cs") for c in pedido):
        return "Pedido contém caracteres de controle"
    pedido = pedido.strip()
    if not 3 <= len(pedido) <= 2000:
        return "Pedido precisa ter de 3 a 2000 caracteres"
    if pedido.startswith("-") or pedido.casefold().split()[0] in COMANDOS_FLOW:
        return "Descreva uma tarefa nova; comandos e flags do Flow não são permitidos"
    if projeto not in projetos:
        return "Projeto não permitido"
    texto = "".join(c for c in unicodedata.normalize("NFKD", pedido.casefold())
                    if not unicodedata.combining(c))
    modo = "--manual" if projeto in PROJETOS_MANUAIS or DINHEIRO.search(texto) else "--automatico"
    return ["npm", "run", "--silent", "flow", "--", "--projeto", projeto,
            modo, "--sem-espera", pedido]


def ambiente_limpo():
    return {k: os.environ[k] for k in ("PATH", "HOME", "USER", "LOGNAME", "LANG", "LC_ALL",
                                       "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS") if k in os.environ}


def recolher_processo(processo):
    """Recolhe o filho sem bloquear a resposta HTTP nem deixar zumbis."""
    thread = threading.Thread(target=processo.wait, daemon=True)
    thread.start()
    return thread


def caminho_site(caminho):
    # Não deixar a normalização do Next escapar dos prefixos permitidos.
    decodificado = unquote(caminho)
    if (any(c in decodificado for c in ("\\", "%", "\r", "\n", "\x00"))
            or "//" in decodificado
            or any(p in (".", "..") for p in decodificado.split("/"))):
        return False
    return caminho in AREAS_SITE or caminho.startswith(PREFIXOS_SITE)


def fase_de(nome):
    """Nomes gravados pelo Flow, como faseDe de lib/ia-fluxo.ts."""
    for prefixo, fase in (("especifica", "especificação"), ("pesquisa", "pesquisa"),
                          ("dev", "dev"), ("gate", "gate"), ("revis", "revisão"),
                          ("corre", "correção"), ("aprova", "aprovação")):
        if str(nome).strip().lower().startswith(prefixo):
            return fase
    return None


def numero(n):
    return isinstance(n, (int, float)) and not isinstance(n, bool) and math.isfinite(n)


def tentar(fn, padrao=None):
    """Uma fonte indisponível não derruba as demais; erros não expõem caminhos."""
    try:
        return fn()
    except Exception:
        return padrao


class CentralDados:
    def __init__(self, repo=AQUI.parent, home=None, cache=None, sessoes=None,
                 proc=Path("/proc"), env=None, ollama=("127.0.0.1", 11434)):
        self.repo = Path(repo)
        self.home = Path(home) if home is not None else Path.home()
        self.cache = Path(cache) if cache is not None else self.home / ".cache/jarvis-flow"
        self.sessoes = Path(sessoes) if sessoes is not None else self.home / ".codex/sessions"
        self.proc = Path(proc)
        self.env = Path(env) if env is not None else self.repo / ".env.local"
        self.ollama = ollama
        self._cpu_amostra = None
        self._cpu_valor = None
        self._cpu_em = -math.inf
        self._gpu_valor = None
        self._gpu_em = -math.inf
        self._cpu_trava = threading.Lock()
        self._gpu_trava = threading.Lock()
        self._cotas_valor = None
        self._cotas_em = -math.inf
        self._cotas_trava = threading.Lock()

    def ambiente(self):
        texto = tentar(lambda: self.env.read_text(), "")
        return {**ler_env(texto), **os.environ}

    def usos(self, dev):
        """Leituras de scripts/flow/ver.py:usos, com raízes injetáveis e sem ANSI.
        Codex usa o último rate_limits do transcript mais recente, lendo só cotas.
        Não altera os globais do painel de terminal entre requisições concorrentes.
        """
        if dev == "claude":
            r = json.loads((self.cache / "claude-limites.json").read_text())["rate_limits"]
            return [{"janela": nome, "used_percentage": r[chave]["used_percentage"],
                     "resets_at": r[chave]["resets_at"]}
                    for nome, chave in (("5h", "five_hour"), ("7d", "seven_day"))]
        if dev == "gemini":
            grupos = json.loads((self.cache / "gemini-limites.json").read_text())["grupos"]
            return [{"janela": g["nome"], "used_percentage": 100 - g["restantePct"],
                     "resets_at": g["renovaEm"] / 1000} for g in grupos]
        arquivo = max(self.sessoes.glob("*/*/*/*.jsonl"), key=lambda p: p.stat().st_mtime)
        ultimo = None
        with arquivo.open(errors="ignore") as linhas:
            for linha in linhas:
                # Não carrega mensagens ou contexto das sessões no JSON da Central.
                if '"rate_limits"' not in linha:
                    continue
                try:
                    j = json.loads(linha)
                    r = j.get("payload", j).get("rate_limits")
                    if isinstance(r, dict) and r.get("primary") and r.get("secondary"):
                        ultimo = r
                except (ValueError, AttributeError):
                    continue
        if ultimo is None:
            return []
        return [{"janela": nome, "used_percentage": ultimo[chave]["used_percent"],
                 "resets_at": ultimo[chave]["resets_at"]}
                for nome, chave in (("5h", "primary"), ("7d", "secondary"))]

    def modelos(self):
        c = http.client.HTTPConnection(*self.ollama, timeout=1)
        try:
            c.request("GET", "/api/ps")
            r = c.getresponse()
            if r.status != 200:
                return {"online": False}
            j = json.loads(r.read(), parse_constant=lambda _: None)
            return {"online": True, "modelos": [
                {"nome": m.get("name") or m.get("model"), "vram": m.get("size_vram")}
                for m in j["models"]]}
        finally:
            c.close()

    def agentes(self):
        agentes = []
        for dev, nome in (("claude", "Claude"), ("codex", "Codex"), ("gemini", "Gemini")):
            usos = tentar(lambda: self.usos(dev), [])
            # Caches parciais ou números inválidos também viram estado vazio.
            usos = [u for u in usos if isinstance(u.get("used_percentage"), (int, float))
                    and math.isfinite(u["used_percentage"])
                    and isinstance(u.get("resets_at"), (str, int, float))
                    and (isinstance(u["resets_at"], str) or math.isfinite(u["resets_at"]))]
            # Trava de processo morto não conta (mesma regra de flow.ts:vivas).
            rodando = tentar(lambda: any(painel_dados.trava_viva(f) for f in
                                         [self.cache / f"rodando-{dev}", *self.cache.glob(f"rodando-{dev}-*")]))
            estado = "rodando" if rodando else "livre" if usos else "sem dados"
            agentes.append({"id": dev, "nome": nome, "estado": estado, "usos": usos})
        ollama = tentar(self.modelos, {"online": False})
        agentes.append({"id": "ollama", "nome": "Ollama · local", **ollama})
        return agentes

    def _amostra_cpu(self):
        with (self.proc / "stat").open() as f:
            valores = [int(v) for v in f.readline().split()[1:9]]
        if len(valores) < 4:
            raise ValueError("CPU indisponível")
        # guest/guest_nice já estão em user/nice; idle e iowait são inativos.
        total = sum(valores)
        inativo = valores[3] + (valores[4] if len(valores) > 4 else 0)
        return total, total - inativo

    def cpu(self):
        with self._cpu_trava:
            agora = time.monotonic()
            if agora - self._cpu_em < 1:
                return self._cpu_valor
            anterior = self._cpu_amostra
            if anterior is None:
                anterior = self._amostra_cpu()
                time.sleep(.05)
            atual = self._amostra_cpu()
            delta = atual[0] - anterior[0]
            self._cpu_valor = (round(max(0, min(100, 100 * (atual[1] - anterior[1]) / delta)), 1)
                               if delta > 0 else None)
            self._cpu_amostra, self._cpu_em = atual, agora
            return self._cpu_valor

    def ram(self):
        memoria = {}
        for linha in (self.proc / "meminfo").read_text().splitlines():
            chave, valor = linha.split(":", 1)
            if chave in ("MemTotal", "MemAvailable"):
                memoria[chave] = int(valor.split()[0])
        return round(100 * (1 - memoria["MemAvailable"] / memoria["MemTotal"]), 1)

    def disco(self):
        d = shutil.disk_usage(self.repo)
        return round(100 * d.used / d.total, 1)

    def gpu(self):
        with self._gpu_trava:
            agora = time.monotonic()
            if agora - self._gpu_em < 5:
                return self._gpu_valor
            def ler():
                p = subprocess.run(["nvidia-smi", "--query-gpu=utilization.gpu,memory.used,memory.total",
                                    "--format=csv,noheader,nounits"],
                                   capture_output=True, text=True, timeout=2, check=True)
                # Uma ou mais placas: uso médio e VRAM total (MiB).
                placas = [[float(n.strip()) for n in l.split(",")] for l in p.stdout.splitlines() if l.strip()]
                if not placas or any(len(g) != 3 or not all(math.isfinite(n) for n in g) for g in placas):
                    return None
                return {"used_percentage": round(sum(g[0] for g in placas) / len(placas), 1),
                        "memory_used": sum(g[1] for g in placas), "memory_total": sum(g[2] for g in placas)}
            self._gpu_valor, self._gpu_em = tentar(ler), agora
            return self._gpu_valor

    def rotina(self):
        vault = Path(self.ambiente().get("JARVIS_VAULT") or self.home / "Documentos/Obsidian Vault").expanduser()
        # Mesmo parse de lib/life.ts:routine; caminho fixo, sem escrita e sem seguir
        # atalhos para as áreas privadas ou para fora da pasta de rotina.
        pasta = vault / "rotina"
        arquivo = pasta / (datetime.now(BRASILIA).strftime("%Y-%m-%d") + ".md")
        if pasta.is_symlink() or arquivo.is_symlink():
            return None
        texto = tentar(lambda: arquivo.read_text())
        if texto is None:
            return None
        blocos = []
        for linha, texto_linha in enumerate(texto.split("\n")):
            m = ROTINA.match(texto_linha)
            if not m:
                continue
            tag = re.search(r"#([\w-]+)\s*$", m[4], flags=re.ASCII)
            blocos.append({"line": linha, "start": m[2].zfill(5), "end": m[3].zfill(5) if m[3] else None,
                           "text": re.sub(r"\s*#[\w-]+\s*$", "", m[4], flags=re.ASCII),
                           "tag": tag[1] if tag and tag[1] in TAGS else None, "done": m[1] != " "})
        return blocos

    def cotas(self):
        with self._cotas_trava:
            agora = time.monotonic()
            if agora - self._cotas_em >= 10:
                try:
                    p = subprocess.run(["node", str(self.repo / "scripts/flow/cotas.ts"), "--json"],
                                       capture_output=True, text=True, timeout=5, check=True)
                    dado = json.loads(p.stdout)
                    if not isinstance(dado, dict) or not isinstance(dado.get("janelas"), list):
                        raise ValueError("Leitura inválida")
                    if any(not isinstance(j, dict) for j in dado["janelas"]):
                        raise ValueError("Janela inválida")
                    self._cotas_valor = dado
                except (OSError, subprocess.SubprocessError, ValueError):
                    self._cotas_valor = {"janelas": [], "erro": "sem leitura"}
                self._cotas_em = agora
            # Recalcula a idade mesmo ao servir do cache.
            agora_ms = time.time() * 1000
            janelas = []
            for j in self._cotas_valor["janelas"]:
                lida, renova, usado = j.get("lidaEm"), j.get("renovaEm"), j.get("usado")
                valida = (j.get("estado") == "ok" and numero(lida) and 0 <= agora_ms - lida <= 15 * 60_000
                          and numero(renova) and renova > agora_ms and numero(usado) and usado >= 0)
                janelas.append({**j, "estado": "ok" if valida else "sem-leitura"})
            return {**self._cotas_valor, "janelas": janelas}

    def processos(self, n=5):
        processos = []
        for pid in self.proc.iterdir():
            if not pid.name.isdecimal():
                continue
            try:
                campos = dict(linha.split(":", 1) for linha in (pid / "status").read_text().splitlines() if ":" in linha)
                rss = int(campos["VmRSS"].split()[0])
                processos.append({"nome": campos["Name"].strip(), "mb": rss / 1024})
            except (OSError, KeyError, ValueError, IndexError):
                continue  # PID encerrado, sem permissão ou sem memória residente.
        return [{"nome": p["nome"], "mb": round(p["mb"], 1)}
                for p in sorted(processos, key=lambda p: p["mb"], reverse=True)[:n]]

    def dados(self):
        return {"agentes": tentar(self.agentes, []),
                "sistema": {"cpu": tentar(self.cpu), "ram": tentar(self.ram),
                            "disco": tentar(self.disco), "gpu": tentar(self.gpu),
                            "processos": tentar(self.processos, [])},
                "rotina": tentar(self.rotina)}

    def _pid_vivo(self, pid):
        if not isinstance(pid, int) or isinstance(pid, bool) or pid <= 0:
            return False
        try:
            os.kill(pid, 0)
        except PermissionError:
            pass  # O processo existe, mesmo sem permissão para sinalizá-lo.
        except (OSError, OverflowError):
            return False
        pasta = self.proc / str(pid)
        if not pasta.is_dir():
            return False
        texto = tentar(lambda: (pasta / "status").read_text(), "")
        return not re.search(r"^State:\s*Z\b", texto, re.MULTILINE)

    def _decisoes(self):
        registros = json.loads((self.repo / "data/execucoes.json").read_text())
        if not isinstance(registros, list):
            return []
        decisoes = []
        for r in registros:
            if not isinstance(r, dict) or r.get("tipo") != "rota":
                continue
            decisao = tentar(lambda: json.loads(r.get("msg", "")), {})
            rota = decisao.get("rota") if isinstance(decisao, dict) else None
            if rota not in ("chat", "flow", "esclarecer"):
                rota = None
            decisoes.append({"id": r.get("id"), "em": r.get("em") if numero(r.get("em")) else None,
                             "rota": rota, "status": r.get("status"), "msg": r.get("msg", "")})
        return sorted(decisoes, key=lambda d: d["em"] or 0, reverse=True)[:10]

    def _tarefas(self):
        registros = {}

        def guardar(r, origem):
            if not isinstance(r, dict):
                return
            tid = r.get("tid") or r.get("id")
            if not isinstance(tid, str) or not ID_TAREFA.fullmatch(tid):
                return
            # Publicações posteriores não repetem fases; preserva as anteriores.
            anterior = registros.get(tid, {})
            registros[tid] = {**anterior, **r, "id": tid, "origem": origem,
                              "fases": r.get("fases", anterior.get("fases", []))}

        historico = tentar(lambda: (self.cache / "historico.jsonl").read_text(), "")
        for linha in historico.splitlines():
            guardar(tentar(lambda: json.loads(linha)), "historico")
        # Estados aguardando aprovação também vivem no cache, sem processo ativo.
        for arquivo in tentar(lambda: sorted(self.cache.glob("*.json")), []):
            r = tentar(lambda: json.loads(arquivo.read_text()))
            if isinstance(r, dict) and isinstance(r.get("pedido"), str) and "base" in r:
                tid = arquivo.stem
                if tid not in registros:
                    guardar({**r, "id": tid}, "estado")
        for arquivo in tentar(lambda: sorted(self.cache.glob("rodando-*")), []):
            r = tentar(lambda: json.loads(arquivo.read_text()))
            if isinstance(r, dict):
                tid = r.get("tid")
                # Um marcador obsoleto não substitui um resultado já registrado.
                if tid not in registros or self._pid_vivo(r.get("pid")):
                    guardar(r, "rodando")
        return list(registros.values())

    def _pipeline(self, r, fases, estado, fim_aberto):
        dev = r.get("dev") or "claude"
        fornecedores = {"especificação": "claude", "pesquisa": "gemini", "dev": dev,
                        "gate": "local", "revisão": "claude" if dev == "codex" else "codex",
                        "correção": dev, "aprovação": "voce"}
        regs = [(fase_de(f["fase"]), f) for f in fases if fase_de(f["fase"])]
        ultimo = regs[-1][0] if regs else fase_de(r.get("fase", ""))
        encerrada = estado != "rodando"
        falha = estado in ("falhou", "interrompida", "recusada")
        alvo = "aprovação" if estado == "recusada" else fase_de(r.get("fase", "")) or ultimo
        gate_falhou = estado == "falhou" and r.get("gateOk") is False and any(id == "gate" for id, _ in regs)
        if gate_falhou:
            alvo = "gate"
        elif estado == "falhou" and r.get("revisaoOk") is False and regs:
            alvo = "revisão"
        nos = []
        for i, id in enumerate(ORDEM):
            deste = [f for nome, f in regs if nome == id]
            valor = "pendente"
            if deste:
                valor = "ok" if deste[-1]["fim"] is not None or encerrada else "rodando"
            elif regs and not (gate_falhou and i > ORDEM.index("gate")) and id in ("especificação", "pesquisa", "revisão", "correção") and (
                    encerrada or (ultimo and i < ORDEM.index(ultimo))):
                valor = "pulado"
            if id == "aprovação":
                valor = "rodando" if estado == "aprovacao" else "ok" if estado == "aprovada" else "pendente"
            if falha and id == alvo:
                valor = "falhou"
            fornecedor = deste[-1].get("fornecedor") if deste else fornecedores[id]
            fornecedor = fornecedor or fornecedores[id]
            nos.append({"id": id, "fornecedor": fornecedor, "inicial": INICIAIS.get(fornecedor, "?"),
                        "estado": valor, "dur": sum(max(0, (f["fim"] if f["fim"] is not None else fim_aberto) - f["inicio"])
                                                     for f in deste) if deste else None,
                        **({"volta": "gate"} if id == "correção" else {})})
        return nos

    def _tarefa(self, r, agora):
        fases = [dict(f) for f in r.get("fases", []) if isinstance(f, dict)
                 and isinstance(f.get("fase"), str) and numero(f.get("inicio"))
                 and (f.get("fim") is None or numero(f["fim"]))]
        for f in fases:
            f.setdefault("fim", None)
        iniciou = bool(fases) or numero(r.get("inicio"))
        motivo = r.get("resultado") or r.get("bloqueio") or ""
        if r["origem"] == "rodando":
            estado = "rodando" if self._pid_vivo(r.get("pid")) else "interrompida"
            if estado == "interrompida":
                if not iniciou:
                    motivo = "Não chegou a iniciar; o processo saiu antes da primeira fase."
                elif fases:
                    motivo = f"Execução interrompida durante {fases[-1]['fase']}; o processo não está mais ativo."
                else:
                    motivo = "Execução interrompida antes da primeira fase registrada; o processo não está mais ativo."
        elif r["origem"] == "historico":
            estado = "falhou" if re.search(r"não rodou|falh|bloquead|interromp", motivo, re.I) else (
                "aprovada" if motivo.startswith("aprovada") else "recusada" if motivo.startswith("recusada") else "falhou")
        else:
            estado = "falhou" if r.get("gateOk") is False or r.get("revisaoOk") is False or r.get("bloqueio") else "aprovacao"
            # Automático sem marcador vivo não significa que ainda esteja executando.
            if r.get("automatico") and estado == "aprovacao":
                estado, motivo = "interrompida", "Integração automática sem processo ativo."
        em = tentar(lambda: datetime.fromisoformat(r["em"].replace("Z", "+00:00")).timestamp() * 1000)
        inicio = r.get("inicio") if numero(r.get("inicio")) else min((f["inicio"] for f in fases), default=0)
        # Sem processo vivo, só sabemos o último instante registrado. Nunca o polling.
        fim_aberto = agora if estado == "rodando" else max(
            em or 0, inicio, max((f["fim"] if f["fim"] is not None else f["inicio"] for f in fases), default=inicio))
        segmentos = []
        for f in fases:
            tipo = "preparando" if f["fase"].lower().startswith("preparando") else fase_de(f["fase"])
            # Mesmos tipos de lib/ia-fases.ts (pesquisa participa só do pipeline).
            if tipo not in ("preparando", "especificação", "dev", "gate", "revisão", "correção"):
                continue
            segmentos.append({**f, "tipo": tipo,
                              "dur": max(0, (f["fim"] if f["fim"] is not None else fim_aberto) - f["inicio"])})
        # A fase pretendida no marcador não prova execução sem início registrado.
        registro_pipeline = r if iniciou or estado != "interrompida" else {**r, "fase": ""}
        return {"id": r["id"], "pedido": r.get("pedido") or "Pedido não registrado",
                "dev": r.get("dev"), "projeto": r.get("projeto"), "nivel": r.get("nivel"),
                "estado": estado, "iniciou": iniciou, "motivo": motivo, "em": em or inicio,
                "fases": fases, "pipeline": self._pipeline(registro_pipeline, fases, estado, fim_aberto),
                "segmentos": segmentos, "duracao": sum(s["dur"] for s in segmentos)}

    def _log(self, tid):
        if not tid:
            return ""
        pasta = self.cache / "logs"
        if pasta.is_symlink():
            return ""
        arquivo = pasta / (tid + ".log")
        if not arquivo.is_file() or arquivo.is_symlink():
            return ""
        fd = os.open(arquivo, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
        with os.fdopen(fd, "rb") as f:
            info = os.fstat(f.fileno())
            if not stat.S_ISREG(info.st_mode):
                return ""
            f.seek(max(0, info.st_size - 16 * 1024))
            texto = f.read(16 * 1024).decode("utf-8", errors="ignore")
        return ANSI.sub("", texto)

    def orquestrador(self, agora=None, id=None):
        """Leitura local do Flow; nenhuma ação, nenhum dado de demonstração."""
        agora = time.time() * 1000 if agora is None else agora
        tarefas = []
        for registro in tentar(self._tarefas, []):
            t = tentar(lambda: self._tarefa(registro, agora))
            if t:
                tarefas.append(t)
        tarefas.sort(key=lambda t: t["em"], reverse=True)
        maior = max(1, *(t["duracao"] for t in tarefas)) if tarefas else 1
        for t in tarefas:
            t["escala"] = maior
        agentes = tentar(self.agentes, [])
        for a in agentes:
            fornecedor = "local" if a["id"] == "ollama" else a["id"]
            ativos = [n for t in tarefas if t["estado"] == "rodando" for n in t["pipeline"]
                      if n["fornecedor"] == fornecedor and n["estado"] == "rodando"]
            a["carga"] = len(ativos)
            a["papeis"] = list(dict.fromkeys(n["id"] for n in ativos))
            a["estado"] = "rodando" if ativos else "livre" if a.get("usos") else "sem dados"
        alvo = id or next((t["id"] for t in tarefas if t["estado"] == "rodando"),
                          tarefas[0]["id"] if tarefas else None)
        return {"agora": agora, "tarefas": tarefas, "maior": maior, "agentes": agentes,
                "roteamento": {"jev": {"timeout_ms": 3000, "confianca": .85},
                               "fallback": "qwen2.5:7b", "destinos": ["chat", "flow", "esclarecer"],
                               "decisoes": tentar(self._decisoes, [])},
                "sistema": {"cpu": tentar(self.cpu), "ram": tentar(self.ram), "gpu": tentar(self.gpu)},
                "log": {"id": alvo, "texto": tentar(lambda: self._log(alvo), "")}}


CENTRAL = CentralDados()
JARVIS = ("127.0.0.1", 3000)


def daemon_voz_ativo():
    """O estado em memória do Next não prova que o daemon continua vivo."""
    try:
        p = subprocess.run(["systemctl", "--user", "is-active", "jarvis-voz"],
                           capture_output=True, text=True, timeout=2, check=False)
        return p.returncode == 0 and p.stdout.strip() == "active"
    except (OSError, subprocess.SubprocessError):
        return False


def dados_voz(conteudo):
    estado = json.loads(conteudo)
    campos = ("fase", "ouvi", "resposta", "em", "mudo", "nivel")
    if not isinstance(estado, dict) or any(c not in estado for c in campos):
        raise ValueError("Estado da voz indisponível")
    return {**{c: estado[c] for c in campos}, "daemon": daemon_voz_ativo()}


def dados_painel() -> dict:
    """Mesmos dados do painel de terminal, em JSON (sem caminhos de arquivo)."""
    cab, linhas = painel_dados.falta()
    sessoes = [
        {"estado": e, "idade": ida, "mb": round(mb, 1), "projeto": proj, "titulo": tit}
        for e, ida, mb, proj, tit, _ in painel_dados.sessoes()
    ]
    return {
        "flow": [
            {"pedido": p, "dev": d, "ultima": u, "fase": f}
            for p, d, u, f in painel_dados.flow_rodando()
        ],
        "fases": list(painel_dados.FASES_FLOW),
        "handoff": {"titulo": cab, "linhas": linhas},
        "sessoes": sessoes,
    }


class Handler(BaseHTTPRequestHandler):
    def _enviar(self, codigo: int, tipo: str, corpo: bytes, headers=()) -> None:
        self.send_response(codigo)
        self.send_header("Content-Type", tipo)
        self.send_header("Content-Length", str(len(corpo)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        for chave, valor in headers:
            self.send_header(chave, valor)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(corpo)

    def _json(self, codigo, dados):
        self._enviar(codigo, "application/json; charset=utf-8",
                     json.dumps(dados, ensure_ascii=False, allow_nan=False).encode())

    def _local(self):
        # O proxy assina pedidos: não pode aceitar outro site usando localhost
        # como intermediário (CSRF ou DNS rebinding).
        porta = self.server.server_address[1]
        hosts = {f"127.0.0.1:{porta}", f"localhost:{porta}"}
        if self.headers.get("Host", "") not in hosts:
            self._json(403, {"error": "Host não permitido"})
            return False
        origem = self.headers.get("Origin")
        if origem and origem not in {f"http://{h}" for h in hosts}:
            self._json(403, {"error": "Origem não permitida"})
            return False
        # same-site cobre outra porta em localhost: só a própria tela (same-origin) ou navegação direta.
        if self.headers.get("Sec-Fetch-Site") in ("cross-site", "same-site"):
            self._json(403, {"error": "Origem não permitida"})
            return False
        return True

    def _projetos_flow(self):
        projetos = json.loads((CENTRAL.repo / "scripts/flow/projetos.json").read_text())
        if not isinstance(projetos, dict):
            raise ValueError("Catálogo inválido")
        return projetos

    def _cabecalho_desktop(self):
        """Toda rota de operação (GET ou POST) exige X-Jarvis-Desktop: 1, exatamente uma vez."""
        if self.headers.get_all("X-Jarvis-Desktop", []) != ["1"]:
            self._json(403, {"error": "Cabeçalho X-Jarvis-Desktop obrigatório"})
            return False
        return True

    def _corpo_json(self):
        """Lê o JSON de um POST protegido (até 8 KB). Responde o erro e devolve CORPO_RECUSADO se inválido
        (None é o JSON válido null e segue para a validação de campos)."""
        if self.headers.get("Content-Type", "").split(";", 1)[0].strip().lower() != "application/json":
            self._json(415, {"error": "Envie application/json"})
            return CORPO_RECUSADO
        if self.headers.get_all("Transfer-Encoding", []):
            self._json(400, {"error": "Transferência não suportada; use Content-Length"})
            return CORPO_RECUSADO
        try:
            tamanhos = self.headers.get_all("Content-Length", [])
            if len(tamanhos) != 1 or not re.fullmatch(r"[0-9]+", tamanhos[0]):
                raise ValueError()
            tamanho = int(tamanhos[0])
        except ValueError:
            self._json(400, {"error": "Tamanho inválido"})
            return CORPO_RECUSADO
        if tamanho > 8 * 1024:
            self._json(413, {"error": "Corpo acima de 8 KB"})
            return CORPO_RECUSADO
        self.connection.settimeout(5)
        try:
            corpo = self.rfile.read(tamanho)
            if len(corpo) != tamanho:
                raise ValueError()
            return json.loads(corpo)
        except (OSError, ValueError):
            self._json(400, {"error": "JSON inválido ou corpo incompleto"})
            return CORPO_RECUSADO

    def _flow_operacao(self):
        if not self._cabecalho_desktop():
            return
        raiz = FLOW_ROOT
        aprovacoes = []
        try:
            finais = {}
            try:
                linhas = (raiz / "historico.jsonl").read_text().splitlines()
            except OSError:
                linhas = []
            for linha in linhas:
                try:
                    h = json.loads(linha)
                    finais[h.get("id")] = h.get("resultado")
                except (ValueError, AttributeError):
                    pass
            for arq in sorted(raiz.glob("t*.json")):
                try:
                    t = json.loads(arq.read_text())
                except (OSError, ValueError):
                    continue
                tid = arq.stem
                if (not isinstance(t, dict) or not ID_FLOW.fullmatch(tid) or t.get("bloqueio")
                        or not t.get("gateOk") or (t.get("nivel") != "P" and not t.get("revisaoOk"))
                        or t.get("automatico") or finais.get(tid) in ("aprovada", "recusada")):
                    continue
                sha = t.get("gateSha")
                if isinstance(sha, str) and SHA_FLOW.fullmatch(sha):
                    aprovacoes.append({"id": tid, "sha": sha, "pedido": str(t.get("pedido", ""))[:300],
                                       "projeto": str(t.get("projeto", ""))})
        except OSError:
            pass
        self._json(200, {"autoAprovar": (raiz / "auto-aprovar").exists(),
                         "filaPausada": (raiz / "fila-pausada").exists(),
                         "aprovacoes": aprovacoes})

    def _flow_acao(self, caminho):
        if not self._cabecalho_desktop():
            return
        dados = self._corpo_json()
        if dados is CORPO_RECUSADO:
            return
        raiz = FLOW_ROOT
        if not isinstance(dados, dict):
            self._json(400, {"error": "Corpo inválido"})
            return
        campos = {"/dados/flow/aprovar": {"id", "sha"}, "/dados/flow/recusar": {"id"},
                  "/dados/flow/reenfileirar": {"id"}, "/dados/flow/interruptor": {"ligado"}}.get(caminho, set())
        if set(dados) != campos:
            self._json(400, {"error": "Campos inválidos"})
            return
        tid = dados.get("id")
        if "id" in campos and not (isinstance(tid, str) and ID_FLOW.fullmatch(tid)):
            self._json(400, {"error": "Identificador inválido"})
            return
        if "sha" in campos and not (isinstance(dados["sha"], str) and SHA_FLOW.fullmatch(dados["sha"])):
            self._json(400, {"error": "SHA inválido"})
            return
        if "ligado" in campos and not isinstance(dados["ligado"], bool):
            self._json(400, {"error": "Valor inválido"})
            return
        try:
            if caminho == "/dados/flow/interruptor":
                alvo = raiz / "auto-aprovar"
                if dados["ligado"]:
                    raiz.mkdir(parents=True, exist_ok=True)
                    alvo.touch()
                else:
                    alvo.unlink(missing_ok=True)
            elif caminho in ("/dados/servico/pausar-fila", "/dados/servico/retomar-fila"):
                alvo = raiz / "fila-pausada"
                if caminho.endswith("pausar-fila"):
                    raiz.mkdir(parents=True, exist_ok=True)
                    alvo.touch()
                else:
                    alvo.unlink(missing_ok=True)
            elif caminho == "/dados/flow/reenfileirar":
                r = subprocess.run(["node", "scripts/flow/reenfileirar.ts", tid], cwd=CENTRAL.repo,
                                   shell=False, env=ambiente_limpo(), stdin=subprocess.DEVNULL,
                                   capture_output=True, text=True, timeout=20)
                if r.returncode != 0:
                    self._json(409, {"error": (r.stderr.strip().splitlines() or ["Não reenfileirei"])[-1][:300]})
                    return
            else:
                if caminho == "/dados/flow/aprovar":
                    argv = ["npm", "run", "--silent", "flow", "--", "aprovar", tid, dados["sha"]]
                    cwd = CENTRAL.repo
                elif caminho == "/dados/flow/recusar":
                    argv = ["npm", "run", "--silent", "flow", "--", "recusar", tid]
                    cwd = CENTRAL.repo
                else:  # /dados/servico/reiniciar
                    argv = ["systemctl", "--user", "restart", "jarvis"]
                    cwd = None
                recolher_processo(subprocess.Popen(argv, cwd=cwd, shell=False, env=ambiente_limpo(),
                                                   stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                                                   stderr=subprocess.DEVNULL, start_new_session=True))
                self._json(202, {"ok": True})
                return
        except (OSError, subprocess.SubprocessError):
            self._json(500, {"error": "Não consegui executar a ação"})
            return
        self._json(200, {"ok": True})

    def _flow_nova(self):
        if not self._cabecalho_desktop():
            return
        dados = self._corpo_json()
        if dados is CORPO_RECUSADO:
            return
        try:
            projetos = self._projetos_flow()
        except (OSError, ValueError):
            self._json(500, {"error": "Catálogo de projetos indisponível"})
            return
        argv = validar_pedido(dados, projetos)
        if isinstance(argv, str):
            self._json(400, {"error": argv})
            return
        # Não herdar segredos do servidor para o CLI e seus agentes.
        try:
            processo = subprocess.Popen(argv, cwd=CENTRAL.repo, shell=False, env=ambiente_limpo(),
                                        stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                                        stderr=subprocess.DEVNULL, start_new_session=True)
            recolher_processo(processo)
        except OSError:
            self._json(500, {"error": "Não consegui iniciar a tarefa no Flow"})
            return
        self._json(202, {"ok": True})

    def _proxy(self, destino=None, transformar=None, site=False):
        # HTTPConnection não segue redirecionamentos: o cookie nunca sai do Jarvis.
        if self.headers.get("Transfer-Encoding"):
            self._json(400, {"error": "Transferência não suportada; use Content-Length"})
            return
        try:
            tamanhos = self.headers.get_all("Content-Length", [])
            tamanho = int(tamanhos[0]) if tamanhos else 0
            if tamanho < 0 or len(tamanhos) > 1:
                raise ValueError()
        except ValueError:
            self._json(400, {"error": "Tamanho inválido"})
            return
        if tamanho > MAX_CORPO:
            self._json(413, {"error": "Corpo acima de 64 KB"})
            return
        self.connection.settimeout(150)
        try:
            corpo = self.rfile.read(tamanho)
            if len(corpo) != tamanho:
                raise ValueError()
        except (OSError, ValueError):
            self._json(400, {"error": "Corpo incompleto"})
            return
        ambiente = CENTRAL.ambiente()
        segredo = ambiente.get("JARVIS_SESSION_SECRET")
        if not segredo:
            self._json(502, {"error": "Autenticação do Jarvis indisponível"})
            return
        conexao = http.client.HTTPConnection(*JARVIS, timeout=150)
        bloqueados = HOP | {"host", "cookie", "origin", "content-length", "expect",
                            "x-forwarded-host", "x-forwarded-proto", "forwarded"}
        bloqueados |= {v.strip().lower() for h in self.headers.get_all("Connection", []) for v in h.split(",")}
        headers = {k: v for k, v in self.headers.items() if k.lower() not in bloqueados}
        headers.update({"Cookie": "jarvis_auth=" + cookie(segredo, int(time.time() * 1000)),
                        "Origin": "http://127.0.0.1:3000"})
        try:
            conexao.request(self.command, destino or self.path, body=corpo, headers=headers)
            resposta = conexao.getresponse()
            conteudo = resposta.read()
            if transformar is not None:
                if resposta.status != 200:
                    raise ValueError("Jarvis indisponível")
                conteudo = json.dumps(transformar(conteudo), ensure_ascii=False, allow_nan=False).encode()
            removidos = HOP | {"set-cookie", "content-length", "content-type", "cache-control",
                                "x-content-type-options", "server", "date"}
            removidos |= {v.strip().lower() for h in resposta.headers.get_all("Connection", []) for v in h.split(",")}
            finais = [(k, v) for k, v in resposta.getheaders() if k.lower() not in removidos]
            if site and 300 <= resposta.status < 400:
                finais = [(k, v) for k, v in finais if k.lower() != "location"]
                for local in resposta.headers.get_all("Location", []):
                    alvo = urlsplit(urljoin("http://127.0.0.1:3000" + self.path, local))
                    if (alvo.scheme != "http" or alvo.netloc != "127.0.0.1:3000"
                            or not caminho_site(alvo.path)):
                        raise ValueError("Redirecionamento fora das áreas do Site")
                    relativo = alvo.path + ("?" + alvo.query if alvo.query else "")
                    relativo += "#" + alvo.fragment if alvo.fragment else ""
                    finais.append(("Location", relativo))
            if site and resposta.getheader("Content-Type", "").split(";", 1)[0].strip().lower() == "text/html":
                # Outra política CSP é cumulativa: preserva as restrições do upstream.
                finais.extend([("Content-Security-Policy", "frame-ancestors 'self'"),
                               ("X-Frame-Options", "SAMEORIGIN")])
            self._enviar(resposta.status, resposta.getheader("Content-Type", "application/json"), conteudo, finais)
        except (OSError, ValueError, http.client.HTTPException):
            # ValueError: cabeçalho/caminho do cliente que o http.client não consegue codificar.
            self._json(502, {"error": "Jarvis indisponível"})
        finally:
            conexao.close()

    def do_GET(self) -> None:
        if not self._local():
            return
        caminho = self.path.split("?", 1)[0]
        if caminho.startswith("/api/"):
            self._proxy()
        elif caminho == "/":
            self.send_response(302)
            self.send_header("Location", "/central.html")
            self.end_headers()
        elif caminho == "/dados/painel":
            try:
                corpo = json.dumps(dados_painel(), ensure_ascii=False).encode()
            except Exception:
                self._json(500, {"error": "Painel indisponível"})
                return
            self._enviar(200, "application/json; charset=utf-8", corpo)
        elif caminho == "/dados/central":
            self._json(200, CENTRAL.dados())
        elif caminho == "/dados/cotas":
            if self._cabecalho_desktop():
                self._json(200, CENTRAL.cotas())
        elif caminho == "/dados/voz":
            self._proxy("/api/voz/estado", transformar=dados_voz)
        elif caminho == "/dados/rotina":
            self._proxy("/api/rotina")
        elif caminho == "/dados/agenda":
            self._proxy("/api/agenda" + (("?" + self.path.split("?", 1)[1]) if "?" in self.path else ""))
        elif caminho == "/dados/carro":
            self._proxy("/api/carro")
        elif caminho == "/dados/ultron":
            self._proxy("/api/ultron")
        elif caminho == "/dados/projetos":
            self._proxy("/api/projetos")
        elif caminho == "/dados/flow/projetos":
            try:
                self._json(200, list(self._projetos_flow()))
            except (OSError, ValueError):
                self._json(500, {"error": "Catálogo de projetos indisponível"})
        elif caminho == "/dados/flow/operacao":
            self._flow_operacao()
        elif caminho == "/dados/orquestrador":
            params = parse_qs(urlsplit(self.path).query, keep_blank_values=True)
            ids = params.get("id")
            if ids is not None and (len(ids) != 1 or not ID_TAREFA.fullmatch(ids[0])):
                self._json(400, {"error": "Identificador inválido"})
                return
            self._json(200, CENTRAL.orquestrador(id=ids[0] if ids else None))
        elif caminho in ("/favicon.png", "/favicon.ico"):
            self._enviar(200, "image/png", (TELAS / "favicon.png").read_bytes())
        elif caminho == "/veiculo.png":
            try:
                corpo = (TELAS / "veiculo.png").read_bytes()
            except FileNotFoundError:
                self._enviar(404, "text/plain; charset=utf-8", b"nao encontrado")
                return
            self._enviar(200, "image/png", corpo)
        elif caminho == "/menu.js":
            self._enviar(200, "text/javascript; charset=utf-8", (TELAS / "menu.js").read_bytes())
        elif caminho == "/obsidiana.css":
            self._enviar(200, "text/css; charset=utf-8", (TELAS / "obsidiana.css").read_bytes())
        elif caminho in TELAS_ANTIGAS:
            self._enviar(302, "text/plain; charset=utf-8", b"", [("Location", TELAS_ANTIGAS[caminho])])
        elif caminho in TELAS_DO_DIA:
            self._enviar(302, "text/plain; charset=utf-8", b"", [("Location", TELAS_DO_DIA[caminho])])
        elif (m := NOME_TELA.match(caminho)) and (TELAS / m.group(1)).is_file():
            self._enviar(200, "text/html; charset=utf-8", (TELAS / m.group(1)).read_bytes())
        elif caminho_site(caminho):
            self._proxy(site=True)
        else:
            self._enviar(404, "text/plain; charset=utf-8", b"nao encontrado")

    def do_HEAD(self) -> None:
        if self.path.split("?", 1)[0] == "/menu.js":
            self.do_GET()
        else:
            self._metodo_nao_permitido()

    def do_POST(self) -> None:
        if not self._local():
            return
        caminho = self.path.split("?", 1)[0]
        if caminho.startswith("/api/"):
            self._proxy()
        elif caminho_site(caminho):
            self._proxy(site=True)
        elif caminho == "/dados/google/conectar":
            # O OAuth precisa de um navegador real (a chave só aceita voltar para 127.0.0.1:3000).
            try:
                processo = subprocess.Popen(["xdg-open", "http://127.0.0.1:3000/api/google"], stdin=subprocess.DEVNULL,
                                            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                                            start_new_session=True)
                recolher_processo(processo)
                self._json(200, {"ok": True})
            except OSError:
                self._json(500, {"error": "Não consegui abrir o navegador. Abra http://127.0.0.1:3000/api/google."})
        elif caminho == "/dados/flow/nova":
            self._flow_nova()
        elif caminho in ACOES_OPERACAO:
            self._flow_acao(caminho)
        else:
            self._json(404, {"error": "Não encontrado"})

    def _metodo_nao_permitido(self):
        self._enviar(405, "application/json; charset=utf-8",
                     b'{"error":"Metodo nao permitido"}', [("Allow", "GET, POST")])

    def __getattr__(self, nome):
        if nome.startswith("do_"):
            return self._metodo_nao_permitido
        raise AttributeError(nome)

    def log_message(self, *args) -> None:
        pass


def main() -> None:
    srv = ThreadingHTTPServer((HOST, PORTA), Handler)
    print(f"Jarvis desktop em http://{HOST}:{PORTA}")
    try:
        srv.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        srv.server_close()


if __name__ == "__main__":
    main()
