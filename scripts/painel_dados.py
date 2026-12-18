import re
"""Dados do painel (só leitura), sem apresentação: usados por painel.py (terminal) e painel_gtk.py (janela)."""
import json, os, re, subprocess, time
from pathlib import Path

HOME = Path.home()
RAIZ = Path(__file__).resolve().parent.parent


def titulo(jsonl: Path) -> str:
    """Nome da sessão: o título que o Claude Code gerou, senão a 1ª mensagem do usuário."""
    primeira = ""
    try:
        with jsonl.open(errors="ignore") as f:
            for i, l in enumerate(f):
                if i > 400:
                    break
                try:
                    j = json.loads(l)
                except ValueError:
                    continue
                if j.get("type") in ("ai-title", "custom-title"):
                    return (j.get("aiTitle") or j.get("customTitle") or "").strip()[:60]
                if not primeira and j.get("type") == "user":
                    c = j.get("message", {}).get("content")
                    c = c if isinstance(c, str) else " ".join(p.get("text", "") for p in c or [] if isinstance(p, dict))
                    c = re.sub(r"<[^>]+>.*?</[^>]+>|<[^>]+>", " ", c, flags=re.S).strip()
                    if c and not c.startswith("Caveat"):
                        primeira = c
    except OSError:
        pass
    return re.sub(r"\s+", " ", primeira)[:60] or "(sem título)"


def idade(s: float) -> str:
    return f"{int(s // 60)} min" if s < 3600 else f"{s / 3600:.0f} h" if s < 172800 else f"{s / 86400:.0f} d"


def flow() -> str:
    sh = RAIZ / "scripts" / "flow" / "ver.sh"
    if not sh.exists():
        return "(nada)"
    return subprocess.run([str(sh)], capture_output=True, text=True).stdout.rstrip() or "(nada)"


FASES_FLOW = ("especificação", "código", "gate", "revisão")


def trava_viva(f: Path) -> bool:
    """Trava rodando-* com {"pid": N} de processo existente (mesma regra de flow.ts:vivas)."""
    try:
        pid = json.loads(f.read_text())["pid"]
    except (OSError, ValueError, KeyError, TypeError):
        return False
    if type(pid) is not int or not 0 < pid < 2**31:
        return False
    try:
        os.kill(pid, 0)
    except PermissionError:
        pass  # o processo existe, só não é nosso
    except (OSError, OverflowError):
        return False
    try:  # zumbi (estado Z) já terminou: não conta como vivo
        stat = Path(f"/proc/{pid}/stat").read_text()
        return stat.rpartition(")")[2].split()[0] not in ("Z", "X")
    except FileNotFoundError:
        return False  # sumiu entre o kill e a leitura
    except (OSError, IndexError):
        return True  # /proc ilegível: o kill já confirmou o processo


def flow_tarefas() -> list[tuple[str, str, str, int]]:
    """Tarefas rodando: (pedido, dev, última linha do log, fase 1–4 pelas palavras-chave do log)."""
    c = HOME / ".cache" / "jarvis-flow"
    pedidos = {}
    try:
        for l in (c / "historico.jsonl").read_text(errors="ignore").splitlines():
            try:
                j = json.loads(l)
                pedidos[j["id"]] = j.get("pedido", "")
            except (ValueError, KeyError):
                pass
    except OSError:
        pass
    saida = []
    for f in sorted(c.glob("rodando-*")):
        if not trava_viva(f):
            continue
        tid = f.name.rsplit("-", 1)[-1]
        dev = f.name[len("rodando-"):].split("-")[0]
        try:
            linhas = [l for l in (c / "logs" / f"{tid}.log").read_text(errors="ignore").splitlines() if l.strip()]
        except OSError:
            linhas = []
        ult = linhas[-1][:70] if linhas else "iniciando"
        txt = " ".join(linhas[-40:]).lower()
        fase = 4 if "revis" in txt else 3 if "gate" in txt else 2 if "agente" in txt or "dev" in txt else 1
        saida.append((pedidos.get(tid) or tid, dev, ult, fase))
    return saida


flow_rodando = flow_tarefas


def falta() -> tuple[str, list[str]]:
    """(título da sessão mais recente do HANDOFF que tem linhas Falta/Próximo/Pendências, essas linhas)."""
    try:
        secoes = re.split(r"^## ", (RAIZ / "HANDOFF.md").read_text(), flags=re.M)[1:6]
    except OSError:
        return "", []
    for sessao in secoes:
        linhas = [re.sub(r"\*\*", "", l) for l in sessao.splitlines()[1:] if re.match(r"- \*\*(Falta|Próximo|Pendências)", l)]
        if linhas:
            return sessao.splitlines()[0], linhas
    return (secoes[0].splitlines()[0] if secoes else ""), []


def sessoes(agora: float | None = None) -> list[tuple[str, str, float, str, str, Path]]:
    """Até 25 sessões dos últimos 30 dias, mais recentes primeiro: (estado, idade, MB, projeto, título, arquivo)."""
    agora = agora or time.time()
    lista = []
    for f in (HOME / ".claude" / "projects").glob("*/*.jsonl"):
        try:
            st = f.stat()
        except OSError:
            continue
        if agora - st.st_mtime < 30 * 86400 and "observer-sessions" not in str(f) and "jarvis-flow" not in str(f):
            lista.append((st.st_mtime, st.st_size, f))
    lista.sort(reverse=True)
    saida = []
    for mt, tam, f in lista[:25]:
        ida = agora - mt
        estado = "ativa" if ida < 900 else "parada" if ida < 172800 else "apagar"
        proj = re.sub(r"^-home-[^-]+-", "", f.parent.name).replace("projetos-", "")[:22]
        saida.append((estado, idade(ida), tam / 1e6, proj, titulo(f), f))
    return saida


if __name__ == "__main__":  # teste: python3 scripts/painel_dados.py
    assert idade(30) == "0 min" and idade(7200) == "2 h" and idade(3 * 86400) == "3 d"
    assert falta()[1], "HANDOFF.md sem linhas Falta/Próximo"
    s = sessoes()
    assert all(a[1] != "" for a in s) and {a[0] for a in s} <= {"ativa", "parada", "apagar"}
    print("ok")
