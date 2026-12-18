import hashlib, hmac, json, os, sys
sys.path.insert(0, os.path.dirname(__file__))
from logica import Fim, fluxos_a_silenciar, PARADA, cookie, descarta, ler_env, limpa_fala, tira_chamada, tira_resultado, RESULT

exp, sig = cookie("segredo", 1_000).split(".")
assert exp == str(1_000 + 30 * 86_400_000) and sig == hmac.new(b"segredo", exp.encode(), hashlib.sha256).hexdigest()
assert ler_env("A=1\n# B=2\nC='x y'\n") == {"A": "1", "C": "x y"}
assert tira_resultado('texto\n\x01RESULT:"feito, senhor"') == "feito, senhor"
assert tira_resultado("só texto") == "só texto"
assert limpa_fala("**Pronto**\n- ligado") == "Pronto ligado"
assert limpa_fala("A Argentina venceu.\n\nFontes:\n- X — https://a.b") == "A Argentina venceu."
assert limpa_fala("Veja https://a.b e http://c.d") == "Veja e"
assert descarta("Obrigado.") and descarta(" . ") and not descarta("liga a lâmpada")
assert tira_chamada("Jarvis, liga a luz") == "liga a luz" and tira_chamada("liga a luz") == "liga a luz"
assert all(PARADA.match(f) for f in ("Pode ficar quieto.", "Fica quieto.", "Calaboca.", "Cala a boca.", "Cale-se", "Já chega!")) and not PARADA.match("pode ficar quieto o dia todo, mas toca a música")
assert PARADA.match("Jarvis, pode parar.") and PARADA.match("encerrar conversa") and not PARADA.match("pode parar a música")

def roda(rmss, **kw):
    f = Fim(0.02, **kw)
    for r in rmss:
        s = f.bloco_rms(r)
        if s != "segue": return s
    return "segue"

assert roda([0.0] * 60) == "nada"                      # ninguém falou em 4 s
assert roda([0.0] * 5 + [0.1] * 20 + [0.0] * 12) == "fim"   # falou e calou 0,9 s
assert roda([0.1] * 20 + [0.0] * 5) == "segue"          # pausa curta no meio da frase
from logica import TECNICO
assert TECNICO.search("corrige o bug do chat") and not TECNICO.search("liga a lâmpada e me lembra de estudar")
from logica import AGENDA, corrige_nome, frases
assert AGENDA.search("lê minha agenda") and AGENDA.search("o que tenho hoje?") and not AGENDA.search("tá certo")
from logica import afirma_sem_executar
assert afirma_sem_executar("liga a lâmpada", "Lâmpada ligada, senhor.", "Lâmpada ligada, senhor.")
assert not afirma_sem_executar("liga a lâmpada", 'x\n\x01RESULT:"Lâmpada ligada."', "Lâmpada ligada.")
assert not afirma_sem_executar("que horas são", "São nove horas, senhor.", "São nove horas, senhor.")
assert corrige_nome("Hey, Jeffs. Liga a luz") == "Hey, Jarvis. Liga a luz" and corrige_nome("Hej, Jeves") == "Hej, Jarvis"
assert corrige_nome("o Jeff chegou") == "o Jeff chegou"
assert corrige_nome("Jarvis, abre o espotifai") == "Jarvis, abre o Spotify"
assert corrige_nome("liga a lampada") == "liga a lâmpada" and corrige_nome("abre o Obsidian") == "abre o Obsidian"
assert corrige_nome("abre o mudle e o uatsapp") == "abre o Moodle e o WhatsApp"
assert corrige_nome("toca no Spotify") == "toca no Spotify"
assert corrige_nome("Jarvis, discorde de mim quando eu estiver errado") == "Jarvis, discorde de mim quando eu estiver errado"
assert corrige_nome("abre o discord") == "abre o Discord"
assert corrige_nome("Qual o clínio de hoje?") == "Qual o clima de hoje?"
for palavra in ("clínio", "clínia", "clína", "clinio", "clinia", "clina"):
    assert corrige_nome(f"Qual o {palavra} de hoje?") == "Qual o clima de hoje?", palavra
assert corrige_nome("vou à clínica") == "vou à clínica"
from logica import VOCABULARIO
assert all(p in VOCABULARIO for p in ("Spotify", "lâmpada", "tomada", "tarefa", "faculdade", "Moodle"))
assert all(p in VOCABULARIO.lower() for p in ("clima", "previsão do tempo", "cotação"))
from logica import PARADA
assert PARADA.match("Jarvis, fica quieto.") and PARADA.match("Cala a boca") and not PARADA.match("fica quieto na lâmpada hoje")
print("ok")

assert frases("Bom dia. Agora são 9:45 e você est") == (["Bom dia."], "Agora são 9:45 e você est")
assert frases("Sem ponto") == ([], "Sem ponto")
print("ok")

from logica import Palmas
def palmas(seq, **kw):
    p = Palmas(**kw)
    return [p.bloco(pico, rms) for pico, rms in seq]
fundo, palma, fala = (0.02, 0.005), (0.6, 0.05), (0.6, 0.3)
assert True in palmas([fundo] * 5 + [palma, fundo, fundo, palma] + [fundo] * 10)         # duas palmas (0,24 s) e silêncio depois
assert not any(palmas([fundo] * 5 + [palma] + [fundo] * 20))                              # uma só
assert not any(palmas([fundo] * 5 + [palma] + [fundo] * 14 + [palma] + [fundo] * 10))    # espaçadas demais (1,2 s)
assert not any(palmas([fundo] * 5 + [palma, palma] + [fundo] * 10))                       # mesma palma em 2 blocos
assert not any(palmas([fala] * 30))                                                       # voz/música sustentada
assert not any(palmas([fundo] * 5 + [palma, fundo, fundo] * 6 + [fundo] * 10))            # teclado: batidas em sequência
assert not any(palmas([fundo] * 5 + [palma, fundo, fundo, palma, fundo, fundo, palma] + [fundo] * 10))  # duas + uma terceira
assert not any(palmas([fundo] * 5 + [palma, fundo, palma, fundo, fundo, palma, fundo, palma] + [fundo] * 10))  # rajada irregular
assert not any(palmas([fundo] * 5 + [(0.28, 0.005), fundo, fundo, (0.28, 0.005)] + [fundo] * 10))  # batida fraca (< pico mínimo)
assert True in palmas([fundo] * 5 + [palma] + [fundo] * 3 + [palma] + [fundo] * 10)      # 0,32 s entre elas, ainda vale
print("ok palmas")

from logica import ECO_PROPRIO
assert ECO_PROPRIO.search("Redão, senhor, não compreendi, poderia repetir.") and not ECO_PROPRIO.search("abre o spotify")
print("ok eco")

from comandos import comando_local as cl
um = lambda f: (cl(f) or [{}])[0]
assert um("Jarvis, liga a lâmpada.")["acao"] == "luz_ligar" and um("Heligar a lâmpada")["acao"] == "luz_ligar"
assert um("desliga a luz por favor")["acao"] == "luz_desligar" and um("apaga a lâmpada")["acao"] == "luz_desligar"
assert [p["acao"] for p in cl("desliga a tomada")] == ["tomada_desligar"] and [p["acao"] for p in cl("liga a luz e a tomada")] == ["luz_ligar", "tomada_ligar"]
assert um("a lâmpada tá ligada?")["acao"] == "luz_estado" and um("a lâmpada está acesa")["acao"] == "luz_estado"
assert um("passa a música")["args"] == {"acao": "proxima"} and um("próxima")["args"] == {"acao": "proxima"}
assert um("volta a música")["args"] == {"acao": "anterior"} and um("volta")["args"] == {"acao": "anterior"}
assert um("pausa a música")["args"] == {"acao": "pausar"} and um("continua")["args"] == {"acao": "tocar"}
assert um("toca legião urbana")["args"] == {"busca": "legiao urbana"} and um("toca")["acao"] == "musica"
assert um("abre o Spotify")["args"] == {"app": "spotify"} and um("abre o terminal")["args"] == {"app": "terminal"} and cl("abre o fogão") is None
assert um("fecha essa janela") == {"local": "fechar_janela"} and um("Jarvis, fecha a janela")["local"] == "fechar_janela"
assert um("aumenta o volume")["args"]["acao"] == "aumentar" and um("volume em 40")["args"] == {"acao": "definir", "nivel": 40} and um("silencia")["args"]["acao"] == "silenciar"
assert cl("passa a hora do jantar") is None and cl("como está minha rotina") is None and cl("volta pra tela anterior") is None
print("ok comandos")

# hora e data por regra, em Brasília (o modelo não sabia e respondia "não compreendi")
from datetime import datetime
from comandos import comando_local, fala_data, fala_hora
for f in ("Que horas são?", "Jarvis, que horas são?", "Que horas são, meu brother?", "me diz as horas", "Que hora é?"):
    assert comando_local(f) == [{"local": "hora"}], f
for f in ("Que dia é hoje?", "qual a data de hoje", "Em que dia estamos?"):
    assert comando_local(f) == [{"local": "data"}], f
assert comando_local("passa a hora da música") != [{"local": "hora"}]
assert fala_hora(datetime(2026, 10, 29, 10, 16)) == "São 10 horas e 16 minutos."
assert fala_hora(datetime(2026, 10, 29, 1, 0)) == "É 1 hora."
assert fala_data(datetime(2026, 10, 29)) == "Hoje é quinta-feira, 29 de outubro de 2026."
print("ok hora")

# Fusos: só nomes da tabela interceptam o fluxo anterior de hora/agenda/pesquisa.
from datetime import timezone
from comandos import FUSOS, lugar_do_pedido, fala_hora_em
for pedido in (
    "que horas são no Japão?", "que horas são no Japão agora", "que horas são no Japão hoje",
    "que horas são em Tóquio agora", "que hora é a do Japão agora hoje aí aqui já?",
    "Que horas são em o Japão?",
):
    assert lugar_do_pedido(pedido) == {"nome": "Tóquio", "tz": "Asia/Tokyo"}, pedido
    assert comando_local(pedido) == [{"local": "hora_em", "nome": "Tóquio", "tz": "Asia/Tokyo"}], pedido
for pedido, nome, tz in (
    ("que horas são em Lisboa", "Lisboa", "Europe/Lisbon"),
    ("que horas são em Nova York", "Nova York", "America/New_York"),
    ("que horas são em Paris", "Paris", "Europe/Paris"),
    ("que dia é em Sydney", "Sydney", "Australia/Sydney"),
    ("que horas são na Cidade do México", "Cidade do México", "America/Mexico_City"),
):
    assert lugar_do_pedido(pedido) == {"nome": nome, "tz": tz}, pedido
for pedido in (
    "que horas são aí?", "que horas são aqui?", "que horas são?", "que horas são agora",
    "que horas são em aí?", "que horas são em aqui agora?",
    "que horas é minha aula da faculdade", "que horas é o jogo do Flamengo",
    "que dia é a prova de cálculo", "passa a hora da música", "como está o tempo no Japão?",
    "que hora é em Narnia", "que horas é no Narnia", "que horas de Narnia",
):
    assert lugar_do_pedido(pedido) is None, pedido
for pedido in ("que horas são aí?", "que horas são?", "que horas são agora", "que horas é minha aula da faculdade"):
    assert comando_local(pedido) == [{"local": "hora"}], pedido
assert comando_local("que dia é a prova de cálculo") is None
for pedido in ("que horas são em Narnia", "que horas são no Narnia agora", "que dia é na Narnia hoje"):
    assert lugar_do_pedido(pedido) == {"desconhecido": "narnia"}, pedido
    assert comando_local(pedido) == [{"local": "fuso_desconhecido", "nome": "narnia"}], pedido
assert fala_hora_em("Asia/Tokyo", "Tóquio", datetime(2026, 11, 1, 12, tzinfo=timezone.utc)) == "Em Tóquio são 21:00 de domingo, 1 de novembro."
assert "13:00" in fala_hora_em("Europe/Lisbon", "Lisboa", datetime(2026, 7, 15, 12, tzinfo=timezone.utc))
assert "12:00" in fala_hora_em("Europe/Lisbon", "Lisboa", datetime(2026, 1, 15, 12, tzinfo=timezone.utc))
assert fala_hora_em("Asia/Tokyo", "Tóquio", datetime(2026, 11, 1, 23, 30, tzinfo=timezone.utc)) == "Em Tóquio são 08:30 de segunda-feira, 2 de novembro."
print("ok hora em")

# Módulos locais: reconhecer não importa psutil nem consulta o PC real.
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch
import subprocess
import threading
import modulos
from modulos import pc

# Mantém as tabelas de TS e Python idênticas (chaves, nomes e fusos).
import re
tabela_ts = (Path(__file__).resolve().parent.parent / "lib/ferramentas/hora_em.ts").read_text()
assert FUSOS == {chave: {"nome": nome, "tz": tz} for chave, nome, tz in re.findall(
    r'^\s*"([^"]+)": \{ nome: "([^"]+)", tz: "([^"]+)" \},?$', tabela_ts, re.MULTILINE
)}

for pedido in (
    "Quanto de memória livre?", "Quanta memória tenho?", "Qual o uso de RAM?",
    "Quanto espaço livre no disco?", "Como está a CPU?", "Uso da GPU",
    "Quais processos estão rodando?", "Status do serviço jarvis-voz",
    "O serviço jarvis está ativo?", "Quais serviços do sistema falharam?",
    "Como está o PC?", "RAM", "Jarvis, mostra a placa de vídeo, por favor.",
):
    assert pc.casa(pedido) and modulos.encontra(pedido) is pc, pedido
for pedido in (
    "liga a lâmpada", "que horas são?", "como está minha rotina?",
    "me lembra de verificar a RAM", "cria uma tarefa para limpar o disco",
    "quanto custa uma GPU?",
    "minha memória está ruim", "qual a cor do meu PC?", "como abrir o computador?", "toca música", "",
):
    assert not pc.casa(pedido) and modulos.encontra(pedido) is None, pedido
assert not pc.casa("explica o que é CPU") and modulos.encontra("explica o que é CPU") is modulos.web
with patch.object(pc, "_recurso", side_effect=AssertionError("consulta durante reconhecimento")), \
     patch.object(pc.subprocess, "run", side_effect=AssertionError("comando durante reconhecimento")):
    assert pc.casa("uso da GPU") and pc.casa("memória livre")
    for pedido in (
        "reinicia o serviço jarvis", "mata o processo 123", "libera RAM", "para o serviço jarvis",
        "reinicia o serviço plymouth-start", "stop o serviço app-restart.service",
        "status do serviço plymouth-start e reinicia", "para o serviço app-stop",
    ):
        assert pc.casa(pedido), pedido
        assert "só faz consultas" in pc.executa(pedido), pedido

primeiro = SimpleNamespace(casa=Mock(return_value=True), executa=Mock(return_value="primeiro"))
segundo = SimpleNamespace(casa=Mock(return_value=True), executa=Mock(return_value="segundo"))
with patch.object(modulos, "MODULOS", (primeiro, segundo)):
    assert modulos.encontra("pedido") is primeiro
    segundo.casa.assert_not_called()
with patch.object(modulos, "MODULOS", ()):
    assert modulos.encontra("uso da RAM") is None

GiB = 1024 ** 3
class ErroPsutil(Exception):
    pass

class ProcessoInacessivel:
    @property
    def info(self):
        raise ErroPsutil()

psutil_falso = SimpleNamespace(
    Error=ErroPsutil,
    virtual_memory=Mock(return_value=SimpleNamespace(available=6 * GiB, total=16 * GiB, percent=62.5)),
    disk_usage=Mock(return_value=SimpleNamespace(free=100 * GiB, total=500 * GiB, percent=80)),
    cpu_percent=Mock(return_value=12.5),
    process_iter=Mock(return_value=[
        SimpleNamespace(info={"pid": i, "name": f"processo{i}", "memory_info": SimpleNamespace(rss=i * GiB)})
        for i in range(1, 8)
    ] + [ProcessoInacessivel(), SimpleNamespace(info={"pid": 99, "name": "sumiu", "memory_info": None})]),
)
with patch.dict(sys.modules, {"psutil": psutil_falso}):
    assert pc.executa("memória livre") == "RAM: 6,0 GiB disponíveis de 16,0 GiB; 62,5% em uso."
    assert pc.executa("espaço no disco") == "Disco do sistema: 100,0 GiB livres de 500,0 GiB; 80,0% em uso."
    psutil_falso.disk_usage.assert_called_once_with("/")
    assert pc.executa("uso da CPU") == "CPU: 12,5% em uso."
    psutil_falso.cpu_percent.assert_called_once_with(interval=0.2)
    processos = pc.executa("quais processos estão rodando para mim?")
    assert "maior uso de RAM" in processos and "PID 7" in processos and "PID 2" not in processos
    assert processos.index("PID 7") < processos.index("PID 6") and "sumiu" not in processos
    psutil_falso.process_iter.assert_called_once_with(["pid", "name", "memory_info"])
    with patch.object(psutil_falso, "process_iter", return_value=[]):
        assert "Nenhum processo" in pc.executa("lista os processos")
    with patch.object(psutil_falso, "virtual_memory", side_effect=ErroPsutil):
        assert "Não consegui consultar ram" in pc.executa("RAM")
with patch.dict(sys.modules, {"psutil": None}):
    assert "requer psutil" in pc.executa("RAM")
    with patch.object(pc.subprocess, "run", return_value=SimpleNamespace(stdout="NVIDIA Teste, 25, 1024, 4096\n")) as run:
        assert pc.executa("uso da GPU") == "NVIDIA Teste: 25,0% em uso; VRAM 1024,0 de 4096,0 MiB."
        run.assert_called_once_with(
            ["nvidia-smi", "--query-gpu=name,utilization.gpu,memory.used,memory.total", "--format=csv,noheader,nounits"],
            shell=False, capture_output=True, text=True, check=True, timeout=3,
        )
for erro in (FileNotFoundError(), subprocess.TimeoutExpired("nvidia-smi", 3), subprocess.CalledProcessError(1, "nvidia-smi")):
    with patch.object(pc.subprocess, "run", side_effect=erro):
        assert "Não consegui consultar gpu" in pc.executa("uso da GPU")
for indisponivel in ("N/A", "[N/A]"):
    for campos, esperado in (
        (f"{indisponivel}, 0, 4096", "uso indisponível; VRAM 0,0 de 4096,0 MiB"),
        (f"25, {indisponivel}, 4096", "25,0% em uso; VRAM indisponível de 4096,0 MiB"),
        (f"25, 1024, {indisponivel}", "25,0% em uso; VRAM 1024,0 de indisponível MiB"),
        (f"{indisponivel}, {indisponivel}, {indisponivel}", "uso indisponível; VRAM indisponível de indisponível MiB"),
    ):
        saida = f"NVIDIA Antes, 10, 512, 2048\nNVIDIA Parcial, {campos}\nNVIDIA Depois, 50, 2048, 8192\n"
        with patch.object(pc.subprocess, "run", return_value=SimpleNamespace(stdout=saida)):
            assert pc.executa("GPU") == (
                "NVIDIA Antes: 10,0% em uso; VRAM 512,0 de 2048,0 MiB; "
                f"NVIDIA Parcial: {esperado}; "
                "NVIDIA Depois: 50,0% em uso; VRAM 2048,0 de 8192,0 MiB."
            )
with patch.object(pc.subprocess, "run", return_value=SimpleNamespace(stdout="")):
    assert "Nenhuma GPU" in pc.executa("GPU")

with patch.object(pc.subprocess, "run", return_value=SimpleNamespace(stdout="Id=jarvis-voz.service\nLoadState=loaded\nActiveState=active\nSubState=running\n")) as run:
    assert pc.executa("Status do serviço jarvis-voz") == "Serviço jarvis-voz.service: active, running."
    run.assert_called_once_with(
        ["systemctl", "--user", "--no-pager", "--no-ask-password", "show", "--property=Id,LoadState,ActiveState,SubState", "--", "jarvis-voz.service"],
        shell=False, capture_output=True, text=True, check=True, timeout=3,
    )
    assert "active, running" in pc.executa("O serviço jarvis-voz está ativo?")
    assert run.call_args.args[0][-1] == "jarvis-voz.service"
for unidade in ("plymouth-start", "app-stop.service", "app-restart", "start", "stop", "restart"):
    nome = unidade if unidade.endswith(".service") else unidade + ".service"
    for escopo, opcao in (("do usuário", "--user"), ("do sistema", "--system")):
        with patch.object(pc.subprocess, "run", return_value=SimpleNamespace(stdout="LoadState=loaded\nActiveState=active\nSubState=running\n")) as run:
            pedido = f"Status do serviço {escopo} {unidade}"
            assert pc.casa(pedido), pedido
            assert pc.executa(pedido) == f"Serviço {nome}: active, running.", pedido
            run.assert_called_once_with(
                ["systemctl", opcao, "--no-pager", "--no-ask-password", "show", "--property=Id,LoadState,ActiveState,SubState", "--", nome],
                shell=False, capture_output=True, text=True, check=True, timeout=3,
            )
with patch.object(pc.subprocess, "run", return_value=SimpleNamespace(stdout="LoadState=not-found\n")):
    assert "não encontrado" in pc.executa("status do serviço ausente")
with patch.object(pc.subprocess, "run", side_effect=subprocess.CalledProcessError(1, "systemctl", output="LoadState=not-found\n")):
    assert "não encontrado" in pc.executa("status do serviço ausente")
with patch.object(pc.subprocess, "run", return_value=SimpleNamespace(stdout="dbus.service loaded failed failed Serviço de teste\n")) as run:
    assert "dbus.service: failed, failed" in pc.executa("quais serviços do sistema falharam?")
    assert run.call_args.args[0] == ["systemctl", "--system", "--no-pager", "--no-ask-password", "list-units", "--type=service", "--all", "--plain", "--no-legend", "--state=failed"]
with patch.object(pc.subprocess, "run", return_value=SimpleNamespace(stdout="")) as run:
    assert "Nenhum serviço com falha" in pc.executa("lista os serviços com falha")
    assert run.call_args.args[0][1] == "--user"
with patch.object(pc.subprocess, "run", side_effect=FileNotFoundError):
    assert "Não consegui consultar servicos" in pc.executa("lista os serviços")
with patch.object(pc.subprocess, "run", side_effect=AssertionError("nome inseguro")):
    for pedido in ("status do serviço jarvis; id", "status do serviço $(id)", "status do serviço --help", "status do serviço ../../etc/passwd"):
        assert "Informe" in pc.executa(pedido), pedido

# Exercita Voz.executa sem carregar áudio/modelos, ler .env.local ou chamar rede.
with patch.dict(sys.modules, {"numpy": SimpleNamespace(ndarray=object)}), \
     patch.object(Path, "read_text", return_value="JARVIS_SESSION_SECRET=teste\n"):
    import jarvis_voz
voz = jarvis_voz.Voz.__new__(jarvis_voz.Voz)
voz.historico = []
voz.trava_fala = threading.RLock()
voz.abortar = threading.Event()
with patch.object(jarvis_voz, "post", side_effect=AssertionError("rede em consulta de fuso")), \
     patch.object(jarvis_voz, "post_stream", side_effect=AssertionError("modelo em consulta de fuso")):
    for pedido in ("que horas são no Japão?", "que horas são no Japão agora", "que horas são em Tóquio hoje"):
        resposta = list(voz.executa(pedido))
        assert len(resposta) == 1 and resposta[0].startswith("Em Tóquio são "), resposta
    assert list(voz.executa("que horas são em Narnia")) == ["Não sei o fuso de Narnia, diga o nome de uma cidade grande."]
    assert list(voz.executa("que horas é minha aula da faculdade"))[0].startswith(("São ", "É "))
with patch.object(jarvis_voz.modulo_web, "executa", return_value="Pesquisa do jogo.") as pesquisa:
    assert list(voz.executa("que horas é o jogo do Flamengo")) == ["Pesquisa do jogo."]
    pesquisa.assert_called_once_with("que horas é o jogo do Flamengo")
with patch.object(jarvis_voz, "post", side_effect=AssertionError("rede em consulta local")), \
     patch.object(jarvis_voz, "post_stream", side_effect=AssertionError("modelo em consulta local")), \
     patch.dict(sys.modules, {"psutil": psutil_falso}):
    assert list(voz.executa("memória livre")) == ["RAM: 6,0 GiB disponíveis de 16,0 GiB; 62,5% em uso."]
    assert "só faz consultas" in list(voz.executa("reinicia o serviço jarvis"))[0]
    with patch.object(pc.subprocess, "run", side_effect=FileNotFoundError):
        assert "Não consegui consultar gpu" in list(voz.executa("GPU"))[0]
    with patch.object(jarvis_voz, "fala_hora", return_value="São 10 horas."):
        assert list(voz.executa("que horas são?")) == ["São 10 horas."]
with patch.object(jarvis_voz, "post_stream", return_value=iter(["Às ordens."])) as stream:
    assert list(voz.executa("bom dia")) == ["Às ordens."]
    assert stream.call_args.args[0] == "/api/chat"
print("ok módulos PC")

# Módulos apps e codigo: sem abrir nada nem usar a rede de verdade.
from modulos import apps, codigo
for pedido in ("abre o spotify", "Jarvis, fecha o Discord", "abrir o vs code", "feche o terminal"):
    assert apps.casa(pedido) and modulos.encontra(pedido) is apps, pedido
for pedido in ("abre o geladeira", "fecha a janela", "toca música", "abre a porta", "abrir"):
    assert not apps.casa(pedido), pedido
with patch.object(apps.subprocess, "Popen") as popen, patch.object(apps.subprocess, "run") as run:
    assert apps.executa("abre o spotify") == "Abrindo."
    assert popen.call_args.args[0] == ["flatpak", "run", "com.spotify.Client"] and popen.call_args.kwargs["shell"] is False
    run.return_value = SimpleNamespace(returncode=0)
    assert apps.executa("fecha o discord") == "Fechando."
    assert run.call_args.args[0] == ["pkill", "-f", "discord"]
    run.return_value = SimpleNamespace(returncode=1)
    assert "não está aberto" in apps.executa("fecha o discord")
    assert "página web" in apps.executa("fecha o gmail")
with patch.object(apps.subprocess, "Popen", side_effect=FileNotFoundError):
    assert "Não consegui" in apps.executa("abre o discord")

for pedido in ("implementa consulta de RAM no código", "corrige o bug do chat", "manda pro flow refatorar o endpoint"):
    assert codigo.casa(pedido) and modulos.encontra(pedido) is codigo, pedido
for pedido in ("liga a lâmpada", "me lembra de revisar o código", "cria uma tarefa de projeto", "que horas são?"):
    assert not codigo.casa(pedido), pedido
falso = Mock(return_value='{"rota": "flow", "msg": "Encaminhei ao Flow."}')
with patch.object(codigo, "post", falso):
    assert codigo.executa("corrige o bug do chat") == "Encaminhei ao Flow."
    assert falso.call_args.args[0] == "/api/assistant"
    assert json.loads(falso.call_args.args[1])["pedido"] == "corrige o bug do chat"
    codigo.executa("corrige também", [{"role": "user", "content": "x"}])
    assert json.loads(falso.call_args.args[1])["messages"] == [{"role": "user", "content": "x"}]
with patch.object(codigo, "post", Mock(return_value='{"rota": "esclarecer", "pergunta": "Qual projeto?"}')):
    assert codigo.executa("corrige o bug do chat") == "Qual projeto?"
with patch.object(codigo, "post", Mock(return_value='{"rota": "chat"}')):
    assert codigo.executa("explica o que é código") is None
with patch.object(codigo, "post", None):
    assert "não está disponível" in codigo.executa("corrige o bug do chat")
assert jarvis_voz.modulo_codigo.post is jarvis_voz.post
print("ok módulos apps e codigo")

# Pesquisa web: só o pedido sai; rede, áudio e notificações são simulados.
import threading
import uuid
from urllib.error import HTTPError, URLError
from modulos import web

assert modulos.MODULOS == (pc, apps, codigo, web)
for pedido in (
    "quem foi Santos Dumont", "o que é fotossíntese", "pesquisa sobre buracos negros",
    "qual é a capital da Austrália", "quantos ossos tem o corpo humano",
    "QUEM É SANTOS DUMONT", "O QUE E FOTOSSINTESE", "procura na internet sobre Marte",
    "busca sobre baleias", "quando nasceu Santos Dumont", "onde fica Canberra",
    "Qual o clima para hoje?", corrige_nome("Qual o clínio de hoje?"),
    "cotação do dólar", "quanto está o dólar", "placar do jogo do Flamengo",
    "previsão do tempo amanhã", "quanto custa um iPhone 17", "que horas abre o Carrefour",
    "notícias de hoje", "tempo hoje", "tempo amanhã", "tempo agora", "tempo em Brasília",
    "tempo no Rio", "tempo na Bahia", "tempo para hoje", "temperatura em Brasília",
    "vai chover hoje", "chuva amanhã", "cotação do euro", "quanto vale o bitcoin",
    "preço da gasolina", "preço do café", "resultado do jogo", "jogo da seleção",
    "quem ganhou o jogo", "quanto tá o dólar", "Carrefour abre que horas",
    "horário de funcionamento do Carrefour",
):
    assert web.casa(pedido) and modulos.encontra(pedido) is web, pedido
for pedido in (
    "liga a luz", "quais são minhas tarefas", "o que eu tenho hoje",
    "corrige o bug do chat", "pesquisa o código do componente",
    "pesquisa meu saldo", "busca minha agenda", "pesquisa tarefas", "pesquisa lembretes",
    "pesquisa quanto gastei", "pesquisa o meu saldo", "pesquisa no vault",
    "pesquisa summaryForAI", "pesquisa contextForAI", "pesquisa e liga a luz",
    "pesquisa se a lâmpada está ligada", "pesquisa e cria um botão no app",
    "liga a lâmpada", "como está minha agenda", "como está minha rotina?",
    "quais tarefas tenho hoje?", "Qual o trabalho da faculdade?", "como você está?",
    "quanto gastei esse mês?",
):
    assert not web.casa(pedido), pedido
    assert not web.pergunta(pedido), pedido
for pedido in ("tempo", "quanto tempo falta pra tarefa"):
    assert not web.casa(pedido), pedido
for pedido in (
    "Qual a altura do Everest?", "Qual a população de Marte?", "que horas são?",
    "qual a altura do Everest", "quais países ficam na Europa", "quem venceu a corrida",
    "quanto pesa uma baleia", "quanta água há no oceano", "quantos países há na Europa",
    "quando começa o inverno", "onde nasceu Machado de Assis", "como chove",
    "por que chove", "porque chove", "o que causa a chuva", "que país venceu",
    "Haverá eclipse amanhã?",
):
    assert web.pergunta(pedido), pedido
for pedido in (
    "abre o Spotify", "bom dia", "qualquer coisa", "qual a agenda de hoje?",
    "como está a rotina?", "Qual a aula de hoje?", "Quando é a prova?",
    "Como acessar o Moodle?", "Qual o estágio?", "Como está o email?",
    "Como está o e-mail?", "Como está o Gmail?", "Qual o treino?", "Qual o peso?",
    "Qual o hábito?", "Como está o diário?", "Qual a lista de mercado?",
    "Qual a música?", "Qual o saldo?", "Qual a fatura?", "Qual o cartão?",
    "Qual o gasto?", "Qual o compromisso?", "Qual o evento?", "Como está, Jarvis?",
):
    assert not web.pergunta(pedido), pedido

# Rede de segurança só depois dos locais; não usa o chat com histórico nem faz rede aqui.
pedido = "Qual a população de Marte?"
assert modulos.encontra(pedido) is None
with patch.object(jarvis_voz, "comando_local", return_value=None) as local, \
     patch.object(jarvis_voz, "post", side_effect=AssertionError("rede fora do módulo")), \
     patch.object(jarvis_voz, "post_stream", side_effect=AssertionError("chat em pergunta web")), \
     patch.object(web, "post", Mock()) as post_web, patch.object(web, "inicia") as inicia:
    assert list(voz.executa(pedido)) == ["Certo, vou pesquisar e te retorno."]
    local.assert_called_once_with(pedido)
    inicia.assert_called_once()
    post_web.assert_not_called()
with patch.object(jarvis_voz, "post", side_effect=AssertionError("rede em hora local")), \
     patch.object(jarvis_voz, "post_stream", side_effect=AssertionError("chat em hora local")), \
     patch.object(jarvis_voz, "comando_local", wraps=jarvis_voz.comando_local) as local, \
     patch.object(jarvis_voz, "fala_hora", return_value="São 10 horas."), \
     patch.object(web, "executa", side_effect=AssertionError("web em hora local")):
    assert list(voz.executa("que horas são?")) == ["São 10 horas."]
    local.assert_called_once_with("que horas são?")
with patch.object(jarvis_voz, "post", return_value='{"msg": "Lâmpada ligada."}') as post_local, \
     patch.object(jarvis_voz, "post_stream", side_effect=AssertionError("chat em ação local")), \
     patch.object(jarvis_voz, "comando_local", wraps=jarvis_voz.comando_local) as local, \
     patch.object(web, "executa", side_effect=AssertionError("web em ação local")):
    assert list(voz.executa("liga a lâmpada")) == ["Lâmpada ligada."]
    local.assert_called_once_with("liga a lâmpada")
    post_local.assert_called_once()
    assert post_local.call_args.args[0] == "/api/voz/acao"
    assert json.loads(post_local.call_args.args[1])["acao"] == "luz_ligar"
with patch.object(jarvis_voz, "comando_local", side_effect=AssertionError("hora antes da web")), \
     patch.object(web, "executa", return_value="Certo, vou pesquisar e te retorno.") as pesquisa:
    assert list(voz.executa("que horas abre o Carrefour")) == ["Certo, vou pesquisar e te retorno."]
    pesquisa.assert_called_once_with("que horas abre o Carrefour")
for pedido in ("como está minha agenda", "como está minha rotina?", "Qual o trabalho da faculdade?", "como você está?"):
    with patch.object(jarvis_voz, "post_stream", return_value=iter(["Às ordens."])) as stream, \
         patch.object(web, "executa", side_effect=AssertionError("web em pergunta pessoal")):
        assert list(voz.executa(pedido)) == ["Às ordens."], pedido
        assert stream.call_args.args[0] == "/api/chat"

with patch.object(web, "post", Mock()) as post_web, \
     patch.object(web, "retorno", Mock()) as retorno, patch.object(web, "inicia") as inicia:
    fala = web.executa("quem foi Santos Dumont")
    assert fala == "Certo, vou pesquisar e te retorno." and "não compreendi" not in fala
    inicia.assert_called_once()
    assert callable(inicia.call_args.args[0])
    post_web.assert_not_called()
    retorno.assert_not_called()

pedido = "quem foi Santos Dumont"
with patch.object(web, "post", Mock(return_value=RESULT + json.dumps("Foi um pioneiro da aviação."))) as post_web, \
     patch.object(web, "retorno", Mock()) as retorno, \
     patch.object(web, "inicia", side_effect=lambda alvo: alvo()) as inicia:
    web.executa(pedido)
    post_web.assert_called_once()
    caminho, bruto, tipo = post_web.call_args.args
    corpo = json.loads(bruto)
    assert caminho == "/api/chat" and tipo == "application/json"
    assert set(corpo) == {"reqId", "messages", "rapido"} and corpo["rapido"] is True
    assert str(uuid.UUID(corpo["reqId"])) == corpo["reqId"] and uuid.UUID(corpo["reqId"]).version == 4
    assert corpo["messages"] == [{"role": "user", "content": pedido}]
    retorno.assert_called_once_with("Foi um pioneiro da aviação.")
    web.executa(pedido)
    assert json.loads(post_web.call_args.args[1])["reqId"] != corpo["reqId"]
    assert post_web.call_count == inicia.call_count == retorno.call_count == 2

for erro in (URLError("fora do ar"), TimeoutError(), HTTPError("http://localhost/api/chat", 503, "fora do ar", {}, None)):
    with patch.object(web, "post", Mock(side_effect=erro)) as post_web, \
         patch.object(web, "retorno", Mock()) as retorno, \
         patch.object(web, "inicia", side_effect=lambda alvo: alvo()):
        assert "vou pesquisar e te retorno" in web.executa(pedido)
        post_web.assert_called_once()
        retorno.assert_called_once_with("Perdão, senhor, não consegui concluir a pesquisa.")

# Resposta repetida do servidor chega como texto puro; nunca há nova tentativa.
with patch.object(web, "post", Mock(return_value="Pesquisa já concluída.")) as post_web, \
     patch.object(web, "retorno", Mock()) as retorno, \
     patch.object(web, "inicia", side_effect=lambda alvo: alvo()):
    web.executa(pedido)
    post_web.assert_called_once()
    retorno.assert_called_once_with("Pesquisa já concluída.")
for resposta in ("", "Perdão, senhor, não compreendi.", "**não**\ncompreendi"):
    with patch.object(web, "post", Mock(return_value=RESULT + json.dumps(resposta))), \
         patch.object(web, "retorno", Mock()) as retorno, \
         patch.object(web, "inicia", side_effect=lambda alvo: alvo()):
        web.executa(pedido)
        retorno.assert_called_once_with(web.FALHA)
        assert "não compreendi" not in retorno.call_args.args[0]
with patch.object(web, "post", None), patch.object(web, "inicia") as inicia:
    assert web.executa(pedido) == "A pesquisa não está disponível agora, senhor."
    inicia.assert_not_called()
with patch.object(web.threading, "Thread") as thread:
    alvo = Mock()
    web.inicia(alvo)
    thread.assert_called_once_with(target=alvo, daemon=True)
    thread.return_value.start.assert_called_once_with()
    alvo.assert_not_called()

assert jarvis_voz.modulo_web.post is jarvis_voz.post
with patch.dict(sys.modules, {
    "openwakeword.model": SimpleNamespace(Model=Mock()),
    "piper": SimpleNamespace(PiperVoice=SimpleNamespace(load=Mock())),
    "faster_whisper.vad": SimpleNamespace(get_vad_model=Mock()),
}), patch.object(jarvis_voz.Voz, "carrega_stt"), \
     patch.object(jarvis_voz, "fonte", return_value="teste"), \
     patch.object(jarvis_voz, "abre_mic"), patch.object(web, "retorno", None):
    voz_web = jarvis_voz.Voz()
    assert web.retorno == voz_web.retorno_pesquisa and callable(web.retorno)

# O turno fala a confirmação antes de receber o retorno e não incrementa confusos.
voz_web.historico = [{"role": "user", "content": "dado pessoal que não deve sair"}]
voz_web.confusos = 1
with patch.object(web, "post", Mock(return_value=RESULT + json.dumps("**Pioneiro** da aviação."))) as post_web, \
     patch.object(web, "retorno", voz_web.retorno_pesquisa), patch.object(web, "inicia") as inicia, \
     patch.object(voz_web, "transcreve", return_value=pedido), \
     patch.object(voz_web, "fala", return_value=False) as fala, \
     patch.object(jarvis_voz, "estado"), patch.object(jarvis_voz, "avisa") as avisa, \
     patch.object(jarvis_voz, "post_stream", side_effect=AssertionError("modelo em pesquisa")), \
     patch.object(jarvis_voz, "post", side_effect=AssertionError("rede fora do módulo")):
    assert voz_web.turno(None) == "segue" and voz_web.confusos == 0
    fala.assert_called_once_with("Certo, vou pesquisar e te retorno.")
    inicia.call_args.args[0]()
    assert fala.call_args.args == ("Pioneiro da aviação.",)
    avisa.assert_called_with("Pioneiro da aviação.", "Jarvis pesquisou")
    assert json.loads(post_web.call_args.args[1])["messages"] == [{"role": "user", "content": pedido}]

# Piper e paplay simulados: fala normal e retorno usam a mesma trava.
def sintetiza(texto):
    assert voz_web.trava_fala.locked()
    return [SimpleNamespace(audio_int16_bytes=b"audio")]

voz_web.tts.synthesize.side_effect = sintetiza
with patch.object(voz_web, "trava_fala", threading.Lock()), \
     patch.object(jarvis_voz.threading, "Thread"), \
     patch.object(jarvis_voz.subprocess, "Popen") as popen, \
     patch.object(jarvis_voz, "saida", return_value=[]), \
     patch.object(jarvis_voz, "avisa") as avisa, patch.object(voz_web, "descarta_audio"):
    assert voz_web.fala("Certo.") is False
    voz_web.retorno_pesquisa("**Pioneiro** da aviação.")
    assert voz_web.tts.synthesize.call_args_list[0].args == ("Certo.",)
    assert voz_web.tts.synthesize.call_args_list[1].args == ("Pioneiro da aviação.",)
    assert popen.call_count == 2 and not voz_web.trava_fala.locked()
    avisa.assert_called_once_with("Pioneiro da aviação.", "Jarvis pesquisou")
print("ok módulo web")

# Cérebro da voz: pessoais nunca passam pelo assistant; código compartilha o id com o chat.
from logica import atalho_flow
for pedido in ("cria uma tarefa no app", "adiciona uma tarefa no projeto da faculdade", "cria uma tarefa de projeto"):
    assert not atalho_flow(pedido) and not codigo.casa(pedido), pedido
    with patch.object(jarvis_voz, "post", side_effect=AssertionError("assistant em pedido pessoal")), \
         patch.object(codigo, "post", side_effect=AssertionError("Flow em pedido pessoal")), \
         patch.object(jarvis_voz, "post_stream", return_value=iter([RESULT + json.dumps("Tarefa criada.")])) as stream:
        assert list(voz.executa(pedido)) == ["Tarefa criada."]
        caminho, bruto, tipo = stream.call_args.args
        corpo = json.loads(bruto)
        assert caminho == "/api/chat" and tipo == "application/json"
        assert corpo["voz"] is True and corpo["rapido"] is True
        assert corpo["messages"][-1] == {"role": "user", "content": pedido}
        assert "summaryForAI" not in bruto.decode() and "contextForAI" not in bruto.decode()
assert atalho_flow("crie um endpoint no app Jarvis")
with patch.object(jarvis_voz, "post", side_effect=AssertionError("efeito local em pedido misto")), \
     patch.object(jarvis_voz, "post_stream", side_effect=AssertionError("chat em pedido misto")), \
     patch.object(codigo, "post", side_effect=AssertionError("Flow em pedido misto")):
    assert "primeiro" in list(voz.executa("liga a lâmpada e cria tarefa corrige código"))[0]
for pedido in ("cria uma tarefa de deploy", "anota um commit", "me lembra do projeto", "adiciona um hábito no aplicativo"):
    assert not atalho_flow(pedido), pedido
with patch.object(codigo, "post", return_value='{"rota":"chat"}') as assistant, \
     patch.object(jarvis_voz, "post_stream", return_value=iter(["Às ordens."])) as stream:
    voz.historico = [{"role": "assistant", "content": str(i)} for i in range(9)]
    assert list(voz.executa("crie um endpoint no app Jarvis")) == ["Às ordens."]
    corpo_assistant, corpo_chat = json.loads(assistant.call_args.args[1]), json.loads(stream.call_args.args[1])
    assert corpo_assistant["reqId"] == corpo_chat["reqId"]
    assert corpo_assistant["messages"] == voz.historico[-6:]
    assert corpo_chat["messages"][:-1] == voz.historico[-6:]
voz.historico = []
with patch.object(codigo, "post", return_value='{"rota":"esclarecer","pergunta":"Qual parte primeiro?"}') as assistant, \
     patch.object(jarvis_voz, "post_stream", side_effect=AssertionError("ação após pedido misto")), \
     patch.object(jarvis_voz, "post", side_effect=AssertionError("ação local antes de esclarecer")):
    assert list(voz.executa("liga a lâmpada e corrige o bug do chat")) == ["Qual parte primeiro?"]
    assistant.assert_called_once()

# O aviso pode falar enquanto turno espera a rede; resposta rápida cancela, erro não repete o POST.
voz.confusos = 0
ordem_falas = []
def fala_teste(texto):
    with voz.trava_fala:
        ordem_falas.append(texto)
    return False

def stream_lento(*args):
    threading.Event().wait(2.5)
    yield "Às ordens."

for lento in (False, True):
    ordem_falas.clear()
    with patch.object(voz, "transcreve", return_value="bom dia"), \
         patch.object(voz, "fala", side_effect=fala_teste, create=True), \
         patch.object(jarvis_voz, "estado"), patch.object(jarvis_voz, "avisa"), \
         patch.object(jarvis_voz, "post_stream", side_effect=stream_lento if lento else lambda *a: iter(["Às ordens."])) as stream:
        assert voz.turno(None) == "segue"
        assert ordem_falas == (["Um momento, senhor.", "Às ordens."] if lento else ["Às ordens."])
        stream.assert_called_once()
with patch.object(voz, "transcreve", return_value="cria uma tarefa no app"), \
     patch.object(voz, "fala", return_value=False, create=True) as fala, \
     patch.object(jarvis_voz, "estado"), patch.object(jarvis_voz, "avisa"), \
     patch.object(jarvis_voz, "post_stream", side_effect=HTTPError("local", 503, "falhou", {}, None)) as stream, \
     patch.object(codigo, "post", side_effect=AssertionError("Flow após erro")):
    assert voz.turno(None) == "segue"
    fala.assert_called_once_with("Perdão, senhor, não consegui concluir o pedido.")
    stream.assert_called_once()
voz.historico = []
print("ok cérebro da voz")

# Pop-up de voz: tabela, esfera e textos iguais a desktop/telas/voz.html.
from logica import FASES_VOZ, HALOS_MAX, deve_fechar, esfera, plano_orbe, vista
assert [(f["n"], f["r"], f["ruido"], f["brilho"], f["arco"]) for f in FASES_VOZ.values()] == [
    (320, 62, 0.10, 0.45, 30), (560, 84, 0.22, 1.0, 70), (560, 74, 0.06, 0.8, 120), (620, 88, 0.34, 1.0, 50)]
assert [f["rotulo"] for f in FASES_VOZ.values()] == ["STANDBY", "● REC", "PROCESSANDO", "▶ SAÍDA"]
pts = esfera(50, 17)
assert len(pts) == 50 and pts[0][0] == 1 and abs(pts[-1][0] + 1) < 1e-9 and pts == esfera(50, 17)

# Orçamento por quadro: um preenchimento por ponto, até 40 halos e dois nós em cache.
import math
assert HALOS_MAX == 40
for fase, p in FASES_VOZ.items():
    for giro in (0, 1, 3.7):
        for brilho in (p["brilho"], p["brilho"] * 0.15):
            plano = plano_orbe(fase, giro, p["r"], brilho, p["ruido"])
            assert len(plano) == p["n"], (fase, giro)
            grandes = [pt for pt in plano if pt[3] > 2.4]
            halos = [pt for pt in plano if pt[5]]
            assert len(halos) == min(HALOS_MAX, len(grandes)), (fase, giro)
            assert all(pt[3] > 2.4 for pt in halos)
            sem_halo = [pt for pt in grandes if not pt[5]]
            if halos and sem_halo:
                assert min(pt[4] for pt in halos) >= max(pt[4] for pt in sem_halo), (fase, giro)
            assert all(pt[0] == ("quadrado" if pt[3] < 2.4 else "disco") for pt in plano)
            discos = sum(pt[0] == "disco" for pt in plano)
            clips = discos + len(halos)
            assert clips <= discos + 40
            assert len(plano) + len(halos) + 2 <= p["n"] + 40 + 2
            if fase == "falando":
                assert discos < p["n"] / 2
                assert clips < p["n"] / 2 + 40

# Índice zero da fórmula antiga: polo norte (frente = 0,5), semente 17.
s1 = (17 * 16807) % 2147483647
s2 = (s1 * 16807) % 2147483647
tipo, x, y, tam, op, halo = plano_orbe("espera", 0, 62, 0.45, 0.10)[0]
assert math.isclose(x, 0, abs_tol=1e-12)
assert math.isclose(y, 62 * (1 + (s1 / 2147483647 - 0.5) * 0.10))
assert math.isclose(tam, 1.2 + 0.5 * 2.2 * s2 / 2147483647)
assert math.isclose(op, (0.18 + 0.5 * 0.8) * 0.45)
print("ok plano do orbe")

EM = 1_792_000_000_000  # 2026-10-14 17:46:40 UTC = 14:46:40 em Brasília
d = {"daemon": True, "fase": "ouvindo", "mudo": False, "nivel": 0.5, "ouvi": "oi", "resposta": "olá", "em": EM}
v = vista(d)
assert v["microfone"] == "Microfone ativo" and v["nivel"] == 0.5 and v["rotulo"] == "● REC" and v["ouvi"] == "oi" and v["resposta"] == "olá"
assert v["rodape"] == "ESTADO ▸ OUVINDO · 14/10/2026 14:46:40", v["rodape"]
assert vista({**d, "mudo": True})["microfone"] == "Microfone mudo" and vista({**d, "mudo": True})["nivel"] == 0
assert vista({**d, "nivel": 7})["nivel"] == 1 and vista({**d, "nivel": -2})["nivel"] == 0 and vista({**d, "nivel": "x"})["nivel"] == 0
assert vista({**d, "fase": "falando", "nivel": 0.5})["nivel"] == 0
assert vista({**d, "ouvi": ""})["ouvi"] == "Nenhuma fala ouvida" and vista({**d, "em": 0})["rodape"] == "ESTADO ▸ OUVINDO"
for ruim in ({**d, "daemon": False}, {**d, "fase": "xyz"}, None):
    v = vista(ruim)
    assert (v["disponivel"], v["rotulo"], v["texto"], v["microfone"], v["rodape"]) == (False, "INDISPONÍVEL", "Em espera", "Voz indisponível", "Sem estado atual da voz")
assert deve_fechar("espera", False, 0, 7, 6) and not deve_fechar("espera", False, 0, 6, 6)
assert not deve_fechar("espera", True, 0, 99, 6) and not deve_fechar("ouvindo", False, 0, 99, 6)
from logica import daemon_ativo
import subprocess
from types import SimpleNamespace
def roda_sc(codigo, saida):
    return lambda *a, **k: SimpleNamespace(returncode=codigo, stdout=saida)
def quebra(erro):
    def f(*a, **k): raise erro
    return f
assert daemon_ativo(roda_sc(0, "active\n")) is True
assert daemon_ativo(roda_sc(3, "inactive\n")) is False and daemon_ativo(roda_sc(0, "activating\n")) is False
assert daemon_ativo(quebra(OSError())) is False and daemon_ativo(quebra(subprocess.TimeoutExpired("systemctl", 2))) is False
velho = {k: x for k, x in d.items() if k != "daemon"}  # estado velho do Next, sem `daemon`
for ruim in (velho, {**velho, "daemon": False}, {**velho, "daemon": "true"}):
    v = vista(ruim)
    assert (v["disponivel"], v["rotulo"], v["microfone"], v["nivel"]) == (False, "INDISPONÍVEL", "Voz indisponível", 0)
v = vista({**velho, "daemon": True})
assert (v["disponivel"], v["microfone"], v["nivel"]) == (True, "Microfone ativo", 0.5)
v = vista({**velho, "nivel": 0.7, "daemon": True})
assert v["nivel"] == 0.7
assert '"daemon": True' not in open(os.path.join(os.path.dirname(__file__), "janela.py")).read().replace('{**e, "daemon": daemon_ativo()}', "")
print("ok pop-up de voz")

_fluxos = json.dumps([
    {"index": 1, "mute": False, "corked": False, "properties": {"application.process.binary": "chrome"}},
    {"index": 2, "mute": False, "corked": True, "properties": {}},                                       # pausado
    {"index": 3, "mute": True, "corked": False, "properties": {}},                                       # já mudo
    {"index": 4, "mute": False, "corked": False, "properties": {"application.process.binary": "paplay"}},  # a voz do próprio Jarvis
    {"index": 6, "mute": False, "corked": False, "properties": {"application.name": "paplay", "application.process.binary": "pacat"}},  # paplay real aparece como pacat
    {"index": 5, "mute": False, "corked": False, "properties": {"media.role": "event"}},                  # notificação
])
assert fluxos_a_silenciar(_fluxos) == [1] and fluxos_a_silenciar("lixo") == []
