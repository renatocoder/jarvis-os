"""Testes do servidor desktop: python3 -m unittest desktop/test_servidor.py
Tudo em diretório temporário: o HOME e o HANDOFF reais nunca são lidos."""
import http.client
import hashlib
import hmac
import io
import json
import os
import re
import socket
import sys
import tempfile
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import servidor  # noqa: E402


class ServidorEmMemoria:
    """Transporte alternativo para jaulas sem sockets; executa o parser HTTP real."""
    servidores = {}

    def __init__(self, endereco, handler):
        self.server_port = 20000 + len(self.servidores)
        self.server_address = (endereco[0], self.server_port)
        self.handler = handler
        self.fim = threading.Event()
        self.fechado = False
        self.servidores[self.server_port] = self

    def serve_forever(self, poll_interval=.01):
        self.fim.wait()

    def shutdown(self):
        self.fim.set()

    def server_close(self):
        self.fechado = True


class ConexaoEmMemoria:
    def __init__(self, host, port=None, timeout=None):
        self.srv = ServidorEmMemoria.servidores[port]

    def request(self, method, url, body=None, headers=None):
        if self.srv.fechado:
            raise ConnectionRefusedError()
        corpo = body.encode() if isinstance(body, str) else body or b""
        h = {"Host": "127.0.0.1:" + str(self.srv.server_port), **(headers or {})}
        if corpo and not any(k.lower() == "content-length" for k in h):
            h["Content-Length"] = str(len(corpo))
        bruto = (method + " " + url + " HTTP/1.1\r\n" + "".join(
            k + ": " + v + "\r\n" for k, v in h.items()) + "\r\n").encode() + corpo

        class Canal:
            def __init__(self, entrada):
                self.entrada, self.saida = io.BytesIO(entrada), io.BytesIO()

            def makefile(self, *args):
                return self.entrada

            def sendall(self, dados):
                self.saida.write(dados)

            def settimeout(self, valor):
                pass

        canal = Canal(bruto)
        self.srv.handler(canal, ("127.0.0.1", 0), self.srv)
        self.resposta = http.client.HTTPResponse(Canal(canal.saida.getvalue()), method=method)
        self.resposta.begin()

    def getresponse(self):
        return self.resposta

    def close(self):
        pass


def setUpModule():
    global ThreadingHTTPServer, _transporte
    _transporte = None
    try:
        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
    except PermissionError:
        ThreadingHTTPServer = ServidorEmMemoria
        _transporte = patch.object(http.client, "HTTPConnection", ConexaoEmMemoria)
        _transporte.start()


def tearDownModule():
    if _transporte:
        _transporte.stop()


def jsonl(caminho: Path, titulo: str, idade_s: float) -> None:
    caminho.parent.mkdir(parents=True, exist_ok=True)
    caminho.write_text(json.dumps({"type": "ai-title", "aiTitle": titulo}) + "\n")
    t = time.time() - idade_s
    os.utime(caminho, (t, t))


class TesteServidor(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        raiz = Path(cls.tmp.name)
        home, repo = raiz / "home", raiz / "repo"
        repo.mkdir()
        (repo / "HANDOFF.md").write_text(
            "# H\n\n## Sessão de teste\n- **Falta**: coisa A\n- **Próximo**: coisa B\n- **Pendências**: nada\n"
        )
        proj = home / ".claude" / "projects" / "-home-usuario-projetos-jarvis"
        jsonl(proj / "a.jsonl", "Sessão ativa", 60)
        jsonl(proj / "b.jsonl", "Sessão parada", 3 * 3600)
        jsonl(proj / "c.jsonl", "Sessão velha", 5 * 86400)
        flow = home / ".cache" / "jarvis-flow"
        (flow / "logs").mkdir(parents=True)
        (flow / "rodando-claude-abc").write_text(json.dumps({"pid": os.getpid()}))
        (flow / "rodando-claude-morta").write_text(json.dumps({"pid": 2**22 + 12345}))
        (flow / "rodando-claude-vazia").write_text("")
        (flow / "logs" / "abc.log").write_text("iniciando\ngate rodando\n")
        (flow / "historico.jsonl").write_text(json.dumps({"id": "abc", "pedido": "Pedido de teste"}) + "\n")

        cls.orig = (servidor.painel_dados.HOME, servidor.painel_dados.RAIZ)
        servidor.painel_dados.HOME, servidor.painel_dados.RAIZ = home, repo
        cls.srv = ThreadingHTTPServer(("127.0.0.1", 0), servidor.Handler)
        cls.porta = cls.srv.server_address[1]
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()
        cls.srv.server_close()
        servidor.painel_dados.HOME, servidor.painel_dados.RAIZ = cls.orig
        cls.tmp.cleanup()

    def get(self, caminho):
        c = http.client.HTTPConnection("127.0.0.1", self.porta, timeout=5)
        c.request("GET", caminho)
        r = c.getresponse()
        return r.status, r.getheader("Location"), r.read()

    def test_raiz_redireciona(self):
        status, loc, _ = self.get("/")
        self.assertEqual((status, loc), (302, "/central.html"))

    def test_dados_painel(self):
        status, _, corpo = self.get("/dados/painel")
        self.assertEqual(status, 200)
        d = json.loads(corpo)
        self.assertEqual({s["estado"] for s in d["sessoes"]}, {"ativa", "parada", "apagar"})
        self.assertEqual(len(d["flow"]), 1)  # travas de processo morto ou vazias não contam
        self.assertEqual(d["flow"][0]["pedido"], "Pedido de teste")
        self.assertEqual(d["flow"][0]["fase"], 3)
        self.assertEqual(len(d["handoff"]["linhas"]), 3)
        self.assertNotIn("/home/", json.dumps(d["sessoes"]))

    def test_nada_e_apagado(self):
        self.get("/dados/painel")
        proj = Path(self.tmp.name) / "home" / ".claude" / "projects" / "-home-usuario-projetos-jarvis"
        self.assertEqual(len(list(proj.glob("*.jsonl"))), 3)

    def test_tela_e_404(self):
        status, loc, corpo = self.get("/painel.html")
        self.assertEqual((status, loc, corpo), (302, "/controle.html", b""))
        self.assertEqual(self.get("/../servidor.py")[0], 404)
        self.assertEqual(self.get("/inexistente.html")[0], 404)


class JarvisFalso(BaseHTTPRequestHandler):
    """Destino local sem autenticação real; registra o que o proxy enviou."""
    def responder(self):
        corpo = self.rfile.read(int(self.headers.get("Content-Length", 0)))
        self.server.recebidos.append((self.command, self.path, dict(self.headers), corpo))
        codigo, dados = self.server.resposta
        if self.path == "/api/ps":
            codigo, dados = self.server.ollama
        bruto = dados if isinstance(dados, bytes) else json.dumps(dados).encode()
        self.send_response(codigo)
        self.send_header("Content-Type", getattr(self.server, "tipo_resposta", "application/json"))
        self.send_header("Content-Length", str(len(bruto)))
        self.send_header("Set-Cookie", "jarvis_auth=nao-pode-sair; HttpOnly")
        self.send_header("Connection", "X-Privado, keep-alive")
        self.send_header("X-Privado", "remover")
        self.send_header("Keep-Alive", "timeout=5")
        self.send_header("X-Jarvis", "preservar")
        for chave, valor in getattr(self.server, "resposta_headers", []):
            self.send_header(chave, valor)
        self.end_headers()
        self.wfile.write(bruto)

    do_GET = do_POST = responder

    def log_message(self, *args):
        pass


class TesteCentral(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.raiz = Path(self.tmp.name)
        self.repo, self.home = self.raiz / "repo", self.raiz / "home"
        self.vault, self.proc = self.raiz / "vault", self.raiz / "proc"
        self.cache, self.sessoes = self.raiz / "limites", self.raiz / "sessoes"
        for p in (self.repo, self.home, self.vault / "rotina", self.proc, self.cache, self.sessoes):
            p.mkdir(parents=True, exist_ok=True)
        self.env = self.repo / ".env.local"
        self.segredo = "segredo-exclusivo-do-teste"
        self.env.write_text(f'JARVIS_SESSION_SECRET="{self.segredo}"\nJARVIS_VAULT="{self.vault}"\n')
        self.proc.joinpath("stat").write_text("cpu 100 0 50 800 50 0 0 0 999 999\n")
        self.proc.joinpath("meminfo").write_text("MemTotal: 10000 kB\nMemFree: 100 kB\nMemAvailable: 2500 kB\n")
        self.ambiente = patch.dict(os.environ, {}, clear=True)
        self.ambiente.start()
        self.addCleanup(self.ambiente.stop)
        self.jarvis = ThreadingHTTPServer(("127.0.0.1", 0), JarvisFalso)
        self.jarvis.recebidos = []
        self.jarvis.resposta = (200, {"ok": True})
        self.jarvis.ollama = (503, {"error": "offline"})
        self.iniciar(self.jarvis)
        destino = self.jarvis.server_address
        self.dados = servidor.CentralDados(repo=self.repo, home=self.home, cache=self.cache,
                                          sessoes=self.sessoes, proc=self.proc, env=self.env,
                                          ollama=destino)
        self.globais = patch.multiple(servidor, CENTRAL=self.dados, JARVIS=destino)
        self.globais.start()
        self.addCleanup(self.globais.stop)
        self.nvidia = patch.object(servidor.subprocess, "run", side_effect=FileNotFoundError)
        self.nvidia_run = self.nvidia.start()
        self.addCleanup(self.nvidia.stop)
        self.srv = ThreadingHTTPServer(("127.0.0.1", 0), servidor.Handler)
        self.iniciar(self.srv)

    def iniciar(self, srv):
        t = threading.Thread(target=lambda: srv.serve_forever(poll_interval=.01), daemon=True)
        t.start()
        def fechar():
            srv.shutdown()
            srv.server_close()
            t.join(timeout=2)
        self.addCleanup(fechar)

    def pedir(self, metodo="GET", caminho="/dados/central", corpo=None, headers=None):
        c = http.client.HTTPConnection(*self.srv.server_address, timeout=5)
        try:
            c.request(metodo, caminho, body=corpo, headers=headers or {})
            r = c.getresponse()
            return r.status, {k.lower(): v for k, v in r.getheaders()}, r.read()
        finally:
            c.close()

    def central(self):
        status, _, corpo = self.pedir()
        self.assertEqual(status, 200)
        self.assertNotIn(self.segredo.encode(), corpo)
        self.assertNotIn(str(self.raiz).encode(), corpo)
        return json.loads(corpo)

    def cotas(self):
        self.cache.joinpath("claude-limites.json").write_text(json.dumps({"rate_limits": {
            "five_hour": {"used_percentage": 23, "resets_at": 1793260000},
            "seven_day": {"used_percentage": 41, "resets_at": 1793860000}}}))
        self.cache.joinpath("gemini-limites.json").write_text(json.dumps({"grupos": [
            {"nome": "Pro", "restantePct": 72, "renovaEm": 1793270000000}]}))
        arquivo = self.sessoes / "2026/10/29/sessao.jsonl"
        arquivo.parent.mkdir(parents=True)
        def evento(pct):
            return json.dumps({"type": "event_msg", "payload": {"rate_limits": {
                "primary": {"used_percent": pct, "window_minutes": 300, "resets_at": 1793280000},
                "secondary": {"used_percent": 59, "window_minutes": 10080, "resets_at": 1793890000}}}})
        arquivo.write_text(evento(5) + '\n{"payload":{"message":"privado"}}\n' + evento(36) + '\n{"payload":{"rate_limits":null}}\n')

    def test_agenda_repassa_o_mes(self):
        self.pedir("GET", "/dados/agenda?mes=2026-12")
        self.assertEqual(self.jarvis.recebidos[-1][:2], ("GET", "/api/agenda?mes=2026-12"))
        self.pedir("GET", "/dados/agenda")
        self.assertEqual(self.jarvis.recebidos[-1][:2], ("GET", "/api/agenda"))

    def test_google_conectar_abre_o_navegador(self):
        with patch("subprocess.Popen") as popen:
            status, _, corpo = self.pedir("POST", "/dados/google/conectar", b"{}", {"Content-Type": "application/json"})
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(corpo), {"ok": True})
        self.assertEqual(popen.call_args[0][0], ["xdg-open", "http://127.0.0.1:3000/api/google"])

    def test_central_cotas_e_estados_reais(self):
        self.cotas()
        self.cache.joinpath("rodando-codex-teste").write_text(json.dumps({"pid": os.getpid()}))
        d = self.central()
        agentes = {a["id"]: a for a in d["agentes"]}
        self.assertEqual(agentes["claude"]["usos"], [
            {"janela": "5h", "used_percentage": 23, "resets_at": 1793260000},
            {"janela": "7d", "used_percentage": 41, "resets_at": 1793860000}])
        self.assertEqual(agentes["codex"]["usos"], [
            {"janela": "5h", "used_percentage": 36, "resets_at": 1793280000},
            {"janela": "7d", "used_percentage": 59, "resets_at": 1793890000}])
        self.assertEqual(agentes["gemini"]["usos"], [
            {"janela": "Pro", "used_percentage": 28, "resets_at": 1793270000}])
        self.assertEqual(agentes["claude"]["estado"], "livre")
        self.assertEqual(agentes["codex"]["estado"], "rodando")
        self.assertNotIn("privado", json.dumps(d))

    def test_trava_morta_nao_conta_como_rodando(self):
        self.cotas()
        for nome, conteudo in (("rodando-claude-a", ""), ("rodando-claude-b", '{"pid": 0}'),
                               ("rodando-claude-c", '{"pid": -1}'), ("rodando-claude-d", '{"pid": true}'),
                               ("rodando-claude-e", json.dumps({"pid": 2**22 + 12345})),
                               ("rodando-codex-a", "lixo")):
            self.cache.joinpath(nome).write_text(conteudo)
        agentes = {a["id"]: a for a in self.central()["agentes"]}
        self.assertEqual(agentes["claude"]["estado"], "livre")
        self.assertEqual(agentes["codex"]["estado"], "livre")
        # trava sem tid (rodando-<dev>) também vale, quando viva
        self.cache.joinpath("rodando-claude").write_text(json.dumps({"pid": os.getpid()}))
        self.assertEqual({a["id"]: a for a in self.central()["agentes"]}["claude"]["estado"], "rodando")

    def test_trava_zumbi_pid_enorme_e_ilegivel(self):
        pd = servidor.painel_dados
        f = self.cache / "rodando-claude-z"
        f.write_text('{"pid": 9223372036854775807}')
        self.assertFalse(pd.trava_viva(f))  # sem OverflowError
        pid = os.fork()
        if pid == 0:
            os._exit(0)
        try:
            for _ in range(100):  # espera virar zumbi
                if open(f"/proc/{pid}/stat").read().rpartition(")")[2].split()[0] == "Z":
                    break
                time.sleep(0.01)
            f.write_text(json.dumps({"pid": pid}))
            self.assertFalse(pd.trava_viva(f))
        finally:
            os.waitpid(pid, 0)
            f.unlink()
        self.assertFalse(pd.trava_viva(self.cache / "nao-existe"))

    def test_proxy_recusa_same_site_e_cabecalho_nao_latin1(self):
        self.assertEqual(self.pedir(caminho="/api/avisos", headers={"Sec-Fetch-Site": "same-site"})[0], 403)
        self.assertEqual(self.jarvis.recebidos, [])
        self.assertEqual(self.pedir(caminho="/api/avisos", headers={"Sec-Fetch-Site": "same-origin"})[0], 200)
        c = http.client.HTTPConnection(*self.srv.server_address, timeout=5)
        c.putrequest("GET", "/api/avisos")
        c.putheader("X-Teste", "ç".encode("latin-1"))
        c.endheaders()
        self.assertIn(c.getresponse().status, (200, 502))  # nunca derruba a conexão
        c.close()

    def test_sem_caches(self):
        for a in self.central()["agentes"][:3]:
            self.assertEqual(a["usos"], [])
            self.assertEqual(a["estado"], "sem dados")

    def test_falhas_independentes(self):
        self.cotas()
        self.cache.joinpath("claude-limites.json").write_text("inválido")
        self.proc.joinpath("meminfo").unlink()
        with patch.object(self.dados, "disco", side_effect=OSError):
            d = self.central()
        self.assertEqual(d["agentes"][0]["usos"], [])
        self.assertEqual(d["agentes"][1]["usos"][0]["used_percentage"], 36)
        self.assertIsNone(d["sistema"]["ram"])
        self.assertIsNone(d["sistema"]["disco"])

    def test_cpu_delta_ram_available_e_cache(self):
        def segunda(_):
            self.proc.joinpath("stat").write_text("cpu 150 0 100 900 50 0 0 0 999 999\n")
        with patch.object(servidor.time, "sleep", side_effect=segunda):
            self.assertEqual(self.dados.cpu(), 50)
        self.proc.joinpath("stat").unlink()
        self.assertEqual(self.dados.cpu(), 50)  # cache de 1 s, sem reler /proc
        self.assertEqual(self.dados.ram(), 75)  # MemFree daria 99%
        self.dados._cpu_em = -float("inf")
        self.proc.joinpath("stat").write_text("cpu 175 0 125 1000 100 0 0 0\n")
        self.assertEqual(self.dados.cpu(), 25)

    def test_disco_da_raiz_do_repo(self):
        from collections import namedtuple
        uso = namedtuple("Uso", "total used free")(1000, 700, 300)
        with patch.object(servidor.shutil, "disk_usage", return_value=uso) as disk:
            self.assertEqual(self.central()["sistema"]["disco"], 70)
            disk.assert_called_once_with(self.repo)

    def test_gpu_ausente_csv_e_cache(self):
        self.assertIsNone(self.central()["sistema"]["gpu"])
        self.nvidia_run.side_effect = None
        self.nvidia_run.return_value = servidor.subprocess.CompletedProcess([], 0, "42, 1024, 8192\n", "")
        self.dados._gpu_em = -float("inf")
        g = self.central()["sistema"]["gpu"]
        self.assertEqual(g, {"used_percentage": 42, "memory_used": 1024, "memory_total": 8192})
        chamadas = self.nvidia_run.call_count
        self.assertEqual(self.dados.gpu(), g)
        self.assertEqual(self.nvidia_run.call_count, chamadas)
        self.assertEqual(self.nvidia_run.call_args.kwargs["timeout"], 2)
        self.nvidia_run.return_value.stdout = "[N/A], 1, 2\n"
        self.dados._gpu_em = -float("inf")
        self.assertIsNone(self.dados.gpu())

    def leitura_cotas(self, **alteracoes):
        agora = time.time() * 1000
        return {"em": {}, "janelas": [{"fornecedor": "claude", "janela": "5h", "usado": 50,
                "renovaEm": agora + 3 * 3600_000, "lidaEm": agora, "estado": "ok", **alteracoes}]}

    def resposta_cotas(self):
        status, _, corpo = self.pedir(caminho="/dados/cotas", headers={"X-Jarvis-Desktop": "1"})
        self.assertEqual(status, 200)
        return json.loads(corpo)

    def test_cotas_exige_cabecalho(self):
        self.assertEqual(self.pedir(caminho="/dados/cotas")[0], 403)
        self.assertEqual(self.pedir(caminho="/dados/cotas", headers={"X-Jarvis-Desktop": "0"})[0], 403)
        self.nvidia_run.assert_not_called()

    def test_cotas_json_real_cache_e_argv_sem_shell(self):
        dado = self.leitura_cotas()
        self.nvidia_run.side_effect = None
        self.nvidia_run.return_value = servidor.subprocess.CompletedProcess([], 0, json.dumps(dado), "")
        self.assertEqual(self.resposta_cotas(), dado)
        self.assertEqual(self.resposta_cotas(), dado)
        self.nvidia_run.assert_called_once()
        args, kwargs = self.nvidia_run.call_args
        self.assertEqual(args[0], ["node", str(self.repo / "scripts/flow/cotas.ts"), "--json"])
        self.assertIsInstance(args[0], list)
        self.assertNotIn("shell", kwargs)
        self.assertEqual(kwargs["timeout"], 5)
        self.assertTrue(kwargs["capture_output"])
        # Cache expira em 10 s e nunca conserva leitura anterior após falha.
        self.dados._cotas_em -= 11
        self.nvidia_run.side_effect = servidor.subprocess.TimeoutExpired(args[0], 5)
        self.assertEqual(self.resposta_cotas(), {"janelas": [], "erro": "sem leitura"})

    def test_cotas_velhas_ausentes_e_renovadas(self):
        self.nvidia_run.side_effect = None
        agora = time.time() * 1000
        for alteracoes in ({"lidaEm": agora - 16 * 60_000}, {"lidaEm": None},
                           {"renovaEm": agora - 1}, {"usado": None}):
            with self.subTest(alteracoes=alteracoes):
                self.dados._cotas_em = -float("inf")
                dado = self.leitura_cotas(**alteracoes)
                self.nvidia_run.return_value = servidor.subprocess.CompletedProcess([], 0, json.dumps(dado), "")
                self.assertEqual(self.resposta_cotas()["janelas"][0]["estado"], "sem-leitura")
        # Até uma leitura que vence durante os 10 s do cache é webappda.
        dado = self.leitura_cotas(lidaEm=agora - 15 * 60_000 + 5000)
        self.dados._cotas_em = -float("inf")
        self.nvidia_run.return_value.stdout = json.dumps(dado)
        self.assertEqual(self.resposta_cotas()["janelas"][0]["estado"], "ok")
        with patch.object(servidor.time, "time", return_value=(agora + 6000) / 1000):
            self.assertEqual(self.resposta_cotas()["janelas"][0]["estado"], "sem-leitura")

    def test_cotas_falhas_sao_200_sem_dados(self):
        for erro in (FileNotFoundError(), servidor.subprocess.TimeoutExpired(["node"], 5),
                     servidor.subprocess.CalledProcessError(1, ["node"])):
            with self.subTest(erro=erro):
                self.dados._cotas_em = -float("inf")
                self.nvidia_run.side_effect = erro
                self.assertEqual(self.resposta_cotas(), {"janelas": [], "erro": "sem leitura"})
        self.nvidia_run.side_effect = None
        for texto in ("inválido", "null", "[]", "{}", '{"janelas":[null]}'):
            with self.subTest(texto=texto):
                self.dados._cotas_em = -float("inf")
                self.nvidia_run.return_value = servidor.subprocess.CompletedProcess([], 0, texto, "")
                self.assertEqual(self.resposta_cotas(), {"janelas": [], "erro": "sem leitura"})

    def test_processos_proc_ordena_e_tolera_pid_sumindo(self):
        for pid, texto in (("11", "Name:\tpequeno\nVmRSS:\t1024 kB\n"),
                           ("22", "Name:\tmaior\nVmRSS:\t8192 kB\n"),
                           ("33", "Name:\tkernel\n"), ("44", None)):
            pasta = self.proc / pid
            pasta.mkdir()
            if texto:
                (pasta / "status").write_text(texto)
        original = Path.read_text
        def ler(caminho, *args, **kwargs):
            if caminho == self.proc / "44/status":
                caminho.parent.rmdir()  # PID some depois da enumeração de /proc.
                raise FileNotFoundError()
            return original(caminho, *args, **kwargs)
        with patch.object(Path, "read_text", ler):
            self.assertEqual(self.dados.processos(), [{"nome": "maior", "mb": 8.0}, {"nome": "pequeno", "mb": 1.0}])
        self.assertEqual(self.dados.processos(1), [{"nome": "maior", "mb": 8.0}])
        self.assertEqual(self.central()["sistema"]["processos"], self.dados.processos())
        with patch.object(self.dados, "processos", side_effect=OSError):
            self.assertEqual(self.central()["sistema"]["processos"], [])

    def test_ollama_offline_e_modelos(self):
        self.assertFalse(self.central()["agentes"][-1]["online"])
        self.jarvis.ollama = (200, {"models": [{"name": "modelo-local", "size_vram": 2048}]})
        a = self.central()["agentes"][-1]
        self.assertTrue(a["online"])
        self.assertEqual(a["modelos"], [{"nome": "modelo-local", "vram": 2048}])
        with patch.object(servidor.http.client, "HTTPConnection", side_effect=ConnectionRefusedError):
            self.assertEqual(self.dados.agentes()[-1]["online"], False)

    def test_rotina_parse_e_ausencia(self):
        self.assertIsNone(self.central()["rotina"])
        hoje = servidor.datetime.now(servidor.BRASILIA).strftime("%Y-%m-%d")
        arquivo = self.vault / "rotina" / (hoje + ".md")
        arquivo.write_text("# Dia\n- [ ] 7:00–08:00 Café #refeicao\n- [x] 09:00 Estudar #prioridade\n- [X] 10:00-11:00 Ler #desconhecida\n")
        self.assertEqual(self.central()["rotina"], [
            {"line": 1, "start": "07:00", "end": "08:00", "text": "Café", "tag": "refeicao", "done": False},
            {"line": 2, "start": "09:00", "end": None, "text": "Estudar", "tag": "prioridade", "done": True},
            {"line": 3, "start": "10:00", "end": "11:00", "text": "Ler", "tag": None, "done": True}])
        self.assertIn("- [ ]", arquivo.read_text())  # somente leitura
        arquivo.unlink()
        privado = self.vault / "privado"
        privado.mkdir()
        privado.joinpath("privado.md").write_text("não deve ler")
        arquivo.symlink_to(privado / "privado.md")
        self.assertIsNone(self.central()["rotina"])

    def test_data_brasilia(self):
        from datetime import datetime, timezone
        class Relogio:
            @staticmethod
            def now(tz):
                return datetime(2026, 10, 30, 1, 0, tzinfo=timezone.utc).astimezone(tz)
        arquivo = self.vault / "rotina/2026-10-29.md"
        arquivo.write_text("- [ ] 22:00 Dormir\n")
        with patch.object(servidor, "datetime", Relogio):
            self.assertEqual(self.dados.rotina()[0]["text"], "Dormir")

    def test_proxy_get_cookie_valido_origin_e_query(self):
        headers = {"Cookie": "jarvis_auth=falso; outro=privado", "Origin": f"http://127.0.0.1:{self.srv.server_port}"}
        status, _, corpo = self.pedir(caminho="/api/avisos?pagina=2", headers=headers)
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(corpo), {"ok": True})
        metodo, caminho, recebidos, _ = self.jarvis.recebidos[-1]
        h = {k.lower(): v for k, v in recebidos.items()}
        self.assertEqual((metodo, caminho), ("GET", "/api/avisos?pagina=2"))
        self.assertEqual(h["origin"], "http://127.0.0.1:3000")
        self.assertTrue(h["cookie"].startswith("jarvis_auth="))
        exp, assinatura = h["cookie"].removeprefix("jarvis_auth=").split(".")
        esperada = hmac.new(self.segredo.encode(), exp.encode(), hashlib.sha256).hexdigest()
        self.assertTrue(hmac.compare_digest(assinatura, esperada))
        self.assertGreater(int(exp), time.time() * 1000)
        self.assertNotIn("falso", h["cookie"])
        self.assertNotIn("outro", h["cookie"])

    def test_rotina_rota_dados_e_proxy_de_escrita(self):
        dados = {"date": "2026-10-29", "now": "22:00", "rotina": [], "habitos": [], "tarefas": []}
        self.jarvis.resposta = (200, dados)
        status, headers, corpo = self.pedir(caminho="/dados/rotina")
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(corpo), dados)
        self.assertEqual(headers["cache-control"], "no-store")
        self.assertEqual(self.jarvis.recebidos[-1][:2], ("GET", "/api/rotina"))
        self.assertTrue(self.jarvis.recebidos[-1][2]["Cookie"].startswith("jarvis_auth="))
        pedido = json.dumps({"tipo": "habito", "key": "agua", "date": dados["date"], "done": True}).encode()
        self.jarvis.resposta = (409, {"error": "O dia mudou. Atualize a rotina."})
        status, _, corpo = self.pedir("POST", "/api/rotina", pedido, {"Content-Type": "application/json"})
        self.assertEqual(status, 409)
        self.assertEqual(self.jarvis.recebidos[-1][:2], ("POST", "/api/rotina"))
        self.assertEqual(self.jarvis.recebidos[-1][3], pedido)
        self.assertIn("dia mudou", json.loads(corpo)["error"])

    def test_rotina_offline_nao_inventa_dados_e_mantem_protecao_local(self):
        self.jarvis.shutdown()
        self.jarvis.server_close()
        self.assertEqual(self.pedir(caminho="/dados/rotina")[0], 502)
        for headers in ({"Host": "site-externo.invalid"}, {"Origin": "https://site-externo.invalid"}):
            self.assertEqual(self.pedir(caminho="/dados/rotina", headers=headers)[0], 403)

    def _rota_dados_base(self, nome):
        dados = {"itens": []}
        self.jarvis.resposta = (200, dados)
        status, headers, corpo = self.pedir(caminho="/dados/" + nome)
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(corpo), dados)
        self.assertEqual(headers["cache-control"], "no-store")
        self.assertEqual(self.jarvis.recebidos[-1][:2], ("GET", "/api/" + nome))
        self.assertTrue(self.jarvis.recebidos[-1][2]["Cookie"].startswith("jarvis_auth="))
        for headers in ({"Host": "site-externo.invalid"}, {"Origin": "https://site-externo.invalid"}):
            self.assertEqual(self.pedir(caminho="/dados/" + nome, headers=headers)[0], 403)
        self.jarvis.shutdown()
        self.jarvis.server_close()
        self.assertEqual(self.pedir(caminho="/dados/" + nome)[0], 502)

    def test_agenda_rota_dados(self):
        self._rota_dados_base("agenda")

    def test_carro_rota_dados(self):
        self._rota_dados_base("carro")

    def test_ultron_rota_dados(self):
        self._rota_dados_base("ultron")

    def test_projetos_rota_dados(self):
        self._rota_dados_base("projetos")

    def test_projetos_proxy_sem_query_e_erro_do_jarvis(self):
        self.jarvis.resposta = (503, {"error": "Não foi possível carregar os projetos."})
        status, headers, corpo = self.pedir(caminho="/dados/projetos?ignorar=sim")
        self.assertEqual(status, 503)
        self.assertEqual(json.loads(corpo), {"error": "Não foi possível carregar os projetos."})
        self.assertEqual(headers["cache-control"], "no-store")
        self.assertEqual(self.jarvis.recebidos[-1][:2], ("GET", "/api/projetos"))

    def test_ultron_proxy_sem_query_e_erro_do_jarvis(self):
        self.jarvis.resposta = (503, {"error": "Ultron indisponível"})
        status, _, corpo = self.pedir(caminho="/dados/ultron?ignorar=sim")
        self.assertEqual(status, 503)
        self.assertEqual(json.loads(corpo), {"error": "Ultron indisponível"})
        self.assertEqual(self.jarvis.recebidos[-1][:2], ("GET", "/api/ultron"))

    def _html_base(self, nome):
        status, _, corpo = self.pedir(caminho="/" + nome + ".html")
        self.assertEqual(status, 200)
        html = corpo.decode()
        self.assertIn("/dados/" + nome, html)
        self.assertEqual(html.count('<script src="/menu.js"></script>'), 1)
        self.assertNotIn('aria-current="page"', html)
        self.assertNotIn("/api/rotina", html)

    def test_agenda_html(self):
        # O HTML legado fica no disco; a rota agora é um redirecionamento.
        status, headers, _ = self.pedir(caminho="/agenda.html")
        self.assertEqual(status, 302)
        self.assertEqual(headers["location"], "/dia.html")
        html = (servidor.TELAS / "agenda.html").read_text()
        self.assertIn("/dados/agenda", html)
        self.assertEqual(html.count('<script src="/menu.js"></script>'), 1)
        self.assertNotIn('aria-current="page"', html)
        self.assertNotIn("/api/rotina", html)

    @unittest.skip("tela aposentada → controle.html")
    def test_projetos_html_somente_leitura_e_sem_rede_externa(self):
        self._html_base("projetos")
        html = self.pedir(caminho="/projetos.html")[2].decode()
        self.assertIn("fetch('/dados/projetos',{cache:'no-store',signal:AbortSignal.timeout(10000)})", html)
        self.assertIn("textContent", html)
        self.assertNotIn("innerHTML", html)
        self.assertNotIn("/api/projetos", html)
        self.assertNotRegex(html, r"https?://|method:\s*['\"](?:POST|PUT|PATCH|DELETE)")
        for texto in ("Nenhum projeto disponível.", "Nenhuma tarefa neste projeto.", "Commit indisponível.",
                      "America/Sao_Paulo", "Gate: ", 'role="alert"', 'role="status"'):
            self.assertIn(texto, html)

    @unittest.skip("tela aposentada → controle.html")
    def test_ultron_html(self):
        self._html_base("ultron")
        html = self.pedir(caminho="/ultron.html")[2].decode()
        self.assertIn("'Dia '+j.dia+' de '+j.prazo", html)
        self.assertIn("Nenhuma tarefa do Flow nos projetos ultron-lp e ultron-videos.", html)
        self.assertNotIn("/api/ultron", html)
        self.assertNotIn("innerHTML", html)
        self.assertIn("fetch('/dados/ultron',{cache:'no-store'", html)
        self.assertIn("repeat(auto-fit,minmax(", html)
        for campo in ("estado", "restantes", "parada", "leads", "contatados", "respostas",
                      "demos", "meta-demos", "vendas", "receita"):
            self.assertRegex(html, r'id="' + campo + r'">—</')

    def test_carro_html(self):
        self._html_base("carro")
        _, _, corpo = self.pedir(caminho="/carro.html")
        html = corpo.decode()
        self.assertIn('src="/veiculo.png"', html)
        self.assertIn('alt="Veículo, vista lateral"', html)
        self.assertNotIn('<svg class="veiculo"', html)
        nomes = {"motor": "Motor", "pneus": "Pneus", "freios": "Freios", "bateria": "Bateria",
                 "oleo": "Óleo", "suspensao": "Suspensão", "escapamento": "Escapamento"}
        pontos = re.findall(r'<svg\b([^>]*\bdata-comp="([^"]+)"[^>]*)>(.*?)</svg>', html, re.S)
        self.assertEqual(len(pontos), 8)
        self.assertEqual({comp for _, comp, _ in pontos}, set(nomes))
        for comp in nomes:
            self.assertEqual(html.count('data-comp="' + comp + '"'), 2 if comp == "pneus" else 1)
            self.assertIn('id="ponto-' + comp + '"', html)
        for atributos, comp, conteudo in pontos:
            with self.subTest(componente=comp):
                self.assertIn('tabindex="0"', atributos)
                self.assertIn('class="ponto estado-sem-dado"', atributos)
                self.assertIn('<title>' + nomes[comp] + ': sem dado</title>', conteudo)
        self.assertIn('Neutro: ok · Ciano: atenção · Vermelho: vencido · Cinza: sem dado', html)

    def test_menu_js_servido(self):
        status, h, corpo = self.pedir(caminho="/menu.js")
        self.assertEqual(status, 200)
        self.assertEqual(h["content-type"], "text/javascript; charset=utf-8")
        self.assertEqual(h["x-content-type-options"], "nosniff")
        self.assertEqual(h["cache-control"], "no-store")
        self.assertEqual(int(h["content-length"]), len(corpo))
        js = corpo.decode()
        for texto in ("aria-current", "'page'", "currentScript.replaceWith(nav)",
                      "setAttribute('aria-label', 'Seções')"):
            self.assertIn(texto, js)
        status, head, vazio = self.pedir("HEAD", "/menu.js")
        self.assertEqual(status, 200)
        self.assertEqual(vazio, b"")
        for chave in ("content-type", "content-length", "cache-control", "x-content-type-options"):
            self.assertEqual(head[chave], h[chave])

    def test_menu_js_seis_itens(self):
        status, _, corpo = self.pedir(caminho="/menu.js")
        self.assertEqual(status, 200)
        js = corpo.decode()
        itens = re.search(r"const ITENS = \[(.*?)\n  \];", js, re.S).group(1)
        ids = re.findall(r"\bid:\s*'([^']+)'", itens)
        self.assertEqual(ids, ["central", "controle", "dia", "site", "carro", "voz"])
        self.assertEqual(itens.count('<svg aria-hidden="true"'), 6)
        self.assertIn("id: 'voz', rotulo: 'Voz'", itens)
        self.assertNotIn("Em breve", js)
        for tela in ids:
            with self.subTest(tela=tela):
                self.assertEqual(self.pedir(caminho="/" + tela + ".html")[0], 200)

    def test_telas_usam_menu_unico(self):
        for tela in ("central", "controle", "dia", "carro", "voz"):
            with self.subTest(tela=tela):
                status, _, corpo = self.pedir(caminho="/" + tela + ".html")
                self.assertEqual(status, 200)
                html = corpo.decode()
                self.assertEqual(html.count('<script src="/menu.js"></script>'), 1)
                self.assertEqual(len(re.findall(r'<script\b[^>]*\bsrc="/menu.js"[^>]*>', html)), 1)
                self.assertNotIn('<nav', html)
                self.assertNotIn('aria-current="page"', html)
                fonte = {"controle": "orquestrador", "dia": "rotina"}.get(tela, tela)
                self.assertIn('/dados/' + fonte, html)

    def test_rotina_html_e_menus(self):
        for tela in ("central", "controle", "dia", "carro", "voz"):
            status, _, corpo = self.pedir(caminho="/" + tela + ".html")
            self.assertEqual(status, 200)
            self.assertIn(b'<script src="/menu.js"></script>', corpo)
        menu = self.pedir(caminho="/menu.js")[2].decode()
        for destino in ("central", "controle", "dia", "carro", "voz"):
            self.assertIn("id: '%s'" % destino, menu)
        _, _, corpo = self.pedir(caminho="/dia.html")
        self.assertIn(b"/dados/rotina", corpo)
        self.assertIn(b"/api/rotina", corpo)
        self.assertIn(b'<script src="/menu.js"></script>', corpo)

    def estado_voz(self):
        return {"fase": "falando", "ouvi": "Teste de transcrição", "resposta": "Teste de resposta",
                "em": 1793270400000, "mudo": False, "nivel": .42}

    def test_telas_do_dia_redirecionam_e_html_novo_reune_as_fontes(self):
        for nome in ("rotina", "agenda"):
            with self.subTest(tela=nome):
                status, headers, corpo = self.pedir(caminho=f"/{nome}.html")
                self.assertEqual(status, 302)
                self.assertEqual(headers["location"], "/dia.html")
                self.assertEqual(corpo, b"")
                self.assertTrue((servidor.TELAS / f"{nome}.html").is_file())
        status, _, corpo = self.pedir(caminho="/dia.html")
        self.assertEqual(status, 200)
        for trecho in (b'<script src="/menu.js"></script>', b"/dados/rotina", b"/dados/agenda", b"/obsidiana.css"):
            self.assertIn(trecho, corpo)

    def test_voz_rota_campos_e_cookie_assinado_sem_cookie_do_cliente(self):
        estado = self.estado_voz()
        self.jarvis.resposta = (200, {**estado, "substituida": False, "daemon": False})
        with patch.object(servidor, "daemon_voz_ativo", return_value=True) as daemon:
            codigo, headers, corpo = self.pedir(caminho="/dados/voz", headers={
                "Cookie": "jarvis_auth=falso; outro=privado",
                "Origin": f"http://127.0.0.1:{self.srv.server_port}"})
        self.assertEqual(codigo, 200)
        self.assertEqual(json.loads(corpo), {**estado, "daemon": True})
        self.assertEqual(headers["cache-control"], "no-store")
        self.assertNotIn("set-cookie", headers)
        daemon.assert_called_once_with()
        metodo, caminho, recebidos, _ = self.jarvis.recebidos[-1]
        self.assertEqual((metodo, caminho), ("GET", "/api/voz/estado"))
        h = {k.lower(): v for k, v in recebidos.items()}
        self.assertEqual(h["origin"], "http://127.0.0.1:3000")
        exp, assinatura = h["cookie"].removeprefix("jarvis_auth=").split(".")
        esperada = hmac.new(self.segredo.encode(), exp.encode(), hashlib.sha256).hexdigest()
        self.assertTrue(hmac.compare_digest(assinatura, esperada))
        self.assertGreater(int(exp), time.time() * 1000)
        self.assertNotIn("falso", h["cookie"])
        self.assertNotIn("outro", h["cookie"])

    def test_voz_daemon_systemctl_apenas_active_e_timeout_de_dois_segundos(self):
        self.jarvis.resposta = (200, self.estado_voz())
        for saida, retorno, esperado in (("active\n", 0, True), ("inactive\n", 3, False),
                                         ("failed\n", 3, False), ("activating\n", 0, False),
                                         ("active\ninactive\n", 0, False), ("active\n", 1, False),
                                         ("", 0, False)):
            with self.subTest(saida=saida, retorno=retorno):
                resultado = servidor.subprocess.CompletedProcess([], retorno, saida, "")
                with patch.object(servidor.subprocess, "run", return_value=resultado) as run:
                    codigo, _, corpo = self.pedir(caminho="/dados/voz")
                self.assertEqual(codigo, 200)
                self.assertIs(json.loads(corpo)["daemon"], esperado)
                run.assert_called_once_with(["systemctl", "--user", "is-active", "jarvis-voz"],
                                            capture_output=True, text=True, timeout=2, check=False)
        for erro in (FileNotFoundError(), OSError("systemd indisponível"),
                     servidor.subprocess.TimeoutExpired("systemctl", 2),
                     servidor.subprocess.CalledProcessError(1, "systemctl")):
            with self.subTest(erro=type(erro).__name__):
                with patch.object(servidor.subprocess, "run", side_effect=erro):
                    codigo, _, corpo = self.pedir(caminho="/dados/voz")
                self.assertEqual(codigo, 200)
                self.assertIs(json.loads(corpo)["daemon"], False)

    def test_voz_daemon_para_mesmo_com_ultimo_estado_no_next(self):
        estado = self.estado_voz()
        self.jarvis.resposta = (200, estado)
        with patch.object(servidor, "daemon_voz_ativo", side_effect=[True, False]):
            primeiro = json.loads(self.pedir(caminho="/dados/voz")[2])
            segundo = json.loads(self.pedir(caminho="/dados/voz")[2])
        self.assertEqual(primeiro, {**estado, "daemon": True})
        self.assertEqual(segundo, {**estado, "daemon": False})

    def test_voz_next_fora_do_ar(self):
        self.jarvis.shutdown()
        self.jarvis.server_close()
        codigo, _, corpo = self.pedir(caminho="/dados/voz")
        self.assertEqual(codigo, 502)
        self.assertEqual(json.loads(corpo), {"error": "Jarvis indisponível"})

    def test_voz_falha_do_next_e_estado_invalido_nao_viram_conexao(self):
        for resposta in ((503, {"error": "offline"}), (401, {"error": "não autorizado"}),
                         (302, {}), (200, {}), (200, [])):
            with self.subTest(resposta=resposta):
                self.jarvis.resposta = resposta
                codigo, _, corpo = self.pedir(caminho="/dados/voz")
                self.assertEqual(codigo, 502)
                self.assertEqual(json.loads(corpo), {"error": "Jarvis indisponível"})

    def test_voz_recusa_host_e_origem_estranhos(self):
        for headers in ({"Host": "site-externo.invalid"}, {"Origin": "https://site-externo.invalid"},
                        {"Sec-Fetch-Site": "cross-site"}, {"Sec-Fetch-Site": "same-site"}):
            with self.subTest(headers=headers):
                self.assertEqual(self.pedir(caminho="/dados/voz", headers=headers)[0], 403)
        self.assertEqual(self.jarvis.recebidos, [])

    def test_voz_comandos_pausar_e_ouvir(self):
        for acao in ("pausar", "ouvir"):
            with self.subTest(acao=acao):
                pedido = json.dumps({"acao": acao}).encode()
                codigo, _, _ = self.pedir("POST", "/api/voz/comando", pedido,
                                          {"Content-Type": "application/json"})
                self.assertEqual(codigo, 200)
                self.assertEqual(self.jarvis.recebidos[-1][:2], ("POST", "/api/voz/comando"))
                self.assertEqual(json.loads(self.jarvis.recebidos[-1][3]), {"acao": acao})

    def test_voz_html_rotas_acessibilidade_e_sem_exemplos(self):
        codigo, _, corpo = self.pedir(caminho="/voz.html")
        self.assertEqual(codigo, 200)
        html = corpo.decode()
        for texto in ("/dados/voz", "/api/voz/comando", '"pausar"', '"ouvir"',
                      'aria-label="Pausar"', 'aria-label="Ouvir"', 'role="status"',
                      'prefers-reduced-motion', '<script src="/menu.js"></script>',
                      'Nenhuma fala ouvida', 'Microfone mudo'):
            self.assertIn(texto, html)
        for exemplo in ("Você tem dois prazos amanhã", "Quer que eu leia?", "Quais são meus prazos de amanhã?",
                        "Diga “hey Jarvis” ou bata duas palmas.", "Pop-up de voz · mesma janela, quatro fases"):
            self.assertNotIn(exemplo, html)
        self.assertIn("await fn();setTimeout(() => repetir(fn,ms),ms)", html)
        self.assertIn("repetir(atualizarVoz,250)", html)

    def test_voz_fases_tem_parametros_exatos_do_design(self):
        html = self.pedir(caminho="/voz.html")[2].decode()
        fases = re.search(r"const FASES=\{(.*?)\n\};", html, re.S).group(1)
        esperadas = {"espera": (320, 62, .10, .45, 30, "Em espera"),
                     "ouvindo": (560, 84, .22, 1, 70, "Ouvindo"),
                     "pensando": (560, 74, .06, .8, 120, "Processando"),
                     "falando": (620, 88, .34, 1, 50, "Falando")}
        self.assertEqual(set(re.findall(r"(\w+):\{", fases)), set(esperadas))
        for nome, (*numeros, rotulo) in esperadas.items():
            with self.subTest(fase=nome):
                parametros = re.search(rf"{nome}:\{{([^}}]+)\}}", fases).group(1)
                valores = [float(re.search(rf"\b{chave}:([\d.]+)", parametros).group(1))
                           for chave in ("n", "r", "ruido", "brilho", "arco")]
                self.assertEqual(valores, numeros)
                self.assertIn(f"rotulo:'{rotulo}'", parametros)

    def test_voz_html_conexao_depende_do_daemon_e_falha_desabilita(self):
        html = self.pedir(caminho="/voz.html")[2].decode()
        self.assertEqual(html.count("Voz conectada"), 1)
        self.assertRegex(html, r"d\?\.daemon===true\s*\?\s*'Voz conectada'")
        self.assertIn("d?.daemon===false ? 'Voz desligada' : 'Jarvis indisponível'", html)
        self.assertIn("disponivel=d?.daemon===true", html)
        self.assertIn("fase=disponivel ? d.fase : null", html)
        self.assertIn(".disabled=!disponivel || enviando", html)
        self.assertIn("fase ? p.rotulo : 'Indisponível'", html)
        self.assertIn("fase ? p.forca : .15", html)
        self.assertIn("catch { renderVoz(null); }", html)

    def test_voz_menu_ligado_em_todas_as_telas(self):
        menu = self.pedir(caminho="/menu.js")[2].decode()
        for id, rotulo in (("central", "Central"), ("voz", "Voz"), ("dia", "Dia"), ("carro", "Carro"), ("controle", "Controle")):
            self.assertIn("id: '%s', rotulo: '%s'" % (id, rotulo), menu)
        self.assertNotIn("Em breve", menu)
        for tela in ("central", "controle", "dia", "carro"):
            with self.subTest(tela=tela):
                codigo, _, corpo = self.pedir(caminho="/" + tela + ".html")
                self.assertEqual(codigo, 200)
                html = corpo.decode()
                self.assertIn('<script src="/menu.js"></script>', html)
                self.assertNotRegex(html, r'Voz\s*<small>Em breve</small>')

    def test_proxy_post_remove_cookies_e_hop_headers(self):
        corpo = json.dumps({"acao": "ouvir"}).encode()
        status, h, resposta = self.pedir("POST", "/api/voz/comando", corpo,
                                        {"Content-Type": "application/json", "Connection": "X-Sai, keep-alive", "X-Sai": "remover"})
        self.assertEqual(status, 200)
        self.assertEqual(self.jarvis.recebidos[-1][3], corpo)
        enviados = {k.lower(): v for k, v in self.jarvis.recebidos[-1][2].items()}
        self.assertNotIn("x-sai", enviados)
        for nome in servidor.HOP | {"set-cookie", "x-privado"}:
            self.assertNotIn(nome, h)
        self.assertEqual(h["x-jarvis"], "preservar")
        self.assertEqual(h["content-type"], "application/json")
        self.assertNotIn(self.segredo, str(h))
        self.assertNotIn(self.segredo.encode(), resposta)

    def test_proxy_rele_env_por_requisicao(self):
        self.pedir(caminho="/api/avisos")
        primeiro = self.jarvis.recebidos[-1][2]["Cookie"]
        self.env.write_text('JARVIS_SESSION_SECRET="segredo-novo"\n')
        self.pedir(caminho="/api/avisos")
        segundo = self.jarvis.recebidos[-1][2]["Cookie"]
        self.assertNotEqual(primeiro, segundo)
        exp, sig = segundo.removeprefix("jarvis_auth=").split(".")
        self.assertEqual(sig, hmac.new(b"segredo-novo", exp.encode(), hashlib.sha256).hexdigest())

    def test_proxy_fora_do_ar_e_sem_segredo(self):
        self.jarvis.shutdown()
        self.jarvis.server_close()
        status, _, corpo = self.pedir(caminho="/api/avisos")
        self.assertEqual(status, 502)
        self.assertEqual(json.loads(corpo)["error"], "Jarvis indisponível")
        self.env.unlink()
        self.assertEqual(self.pedir(caminho="/api/avisos")[0], 502)

    def test_proxy_limite_metodos_e_tamanho_invalido(self):
        self.assertEqual(self.pedir("POST", "/api/assistant", b"a" * (64 * 1024 + 1))[0], 413)
        self.assertEqual(self.pedir("POST", "/api/assistant", b"", {"Content-Length": "-1"})[0], 400)
        for metodo in ("PUT", "DELETE", "PATCH", "OPTIONS", "HEAD", "TRACE", "INVENTADO"):
            with self.subTest(metodo=metodo):
                codigo, h, _ = self.pedir(metodo, "/api/avisos")
                self.assertEqual(codigo, 405)
                self.assertEqual(h["allow"], "GET, POST")
        self.assertEqual(self.jarvis.recebidos, [])

    def test_proxy_corpo_de_64kb_e_status_do_jarvis(self):
        self.jarvis.resposta = (422, {"error": "teste"})
        codigo, _, corpo = self.pedir("POST", "/api/assistant", b"a" * (64 * 1024))
        self.assertEqual(codigo, 422)
        self.assertEqual(json.loads(corpo), {"error": "teste"})
        self.assertEqual(len(self.jarvis.recebidos[-1][3]), 64 * 1024)

    def test_proxy_recusa_outro_site_e_host(self):
        for headers in ({"Origin": "http://site-externo.test"}, {"Host": "site-externo.test"},
                        {"Sec-Fetch-Site": "cross-site"}):
            with self.subTest(headers=headers):
                self.assertEqual(self.pedir("POST", "/api/voz/comando", b"{}", headers)[0], 403)
        self.assertEqual(self.jarvis.recebidos, [])

    def test_proxy_nao_segue_redirecionamento(self):
        self.jarvis.resposta = (302, {"ok": False})
        self.assertEqual(self.pedir(caminho="/api/avisos")[0], 302)
        self.assertEqual(len(self.jarvis.recebidos), 1)

    def test_site_abas_e_iframe_pelo_proxy(self):
        status, _, corpo = self.pedir(caminho="/site.html")
        self.assertEqual(status, 200)
        html = corpo.decode()
        areas = ("saude", "estudos", "financeiro", "tarefas", "faculdade", "trabalho", "email", "mercado")
        rotas = re.findall(r'data-url="([^"]+)"', html)
        self.assertEqual(rotas, ["/" + area for area in areas])
        for area in areas:
            self.assertIn('href="#' + area + '"', html)
        frames = re.findall(r"<iframe\b[^>]*>", html)
        self.assertEqual(len(frames), 1)
        self.assertIn('src="/saude"', frames[0])
        self.assertIn('referrerpolicy="no-referrer"', frames[0])
        permissoes = re.search(r'\bsandbox="([^"]*)"', frames[0])
        self.assertIsNotNone(permissoes)
        self.assertEqual(set(permissoes[1].split()), {
            "allow-scripts", "allow-same-origin", "allow-forms", "allow-modals", "allow-popups",
        })
        self.assertIn('title="Jarvis · Saúde"', frames[0])
        self.assertIn('href="http://127.0.0.1:3000/saude"', html)
        self.assertIn('target="_blank" rel="noopener noreferrer">Abrir no navegador</a>', html)
        self.assertIn("abrir.href='http://127.0.0.1:3000'+ativa.dataset.url", html)
        self.assertIn("window.addEventListener('hashchange',selecionar)", html)
        self.assertIn("pagina.src=ativa.dataset.url", html)
        self.assertNotRegex(html, r'(?:src|data-url)="http://127\.0\.0\.1:3000')
        self.assertIn('<link rel="stylesheet" href="/obsidiana.css">', html)
        self.assertNotIn('system-ui', html)
        self.assertNotIn('#526774', html)
        self.assertNotIn(self.segredo, html)
        self.assertNotIn('jarvis_auth', html)
        self.assertIn('<script src="/menu.js"></script>', html)
        menu = self.pedir(caminho="/menu.js")[2].decode()
        self.assertIn("id: 'site', rotulo: 'Site'", menu)
        self.assertEqual(self.jarvis.recebidos, [])

    def test_site_nao_repassa_caminhos_fora_da_lista(self):
        for caminho in ("/pin", "/ia/x", "/grafo", "/outra", "/saudex", "/_next",
                        "/sw.js", "/saude/../pin", "/saude/%2e%2e/pin",
                        "/saude/%252e%252e/pin", "/saude/%5c../pin"):
            with self.subTest(caminho=caminho):
                # Cria o cliente antes do mock: nenhuma conexão de saída do
                # Handler pode ser aberta, nem em jaulas sem sockets.
                cliente = http.client.HTTPConnection(*self.srv.server_address, timeout=5)
                try:
                    with patch.object(servidor.http.client, "HTTPConnection") as conexao:
                        cliente.request("GET", caminho)
                        resposta = cliente.getresponse()
                        self.assertEqual(resposta.status, 404)
                        self.assertEqual(resposta.read(), b"nao encontrado")
                        conexao.assert_not_called()
                finally:
                    cliente.close()
        self.assertEqual(self.jarvis.recebidos, [])

    def test_site_raiz_continua_no_desktop(self):
        codigo, headers, _ = self.pedir(caminho="/")
        self.assertEqual(codigo, 302)
        self.assertEqual(headers["location"], "/central.html")
        self.assertEqual(self.jarvis.recebidos, [])

    def test_site_get_areas_subcaminhos_e_assets_com_cookie_assinado(self):
        areas = ("saude", "estudos", "financeiro", "tarefas", "faculdade", "trabalho", "email", "mercado")
        caminhos = ["/" + area + sufixo for area in areas for sufixo in ("", "/x?pagina=2")]
        caminhos.extend(["/_next/static/x.js", "/_next/static/x.js?v=1"])
        for caminho in caminhos:
            with self.subTest(caminho=caminho):
                codigo, headers, corpo = self.pedir(caminho=caminho, headers={"Cookie": "jarvis_auth=falso"})
                self.assertEqual(codigo, 200)
                metodo, recebido, enviados, _ = self.jarvis.recebidos[-1]
                self.assertEqual((metodo, recebido), ("GET", caminho))
                valor = enviados["Cookie"]
                self.assertTrue(valor.startswith("jarvis_auth="))
                exp, assinatura = valor.removeprefix("jarvis_auth=").split(".")
                esperada = hmac.new(self.segredo.encode(), exp.encode(), hashlib.sha256).hexdigest()
                self.assertTrue(hmac.compare_digest(assinatura, esperada))
                self.assertGreater(int(exp), time.time() * 1000)
                self.assertNotIn("set-cookie", headers)
                self.assertNotIn(self.segredo, str(headers))
                self.assertNotIn(self.segredo.encode(), corpo)
                self.assertNotIn(valor, str(headers))
                self.assertNotIn(valor.encode(), corpo)
                self.assertNotIn(b"nao-pode-sair", corpo)

    def test_site_redireciona_so_dentro_da_lista_sem_seguir(self):
        casos = (
            ("http://127.0.0.1:3000/saude/x", 307, "/saude/x"),
            ("http://127.0.0.1:3000/saude/x?q=1#treino", 307, "/saude/x?q=1#treino"),
            ("/estudos/livros?q=2", 303, "/estudos/livros?q=2"),
            ("?q=3", 302, "/saude?q=3"),
            ("http://127.0.0.1:3000/pin", 502, None),
            ("/pin", 502, None),
            ("/ia/x", 502, None),
            ("/grafo", 502, None),
            ("/", 502, None),
            ("https://evil.com/saude", 502, None),
            ("//evil.com/saude", 502, None),
            ("http://127.0.0.1:3000/saude/%2e%2e/pin", 502, None),
        )
        for local, esperado, relativo in casos:
            with self.subTest(local=local):
                self.jarvis.resposta = (307 if esperado == 502 else esperado, {})
                self.jarvis.resposta_headers = [("Location", local)]
                antes = len(self.jarvis.recebidos)
                codigo, headers, _ = self.pedir(caminho="/saude")
                self.assertEqual(codigo, esperado)
                self.assertEqual(headers.get("location"), relativo)
                self.assertNotIn("set-cookie", headers)
                self.assertEqual(len(self.jarvis.recebidos), antes + 1)

    def test_site_html_so_aceita_frame_da_propria_origem_e_preserva_headers(self):
        self.jarvis.resposta = (200, b"<!doctype html><title>Saude</title>")
        self.jarvis.tipo_resposta = "text/html; charset=utf-8"
        self.jarvis.resposta_headers = [("Content-Security-Policy", "default-src 'self'"),
                                        ("Referrer-Policy", "no-referrer")]
        cliente = http.client.HTTPConnection(*self.srv.server_address, timeout=5)
        try:
            cliente.request("GET", "/saude")
            resposta = cliente.getresponse()
            self.assertEqual(resposta.status, 200)
            politicas = resposta.headers.get_all("Content-Security-Policy")
            self.assertIn("frame-ancestors 'self'", politicas)
            self.assertIn("default-src 'self'", politicas)
            self.assertEqual(resposta.getheader("X-Frame-Options"), "SAMEORIGIN")
            self.assertEqual(resposta.getheader("Referrer-Policy"), "no-referrer")
            self.assertEqual(resposta.getheader("X-Jarvis"), "preservar")
            self.assertEqual(resposta.getheader("X-Content-Type-Options"), "nosniff")
            self.assertIsNone(resposta.getheader("Set-Cookie"))
            corpo = resposta.read()
            self.assertEqual(corpo, self.jarvis.resposta[1])
            valor = self.jarvis.recebidos[-1][2]["Cookie"]
            for privado in (self.segredo, "JARVIS_SESSION_SECRET", valor, "nao-pode-sair"):
                self.assertNotIn(privado, str(resposta.getheaders()))
                self.assertNotIn(privado.encode(), corpo)
        finally:
            cliente.close()

    def test_site_recusa_host_origem_e_fetch_site_estranhos(self):
        for headers in ({"Host": "evil.com"}, {"Origin": "http://evil.com"},
                        {"Sec-Fetch-Site": "cross-site"}, {"Sec-Fetch-Site": "same-site"}):
            with self.subTest(headers=headers):
                self.assertEqual(self.pedir(caminho="/saude", headers=headers)[0], 403)
        self.assertEqual(self.jarvis.recebidos, [])

    def test_site_post_acoes_query_e_limite(self):
        self.assertEqual(self.pedir("POST", "/saude", b"a" * (64 * 1024 + 1))[0], 413)
        self.assertEqual(self.pedir("POST", "/pin", b"{}")[0], 404)
        self.assertEqual(self.jarvis.recebidos, [])
        corpo = b"a" * (64 * 1024)
        codigo, headers, _ = self.pedir("POST", "/saude/treino?q=1", corpo,
                                       {"Next-Action": "acao-teste", "Content-Type": "text/plain"})
        self.assertEqual(codigo, 200)
        metodo, caminho, enviados, recebido = self.jarvis.recebidos[-1]
        self.assertEqual((metodo, caminho, recebido), ("POST", "/saude/treino?q=1", corpo))
        self.assertEqual(enviados["Next-Action"], "acao-teste")
        self.assertEqual(enviados["Origin"], "http://127.0.0.1:3000")
        self.assertTrue(enviados["Cookie"].startswith("jarvis_auth="))
        self.assertNotIn("set-cookie", headers)

    def test_site_css_obsidiana(self):
        codigo, headers, corpo = self.pedir(caminho="/obsidiana.css?v=1")
        self.assertEqual(codigo, 200)
        self.assertEqual(headers["content-type"], "text/css; charset=utf-8")
        css = corpo.decode()
        for token in ("#05070B", "rgba(255,255,255,.035)", "blur(24px)", "#3CD7FF"):
            self.assertIn(token, css)
        self.assertNotIn("#526774", css)
        self.assertEqual(self.jarvis.recebidos, [])

    def test_site_recusa_host_estranho(self):
        for host in ("evil", "pop-os:3100"):
            with self.subTest(host=host):
                status, _, _ = self.pedir(caminho="/site.html", headers={"Host": host})
                self.assertEqual(status, 403)
        self.assertEqual(self.jarvis.recebidos, [])

    def test_favicon_png(self):
        for caminho in ("/favicon.png", "/favicon.ico"):
            status, _, corpo = self.pedir(caminho=caminho)
            self.assertEqual(status, 200)
            self.assertTrue(corpo.startswith(b"\x89PNG"))
        for tela in ("/controle.html", "/central.html"):
            self.assertIn(b'rel="icon"', self.pedir(caminho=tela)[2])

    def test_fiesta_png(self):
        status, headers, corpo = self.pedir(caminho="/veiculo.png")
        self.assertEqual(status, 200)
        self.assertTrue(corpo.startswith(b"\x89PNG"))
        self.assertEqual(headers["content-type"], "image/png")

    def test_fiesta_png_ausente(self):
        with patch.object(servidor, "TELAS", self.raiz):
            status, _, corpo = self.pedir(caminho="/veiculo.png")
        self.assertEqual(status, 404)
        self.assertEqual(corpo, b"nao encontrado")

    def orquestrador(self, id=None):
        caminho = "/dados/orquestrador" + ("?id=" + id if id else "")
        codigo, _, corpo = self.pedir(caminho=caminho)
        self.assertEqual(codigo, 200)
        self.assertNotIn(self.segredo.encode(), corpo)
        return json.loads(corpo)

    def tarefa(self, tid="A", pid=None, fase="pesquisa (Gemini)", **extra):
        pid = os.getpid() if pid is None else pid
        pasta = self.proc / str(pid)
        pasta.mkdir(exist_ok=True)
        pasta.joinpath("status").write_text("Name: teste\nState:\tS (sleeping)\n")
        dado = {"tid": tid, "pid": pid, "pedido": "Pedido " + tid, "dev": "codex",
                "inicio": 1000, "fase": fase,
                "fases": [{"fase": fase, "fornecedor": "gemini", "inicio": 1000, "fim": None}], **extra}
        self.cache.joinpath("rodando-codex-" + tid).write_text(json.dumps(dado))
        return dado

    def test_orquestrador_pesquisa_conta_na_carga_T1(self):
        self.tarefa()
        d = self.orquestrador()
        self.assertEqual(d["tarefas"][0]["estado"], "rodando")
        pesquisa = next(n for n in d["tarefas"][0]["pipeline"] if n["id"] == "pesquisa")
        self.assertEqual(pesquisa["estado"], "rodando")
        self.assertGreaterEqual(next(a for a in d["agentes"] if a["id"] == "gemini")["carga"], 1)

    def test_orquestrador_pid_morto_automatico_T2(self):
        self.tarefa(pid=2147483647, automatico=True)
        d = self.orquestrador()
        t = d["tarefas"][0]
        self.assertEqual(t["estado"], "interrompida")
        self.assertIs(t["iniciou"], True)  # O helper registra uma fase de pesquisa.
        self.assertIn("durante pesquisa", t["motivo"])
        self.assertEqual(next(n for n in t["pipeline"] if n["id"] == "pesquisa")["estado"], "falhou")
        self.assertFalse(any(n["estado"] == "rodando" for n in t["pipeline"]))
        self.assertEqual(next(a for a in d["agentes"] if a["id"] == "gemini")["carga"], 0)

    def test_orquestrador_zumbi_proc_ausente_e_permissao(self):
        self.tarefa()
        status = self.proc / str(os.getpid()) / "status"
        status.write_text("State:\tZ (zombie)\n")
        self.assertEqual(self.orquestrador()["tarefas"][0]["estado"], "interrompida")
        status.unlink()
        status.parent.rmdir()
        self.assertEqual(self.orquestrador()["tarefas"][0]["estado"], "interrompida")
        self.tarefa()
        with patch.object(servidor.os, "kill", side_effect=PermissionError):
            self.assertEqual(self.orquestrador()["tarefas"][0]["estado"], "rodando")

    def test_orquestrador_historico_sem_fases_T3(self):
        motivos = ["não rodou: teto atingido", "especificação falhou", "dev falhou"]
        self.cache.joinpath("historico.jsonl").write_text("{truncado\n" + "\n".join(
            json.dumps({"id": "falha-" + str(i), "pedido": "Pedido", "resultado": m})
            for i, m in enumerate(motivos)))
        tarefas = self.orquestrador()["tarefas"]
        self.assertEqual(len(tarefas), 3)
        self.assertEqual({t["motivo"] for t in tarefas}, set(motivos))
        for t in tarefas:
            self.assertEqual((t["estado"], t["fases"]), ("falhou", []))

    def test_orquestrador_log_por_id_T4(self):
        self.tarefa("A")
        self.cache.joinpath("historico.jsonl").write_text(json.dumps(
            {"id": "B", "pedido": "Outro pedido", "resultado": "dev falhou"}) + "\n")
        logs = self.cache / "logs"
        logs.mkdir()
        logs.joinpath("A.log").write_text("Log tarefa A")
        logs.joinpath("B.log").write_text("velho\n" * 10000 + "\x1b[36mLog tarefa B\x1b[0m")
        b = self.orquestrador("B")["log"]
        self.assertEqual(b["id"], "B")
        self.assertIn("Log tarefa B", b["texto"])
        self.assertNotIn("Log tarefa A", b["texto"])
        self.assertNotIn("\x1b", b["texto"])
        self.assertLessEqual(len(b["texto"].encode()), 16 * 1024)
        self.assertEqual(self.orquestrador()["log"], {"id": "A", "texto": "Log tarefa A"})
        for id in ("../x", "%2E%2E%2Fx", "", "A&id=B"):
            self.assertEqual(self.pedir(caminho="/dados/orquestrador?id=" + id)[0], 400)
        self.assertEqual(self.orquestrador("inexistente")["log"]["texto"], "")

    def test_orquestrador_log_nao_segue_atalho(self):
        self.tarefa()
        logs = self.cache / "logs"
        logs.mkdir()
        logs.joinpath("A.log").symlink_to(self.env)
        self.assertEqual(self.orquestrador()["log"]["texto"], "")

    def test_orquestrador_log_exige_id_exato(self):
        self.tarefa("A")
        self.tarefa("AB")
        logs = self.cache / "logs"
        logs.mkdir()
        logs.joinpath("AB.log").write_text("Log tarefa AB")
        self.assertEqual(self.orquestrador("A")["log"], {"id": "A", "texto": ""})
        logs.joinpath("A.log").write_text("Log tarefa A")
        os.utime(logs / "A.log", (1, 1))
        self.assertEqual(self.orquestrador("A")["log"], {"id": "A", "texto": "Log tarefa A"})
        self.assertEqual(self.orquestrador("AB")["log"], {"id": "AB", "texto": "Log tarefa AB"})

    def test_orquestrador_fases_abertas_encerradas_nao_crescem(self):
        fases = [{"fase": "dev", "fornecedor": "codex", "inicio": 1000, "fim": 3000},
                 {"fase": "revisão", "fornecedor": "claude", "inicio": 3000, "fim": None}]
        registros = [
            {"id": "interrompida", "origem": "rodando", "pid": 2147483647},
            {"id": "falhou", "origem": "estado", "gateOk": False},
            {"id": "historico", "origem": "historico", "resultado": "dev falhou",
             "em": "1970-01-01T00:00:05Z"},
            {"id": "aprovacao", "origem": "estado"},
        ]
        self.cache.joinpath("historico.jsonl").write_text(json.dumps({
            "id": "encerrada", "pedido": "Encerrada", "resultado": "dev falhou",
            "em": "1970-01-01T00:00:05Z", "fases": fases}))
        self.tarefa("viva", fase="dev", fases=[
            {"fase": "dev", "inicio": 1000, "fim": None}])
        for r in registros:
            with self.subTest(estado=r["id"]):
                r = {"inicio": 1000, "fases": fases, **r}
                antes = self.dados._tarefa(r, 10000)
                depois = self.dados._tarefa(r, 13000)
                duracao = 4000 if r["id"] == "historico" else 2000
                self.assertEqual(antes["duracao"], duracao)
                self.assertEqual(depois, antes)
                revisao = next(n for n in antes["pipeline"] if n["id"] == "revisão")
                self.assertEqual(revisao["dur"], duracao - 2000)
        leituras = []
        for agora in (10000, 13000):
            with patch.object(servidor.time, "time", return_value=agora / 1000):
                leituras.append(self.orquestrador())
        for d, esperado in zip(leituras, (9000, 12000)):
            self.assertEqual(d["maior"], esperado)
            self.assertTrue(all(t["escala"] == esperado for t in d["tarefas"]))
            self.assertEqual(next(t for t in d["tarefas"] if t["id"] == "viva")["duracao"], esperado)
        encerradas = [next(t for t in d["tarefas"] if t["id"] == "encerrada") for d in leituras]
        self.assertEqual(encerradas[0], {**encerradas[1], "escala": encerradas[0]["escala"]})
        self.assertEqual(encerradas[0]["duracao"], 4000)

    def test_orquestrador_recusa_falha_na_aprovacao(self):
        fases = [{"fase": nome, "fornecedor": fornecedor, "inicio": i * 1000, "fim": (i + 1) * 1000}
                 for i, (nome, fornecedor) in enumerate((("dev", "codex"), ("revisão", "claude")))]
        self.cache.joinpath("historico.jsonl").write_text(json.dumps({
            "id": "recusada", "pedido": "Recusada", "resultado": "recusada", "fases": fases}))
        t = self.orquestrador()["tarefas"][0]
        self.assertEqual(t["estado"], "recusada")
        nos = {n["id"]: n["estado"] for n in t["pipeline"]}
        self.assertEqual(nos["aprovação"], "falhou")
        self.assertEqual(nos["dev"], "ok")
        self.assertEqual(nos["revisão"], "ok")

    def test_orquestrador_escala_e_correcao_T5(self):
        agora = 10000
        fases = [{"fase": "dev", "fornecedor": "codex", "inicio": 1000, "fim": 3000},
                 {"fase": "correção automática", "fornecedor": "codex", "inicio": 3000, "fim": None}]
        self.tarefa("A", fases=fases, fase="correção automática")
        self.tarefa("B", fases=[{"fase": "dev", "fornecedor": "claude", "inicio": 6000, "fim": None}], fase="dev")
        d = self.dados.orquestrador(agora)
        self.assertEqual(d["maior"], 9000)
        a, b = sorted(d["tarefas"], key=lambda t: t["id"])
        self.assertEqual(a["duracao"], 9000)
        self.assertEqual(b["duracao"], 4000)
        self.assertTrue(all(t["escala"] == 9000 for t in d["tarefas"]))
        correcao = next(n for n in a["pipeline"] if n["id"] == "correção")
        self.assertEqual((correcao["volta"], correcao["estado"]), ("gate", "rodando"))

    def test_orquestrador_pipeline_gate_repetido_e_interrupcao(self):
        fases = [{"fase": nome, "fornecedor": fornecedor, "inicio": i * 1000, "fim": (i + 1) * 1000}
                 for i, (nome, fornecedor) in enumerate((
                     ("dev", "codex"), ("gate", "local"), ("revisão", "claude"),
                     ("correção automática", "codex"), ("gate", "local")))]
        fases[-1]["fim"] = None
        self.tarefa(fase="gate", fases=fases)
        t = self.dados.orquestrador(9000)["tarefas"][0]
        self.assertEqual([n["id"] for n in t["pipeline"]], list(servidor.ORDEM))
        por = {n["id"]: n for n in t["pipeline"]}
        self.assertEqual((por["gate"]["estado"], por["gate"]["dur"]), ("rodando", 6000))
        self.assertEqual(por["revisão"]["inicial"], "C")
        self.assertEqual(por["pesquisa"]["estado"], "pulado")
        # Resultado antigo do gate não oculta a fase interrompida atual.
        self.tarefa(pid=2147483647, fase="correção automática", fases=fases, gateOk=False)
        t = self.orquestrador()["tarefas"][0]
        self.assertEqual(next(n for n in t["pipeline"] if n["id"] == "correção")["estado"], "falhou")

    def test_orquestrador_aprovacao_e_publicacao_preservam_fases(self):
        fases = [{"fase": "gate", "fornecedor": "local", "inicio": 1000, "fim": 2000}]
        self.cache.joinpath("A.json").write_text(json.dumps({"pedido": "Pronta", "base": "sha",
            "dev": "codex", "gateOk": True, "revisaoOk": True, "fases": fases}))
        t = self.orquestrador()["tarefas"][0]
        self.assertEqual(t["estado"], "aprovacao")
        self.assertEqual(t["pipeline"][-1]["estado"], "rodando")
        self.cache.joinpath("historico.jsonl").write_text("\n".join(json.dumps(r) for r in (
            {"id": "A", "pedido": "Pronta", "resultado": "aprovada", "fases": fases},
            {"id": "A", "pedido": "Pronta", "resultado": "aprovada, publicada"})))
        tarefas = self.orquestrador()["tarefas"]
        self.assertEqual(len(tarefas), 1)
        self.assertEqual((tarefas[0]["estado"], tarefas[0]["fases"]), ("aprovada", fases))

    def test_orquestrador_sem_cache_e_json_truncado_T6(self):
        self.cache.rmdir()
        d = self.orquestrador()
        self.assertEqual(d["tarefas"], [])
        self.assertEqual(d["roteamento"]["decisoes"], [])
        self.assertEqual(d["maior"], 1)
        self.repo.joinpath("data").mkdir()
        self.repo.joinpath("data/execucoes.json").write_text('[{"id":')
        self.assertEqual(self.orquestrador()["roteamento"]["decisoes"], [])

    def test_orquestrador_decisoes_reais_e_historico_mais_recente(self):
        pasta = self.repo / "data"
        pasta.mkdir()
        itens = [{"id": str(i), "tipo": "rota", "status": "succeeded", "em": i,
                  "msg": json.dumps({"rota": "flow" if i % 2 else "chat"})} for i in range(12)]
        itens.append({"id": "efeito", "tipo": "flow", "status": "succeeded", "em": 20, "msg": "Encaminhado"})
        pasta.joinpath("execucoes.json").write_text(json.dumps(itens))
        self.cache.joinpath("historico.jsonl").write_text("\n".join(json.dumps(t) for t in (
            {"id": "A", "pedido": "Antigo", "em": "2026-10-28T12:00:00Z", "resultado": "dev falhou"},
            {"id": "B", "pedido": "Recente", "em": "2026-10-29T12:00:00Z", "resultado": "dev falhou"})))
        d = self.orquestrador()
        self.assertEqual(len(d["roteamento"]["decisoes"]), 10)
        self.assertEqual(d["roteamento"]["decisoes"][0]["rota"], "flow")
        self.assertEqual(d["log"]["id"], "B")

    def test_controle_redireciona_telas_antigas_por_caminho_exato(self):
        for nome in ("painel", "orquestrador", "ultron", "projetos"):
            for sufixo in ("", "?x=1"):
                with self.subTest(nome=nome, sufixo=sufixo):
                    codigo, headers, corpo = self.pedir(caminho="/" + nome + ".html" + sufixo)
                    self.assertEqual(codigo, 302)
                    self.assertEqual(headers["location"], "/controle.html")
                    self.assertEqual(corpo, b"")
            for caminho in ("/" + nome + ".html/extra", "/" + nome + ".html.bak", "/x/" + nome + ".html"):
                self.assertEqual(self.pedir(caminho=caminho)[0], 404)
            self.assertEqual((servidor.TELAS / (nome + ".html")).is_file(), nome != "painel")
        self.assertEqual(self.jarvis.recebidos, [])

    def test_controle_preserva_leituras_locais_e_proxies(self):
        with patch.object(servidor, "dados_painel", return_value={"sessoes": []}):
            for nome in ("painel", "central", "orquestrador", "ultron", "projetos"):
                for sufixo in ("", "?x=1"):
                    with self.subTest(nome=nome, sufixo=sufixo):
                        codigo, headers, corpo = self.pedir(caminho="/dados/" + nome + sufixo)
                        self.assertEqual(codigo, 200)
                        self.assertNotIn("location", headers)
                        self.assertIsInstance(json.loads(corpo), dict)
                        if nome in ("ultron", "projetos"):
                            self.assertEqual(self.jarvis.recebidos[-1][:2], ("GET", "/api/" + nome))

    def test_controle_html_leituras_progresso_e_menu_unico(self):
        codigo, headers, corpo = self.pedir(caminho="/controle.html")
        self.assertEqual(codigo, 200)
        self.assertEqual(headers["content-type"], "text/html; charset=utf-8")
        html = corpo.decode()
        self.assertEqual(html.count('<script src="/menu.js"></script>'), 1)
        for proibido in ("<nav", "innerHTML", "https://"):
            self.assertNotIn(proibido, html)
        for texto in ('href="/obsidiana.css"', 'role="progressbar"', 'aria-valuemin="0"',
                      'aria-valuemax="1"', 'aria-valuenow', 'aria-valuetext', ' de 6 · ',
                      ' concluídas', 'expirado', 'America/Sao_Paulo', 'JANELA_H = 6',
                      '?id=', 'overflow-x:auto', 'min-width:760px', 'href="/voz.html"', 'sem dado'):
            self.assertIn(texto, html)
        for nome in ("orquestrador", "central", "painel", "voz", "ultron", "projetos"):
            self.assertIn("/dados/" + nome, html)
        self.assertIn("/api/avisos", html)
        fases = re.search(r"const FASES = (\[[^;]+\]);", html).group(1)
        self.assertEqual(json.loads(fases.replace("'", '"')),
                         ["especificação", "dev", "gate", "revisão", "integração", "publicação"])
        self.assertEqual(self.jarvis.recebidos, [])

    def test_controle_favicon_e_caminhos_inexistentes(self):
        for caminho in ("/favicon.png", "/favicon.ico"):
            codigo, _, corpo = self.pedir(caminho=caminho)
            self.assertEqual(codigo, 200)
            self.assertTrue(corpo.startswith(b"\x89PNG"))
        self.assertIn(b'rel="icon"', self.pedir(caminho="/controle.html")[2])
        for caminho in ("/../servidor.py", "/inexistente.html"):
            self.assertEqual(self.pedir(caminho=caminho)[0], 404)

    def test_orquestrador_pid_morto_sem_inicio_T8(self):
        self.tarefa(pid=2147483647, inicio=None, fases=[])
        t = self.orquestrador()["tarefas"][0]
        self.assertEqual(t["estado"], "interrompida")
        self.assertIs(t["iniciou"], False)
        self.assertIn("Não chegou a iniciar", t["motivo"])
        self.assertTrue(all(n["estado"] == "pendente" for n in t["pipeline"]))
        self.assertEqual(t["segmentos"], [])
        self.assertEqual(t["duracao"], 0)

    def test_orquestrador_pid_morto_com_fases_T9(self):
        self.tarefa(pid=2147483647, inicio=None, fase="dev", fases=[
            {"fase": "especificação", "inicio": 1000, "fim": 2000},
            {"fase": "dev", "inicio": 2000, "fim": None}])
        t = self.orquestrador()["tarefas"][0]
        self.assertEqual(t["estado"], "interrompida")
        self.assertIs(t["iniciou"], True)
        self.assertIn("durante dev", t["motivo"])
        self.assertEqual(next(n for n in t["pipeline"] if n["id"] == "dev")["estado"], "falhou")
        self.assertFalse(any(n["estado"] == "rodando" for n in t["pipeline"]))

    def test_orquestrador_pid_morto_inicio_sem_fases(self):
        self.tarefa(pid=2147483647, inicio=0, fases=[])
        t = self.orquestrador()["tarefas"][0]
        self.assertIs(t["iniciou"], True)
        self.assertIn("antes da primeira fase registrada", t["motivo"])
        self.assertNotIn("Não chegou a iniciar", t["motivo"])

    def test_orquestrador_automatico_sem_processo_e_sem_inicio(self):
        self.cache.joinpath("A.json").write_text(json.dumps({
            "pedido": "Pedido automático", "base": "abc", "automatico": True,
            "fase": "pesquisa (Gemini)", "fases": []}))
        t = self.orquestrador()["tarefas"][0]
        self.assertEqual(t["estado"], "interrompida")
        self.assertIs(t["iniciou"], False)
        self.assertEqual(t["motivo"], "Integração automática sem processo ativo.")
        self.assertFalse(any(n["estado"] == "falhou" for n in t["pipeline"]))


    def test_central_home_obsidiana(self):
        for caminho in ("/central.html", "/central.html?x=1"):
            with self.subTest(caminho=caminho):
                codigo, headers, corpo = self.pedir(caminho=caminho)
                self.assertEqual(codigo, 200)
                self.assertEqual(headers["content-type"], "text/html; charset=utf-8")
                self.assertNotIn("location", headers)
                html = corpo.decode()
                self.assertEqual(html.count('<script src="/menu.js"></script>'), 1)
                for texto in ('href="/obsidiana.css"', '/dados/central', '/dados/voz', '/api/avisos',
                              '/api/voz/comando', 'id="pedido-rapido"', 'Falar com o Jarvis',
                              'Rotina de hoje', 'Avisos', 'Marcar todos', 'id="esfera"', 'id="arco"',
                              'prefers-reduced-motion', 'role="status"', 'America/Sao_Paulo'):
                    self.assertIn(texto, html)
                for texto in ('Limites das IAs', 'Recursos do PC', 'renderCotas', 'renderSistema', '/dados/cotas'):
                    self.assertIn(texto, html)
                for texto in ('100dvh', 'min-width:1100px', 'grid-template-rows', 'overflow:auto', 'focus-visible'):
                    self.assertIn(texto, html)
                self.assertNotIn('max-height:350px', html)
                for lista, titulo in (('rotina', 't-rotina'), ('avisos', 't-avisos'), ('cotas', 't-cotas'),
                                      ('sistema', 't-recursos'), ('processos', 't-recursos')):
                    self.assertIn(f'id="{lista}" tabindex="0" aria-labelledby="{titulo}"', html)
                for proibido in ('/api/voz/estado', 't-agentes', 't-sistema', 't-comandos',
                                 'renderAgentes', '<nav', 'https://', 'innerHTML',
                                 'NÚCLEO // VOZ', 'PROTOCOLO ▸ LOCAL', '.hud', 'monospace', 'font-family'):
                    self.assertNotIn(proibido, html)
                self.assertNotRegex(html, r"#[\da-fA-F]{3,8}\b")
                self.assertIn("d?.daemon===true", html)
                self.assertIn("'Voz indisponível'", html)
        self.assertEqual(self.jarvis.recebidos, [])

    def test_controle_absorve_o_que_falta(self):
        codigo, _, corpo = self.pedir(caminho="/controle.html")
        self.assertEqual(codigo, 200)
        html = corpo.decode()
        for texto in ('O que falta', 'aria-labelledby="t-falta"', 'id="t-falta"',
                      'id="falta-sub" role="status"', 'id="falta"', 'renderFalta(d?.handoff)',
                      '/dados/painel', 'textContent', 'indisponível'):
            self.assertIn(texto, html)
        self.assertNotIn('innerHTML', html)
        self.assertFalse((servidor.TELAS / "painel.html").exists())
        self.assertEqual(self.jarvis.recebidos, [])


class TesteFlowNova(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.repo = Path(tmp.name)
        self.catalogo = self.repo / "scripts/flow/projetos.json"
        self.catalogo.parent.mkdir(parents=True)
        self.projetos = {p: {} for p in ("jarvis", "webapp", "ultron-lp", "ultron-videos")}
        self.catalogo.write_text(json.dumps(self.projetos))
        central = patch.object(servidor, "CENTRAL", servidor.CentralDados(repo=self.repo))
        central.start()
        self.addCleanup(central.stop)
        self.popen_real = servidor.subprocess.Popen
        processos = patch.object(servidor.subprocess, "Popen")
        self.popen = processos.start()
        self.addCleanup(processos.stop)
        # Parser e Handler reais, sem sockets, processos do Flow ou dados pessoais.
        self.srv = ServidorEmMemoria(("127.0.0.1", 0), servidor.Handler)
        self.addCleanup(ServidorEmMemoria.servidores.pop, self.srv.server_port)

    def pedir(self, dados=None, headers=None, corpo=None, metodo="POST", caminho="/dados/flow/nova"):
        h = {"Content-Type": "application/json", "X-Jarvis-Desktop": "1", **(headers or {})}
        h = {k: v for k, v in h.items() if v is not None}
        if corpo is None:
            corpo = json.dumps(dados if dados is not None else {
                "pedido": "trocar cor do botão", "projeto": "jarvis"}).encode()
        c = ConexaoEmMemoria(*self.srv.server_address)
        c.request(metodo, caminho, corpo, h)
        r = c.getresponse()
        resposta = r.read()
        self.assertFalse(any(k.lower().startswith("access-control-") for k, _ in r.getheaders()))
        return r.status, json.loads(resposta)

    def rejeitado(self, codigo, **kwargs):
        status, corpo = self.pedir(**kwargs)
        self.assertEqual(status, codigo)
        self.assertIsInstance(corpo["error"], str)
        self.popen.assert_not_called()

    def test_origem_host_e_fetch_site(self):
        porta = self.srv.server_port
        for headers in ({"Host": "evil"}, {"Host": f"127.0.0.1:{porta}.evil"},
                        {"Origin": "http://evil"}, {"Origin": f"http://localhost:{porta + 1}"},
                        {"Origin": f"http://127.0.0.1:{porta}/"},
                        {"Sec-Fetch-Site": "cross-site"}, {"Sec-Fetch-Site": "same-site"}):
            with self.subTest(headers=headers):
                self.rejeitado(403, headers=headers)

    def test_cabecalho_obrigatorio_e_tipo_json(self):
        for valor in (None, "0", "true"):
            with self.subTest(valor=valor):
                self.rejeitado(403, headers={"X-Jarvis-Desktop": valor})
        for tipo in ("text/plain", "application/x-www-form-urlencoded", None):
            with self.subTest(tipo=tipo):
                self.rejeitado(415, headers={"Content-Type": tipo})

    def test_enquadramento_do_corpo(self):
        for tamanho in ("-1", "abc", "1.5", "+2"):
            with self.subTest(tamanho=tamanho):
                self.rejeitado(400, headers={"Content-Length": tamanho})
        self.rejeitado(400, corpo=b"")  # Sem Content-Length, inclusive no transporte.
        self.rejeitado(400, headers={"Content-Length": "2", "content-length": "2"}, corpo=b"{}")
        self.rejeitado(400, headers={"Transfer-Encoding": "chunked"})
        self.rejeitado(400, headers={"Transfer-Encoding": ""})
        self.rejeitado(413, headers={"Content-Length": "8193"})
        self.rejeitado(400, headers={"Content-Length": "10"}, corpo=b"{}")
        self.rejeitado(400, corpo=b'{"pedido":')
        self.rejeitado(400, corpo=b"\xff")

    def test_esquema_fechado_e_projeto_exato(self):
        for dados in ([], None, "texto", 42, {"pedido": "trocar cor"},
                      {"pedido": 123, "projeto": "jarvis"},
                      {"pedido": "trocar cor", "projeto": ["jarvis"]}):
            with self.subTest(dados=dados):
                self.rejeitado(400, corpo=json.dumps(dados).encode())
        for chave in ("automatico", "nivel", "dev"):
            self.rejeitado(400, dados={"pedido": "trocar cor", "projeto": "jarvis", chave: True})
        for projeto in ("../x", "Jarvis", "jarvis ", "", "inexistente"):
            self.rejeitado(400, dados={"pedido": "trocar cor", "projeto": projeto})

    def test_limites_e_controles_do_pedido(self):
        for pedido in ("", "  ", "ab", "a" * 2001, "ajustar\tcor", "ajustar\rcor",
                       "ajustar\x00cor", "ajustar\x7fcor", "ajustar\u0085cor", "ajustar\ud800cor"):
            with self.subTest(pedido=repr(pedido)):
                self.rejeitado(400, dados={"pedido": pedido, "projeto": "jarvis"})
        for pedido in ("abc", "a" * 2000, "  trocar\na cor  "):
            with self.subTest(pedido=pedido[:20]):
                self.assertEqual(self.pedir(dados={"pedido": pedido, "projeto": "jarvis"})[0], 202)
                self.assertEqual(self.popen.call_args.args[0][-1], pedido.strip())

    def test_reservados_e_flags_nunca_viram_comandos(self):
        for pedido in ("publicar", "Publicar", "  limpar  ", "aprovar t1 abc", "listar", "recusar",
                       "--automatico", "--manual", "--projeto webapp", "--nivel G",
                       "publicar o site novo", "LISTAR tarefas", "aprovar\nt1 abc"):
            with self.subTest(pedido=pedido):
                self.rejeitado(400, dados={"pedido": pedido, "projeto": "jarvis"})

    def test_dinheiro_e_publicacao_sempre_manuais(self):
        for pedido in ("ajustar preço", "Orçamento do mês", "integrar Stripe", "pagar boleto",
                       "valor da assinatura", "lead novo", "quero publicar", "marcar pago",
                       "ajustar pagamento", "corrigir cobrança", "painel financeiro", "preparar deploy",
                       "revisar PIX", "ajustar fatura", "conectar Pluggy", "ajustar R$ 10",
                       "ajustar PREC\u0327O", "revisar ORCAMENTO"):
            with self.subTest(pedido=pedido):
                status, _ = self.pedir(dados={"pedido": pedido, "projeto": "jarvis"})
                self.assertEqual(status, 202)
                argv = self.popen.call_args.args[0]
                self.assertIn("--manual", argv)
                self.assertNotIn("--automatico", argv)
                self.assertEqual(argv[-1], pedido)

    def test_projetos_sensiveis_sempre_manuais(self):
        for projeto in ("webapp", "ultron-lp", "ultron-videos"):
            with self.subTest(projeto=projeto):
                self.assertEqual(self.pedir(dados={"pedido": "trocar cor", "projeto": projeto})[0], 202)
                argv = self.popen.call_args.args[0]
                self.assertIn("--manual", argv)
                self.assertNotIn("--automatico", argv)

    def test_argv_fixo_sem_shell_e_ambiente_minimo(self):
        pedido = "trocar cor do botão; $(touch /tmp/nao-executar)"
        with patch.dict(os.environ, {"SEGREDO_TESTE": "privado", "JARVIS_SESSION_SECRET": "privado"}):
            status, corpo = self.pedir(dados={"pedido": pedido, "projeto": "jarvis"}, headers={
                "Origin": f"http://localhost:{self.srv.server_port}", "Sec-Fetch-Site": "same-origin"})
        self.assertEqual((status, corpo), (202, {"ok": True}))
        self.popen.assert_called_once()
        argv = self.popen.call_args.args[0]
        self.assertIsInstance(argv, list)
        self.assertEqual(argv, ["npm", "run", "--silent", "flow", "--", "--projeto", "jarvis",
                                "--automatico", "--sem-espera", pedido])
        self.assertEqual(argv.count(pedido), 1)
        opcoes = self.popen.call_args.kwargs
        self.assertIs(opcoes.get("shell", False), False)
        self.assertEqual(opcoes["cwd"], self.repo)
        self.assertEqual(opcoes["stdin"], servidor.subprocess.DEVNULL)
        self.assertTrue(opcoes["start_new_session"])
        self.assertNotIn("SEGREDO_TESTE", opcoes["env"])
        self.assertNotIn("JARVIS_SESSION_SECRET", opcoes["env"])

    def test_catalogo_relido_e_get_so_expoe_chaves(self):
        status, corpo = self.pedir(metodo="GET", caminho="/dados/flow/projetos")
        self.assertEqual((status, corpo), (200, list(self.projetos)))
        self.catalogo.write_text(json.dumps({"novo": {"dir": "/privado"}}))
        self.rejeitado(400)  # jarvis saiu do catálogo.
        self.assertEqual(self.pedir(metodo="GET", caminho="/dados/flow/projetos"), (200, ["novo"]))
        self.assertEqual(self.pedir(dados={"pedido": "trocar cor", "projeto": "novo"})[0], 202)

    def test_catalogo_indisponivel_e_popen_falha_sem_stack(self):
        self.catalogo.write_text("{")
        self.rejeitado(500)
        self.catalogo.write_text(json.dumps(self.projetos))
        self.popen.side_effect = OSError("detalhe privado /caminho/secreto")
        status, corpo = self.pedir()
        self.assertEqual(status, 500)
        self.assertEqual(corpo, {"error": "Não consegui iniciar a tarefa no Flow"})

    def test_options_continua_405_sem_cors(self):
        self.rejeitado(405, metodo="OPTIONS")

    def test_flow_e_xdg_open_recolhem_o_filho(self):
        with patch.object(servidor, "recolher_processo", wraps=servidor.recolher_processo) as recolher:
            self.assertEqual(self.pedir()[0], 202)
            self.assertEqual(self.pedir(caminho="/dados/google/conectar")[0], 200)
        self.assertEqual(recolher.call_count, 2)
        self.assertTrue(all(c.args == (self.popen.return_value,) for c in recolher.call_args_list))

    def test_wait_em_thread_recolhe_processo_real(self):
        processo = self.popen_real(["true"], stdin=servidor.subprocess.DEVNULL,
                                  stdout=servidor.subprocess.DEVNULL, stderr=servidor.subprocess.DEVNULL,
                                  start_new_session=True)
        self.addCleanup(processo.wait)
        thread = servidor.recolher_processo(processo)
        self.assertTrue(thread.daemon)
        thread.join(timeout=5)
        self.assertFalse(thread.is_alive())
        self.assertIsNotNone(processo.poll())
        self.assertEqual(processo.returncode, 0)

    def test_formulario_usa_catalogo_local_e_json_protegido(self):
        html = (servidor.TELAS / "controle.html").read_text()
        for trecho in ('Nova tarefa para o Flow', '<textarea', 'id="flow-projeto"',
                       '/dados/flow/projetos', '/dados/flow/nova', "'X-Jarvis-Desktop':'1'",
                       "'Content-Type':'application/json'", 'JSON.stringify({pedido,projeto})',
                       'Aprovação manual', 'Tarefa criada · '):
            self.assertIn(trecho, html)
        self.assertNotIn('/api/assistant', html)
        self.assertNotIn('innerHTML', html)


class TesteOperacao(unittest.TestCase):
    ID = "t1104000000-abcdef12"
    SHA = "abc1234def"
    POSTS = {"/dados/flow/aprovar": {"id": ID, "sha": SHA}, "/dados/flow/recusar": {"id": ID},
             "/dados/flow/reenfileirar": {"id": ID}, "/dados/flow/interruptor": {"ligado": True},
             "/dados/servico/pausar-fila": {}, "/dados/servico/retomar-fila": {},
             "/dados/servico/reiniciar": {}}
    pedir = TesteFlowNova.pedir

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.flow = Path(tmp.name)
        for alvo in (patch.object(servidor, "FLOW_ROOT", self.flow),
                     patch.object(servidor, "CENTRAL", servidor.CentralDados(repo=self.flow))):
            alvo.start()
            self.addCleanup(alvo.stop)
        processos = patch.object(servidor.subprocess, "Popen")
        self.popen = processos.start()
        self.addCleanup(processos.stop)
        executa = patch.object(servidor.subprocess, "run")
        self.run = executa.start()
        self.run.return_value = unittest.mock.Mock(returncode=0, stderr="")
        self.addCleanup(executa.stop)
        self.srv = ServidorEmMemoria(("127.0.0.1", 0), servidor.Handler)
        self.addCleanup(ServidorEmMemoria.servidores.pop, self.srv.server_port)

    def nada_executado(self):
        self.popen.assert_not_called()
        self.run.assert_not_called()

    def test_toda_rota_nova_exige_o_cabecalho_uma_unica_vez(self):
        rotas = [("POST", c, d) for c, d in self.POSTS.items()] + [("GET", "/dados/flow/operacao", {})]
        for metodo, caminho, dados in rotas:
            for headers in ({"X-Jarvis-Desktop": None}, {"X-Jarvis-Desktop": "0"},
                            {"X-Jarvis-Desktop": "1", "x-jarvis-desktop": "1"}):
                with self.subTest(caminho=caminho, headers=headers):
                    status, corpo = self.pedir(dados, headers=headers, metodo=metodo, caminho=caminho)
                    self.assertEqual(status, 403)
                    self.assertNotIn("aprovacoes", corpo)
        self.nada_executado()

    def test_operacao_sem_cabecalho_nao_vaza_sha(self):
        (self.flow / "t1104000000-abcdef12.json").write_text(json.dumps(
            {"gateOk": True, "revisaoOk": True, "gateSha": self.SHA, "pedido": "x", "nivel": "M"}))
        status, corpo = self.pedir(metodo="GET", caminho="/dados/flow/operacao", headers={"X-Jarvis-Desktop": None})
        self.assertEqual(status, 403)
        self.assertNotIn(self.SHA, json.dumps(corpo))
        status, corpo = self.pedir(metodo="GET", caminho="/dados/flow/operacao")
        self.assertEqual(status, 200)
        self.assertEqual(corpo["aprovacoes"][0]["sha"], self.SHA)

    def test_415_413_e_corpos_invalidos(self):
        for caminho, dados in self.POSTS.items():
            with self.subTest(caminho=caminho):
                self.assertEqual(self.pedir(dados, headers={"Content-Type": "text/plain"}, caminho=caminho)[0], 415)
                self.assertEqual(self.pedir(corpo=b"{" + b" " * 9000 + b"}", caminho=caminho)[0], 413)
        for caminho, dados in (("/dados/flow/aprovar", {"id": "x", "sha": self.SHA}),
                               ("/dados/flow/aprovar", {"id": self.ID, "sha": "xyz"}),
                               ("/dados/flow/aprovar", {"id": self.ID, "sha": "abc12"}),
                               ("/dados/flow/aprovar", {"id": self.ID, "sha": "a" * 41}),
                               ("/dados/flow/aprovar", {"id": self.ID}),
                               ("/dados/flow/recusar", {"id": "t1-ABCDEF12"}),
                               ("/dados/flow/reenfileirar", {"id": "../x"}),
                               ("/dados/flow/interruptor", {"ligado": "sim"}),
                               ("/dados/servico/reiniciar", {"extra": 1})):
            with self.subTest(caminho=caminho, dados=dados):
                self.assertEqual(self.pedir(dados, caminho=caminho)[0], 400)
        self.nada_executado()

    def test_aprovar_e_recusar_usam_lista_de_argumentos(self):
        self.assertEqual(self.pedir(self.POSTS["/dados/flow/aprovar"], caminho="/dados/flow/aprovar")[0], 202)
        self.assertEqual(self.popen.call_args.args[0],
                         ["npm", "run", "--silent", "flow", "--", "aprovar", self.ID, self.SHA])
        self.assertIs(self.popen.call_args.kwargs["shell"], False)
        self.assertEqual(self.pedir({"id": self.ID}, caminho="/dados/flow/recusar")[0], 202)
        self.assertEqual(self.popen.call_args.args[0], ["npm", "run", "--silent", "flow", "--", "recusar", self.ID])

    def test_reenfileirar_chama_o_script_e_repassa_erro(self):
        self.assertEqual(self.pedir({"id": self.ID}, caminho="/dados/flow/reenfileirar")[0], 200)
        self.assertEqual(self.run.call_args.args[0], ["node", "scripts/flow/reenfileirar.ts", self.ID])
        self.run.return_value = unittest.mock.Mock(returncode=1, stderr="projeto desconhecido, reenfileiramento recusado\n")
        status, corpo = self.pedir({"id": self.ID}, caminho="/dados/flow/reenfileirar")
        self.assertEqual(status, 409)
        self.assertIn("projeto desconhecido", corpo["error"])

    def test_reiniciar_chama_systemctl(self):
        self.assertEqual(self.pedir({}, caminho="/dados/servico/reiniciar")[0], 202)
        self.assertEqual(self.popen.call_args.args[0], ["systemctl", "--user", "restart", "jarvis"])

    def test_pausar_e_retomar_fila_alternam_o_estado(self):
        lido = lambda: self.pedir(metodo="GET", caminho="/dados/flow/operacao")[1]["filaPausada"]
        self.assertFalse(lido())
        self.assertEqual(self.pedir({}, caminho="/dados/servico/pausar-fila")[0], 200)
        self.assertTrue(lido())
        self.assertEqual(self.pedir({}, caminho="/dados/servico/retomar-fila")[0], 200)
        self.assertFalse(lido())

    def test_interruptor_cria_e_apaga_auto_aprovar(self):
        alvo = self.flow / "auto-aprovar"
        self.assertEqual(self.pedir({"ligado": True}, caminho="/dados/flow/interruptor")[0], 200)
        self.assertTrue(alvo.exists())
        self.assertTrue(self.pedir(metodo="GET", caminho="/dados/flow/operacao")[1]["autoAprovar"])
        self.assertEqual(self.pedir({"ligado": False}, caminho="/dados/flow/interruptor")[0], 200)
        self.assertFalse(alvo.exists())

    def test_tela_usa_cabecalho_acoes_e_classe_utilitaria(self):
        html = (servidor.TELAS / "controle.html").read_text()
        for trecho in ("Ações", 't-operacao', '/dados/flow/operacao', '/dados/flow/aprovar',
                       '/dados/servico/reiniciar', "'X-Jarvis-Desktop':'1'", 'className:\'hit btn-secondary\'',
                       '@media(max-width:760px)', "className:'fixa'"):
            self.assertIn(trecho, html)
        self.assertNotRegex(html, r"font-family|monospace")
        self.assertRegex((servidor.TELAS / "obsidiana.css").read_text(), r"\.fixa\s*\{[^}]*font-family")


if __name__ == "__main__":
    unittest.main()
