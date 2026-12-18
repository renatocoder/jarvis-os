#!/usr/bin/env python3
"""Orquestração do flow no terminal, com cores. Ao vivo: watch -n2 -t -c scripts/flow/ver.py"""
import glob, json, os, re, time
C = os.path.expanduser("~/.cache/jarvis-flow")
LOGS = glob.glob(os.path.join(os.environ.get("CLAUDE_JOB_DIR", os.path.expanduser("~/.claude/jobs/65b89aef")), "tmp", "flow-*.log"))
R, B, D = "\033[0m", "\033[1m", "\033[2m"
col = lambda n: f"\033[38;5;{n}m"
ETAPAS = [("spec", r"especificação"), ("gemini", r"brief do Gemini"), ("dev", r"nível \w, dev"), ("correção", r"correção automática"),
          ("gate", r"^GATE"), ("revisão", r"^Revisão"), ("aprovar", r"^Aprovar:")]
DEV = {"claude": col(173), "codex": col(75)}

def log_de(tid):
    achados = [l for l in LOGS if tid in open(l, errors="ignore").read()]
    return max(achados, key=os.path.getmtime) if achados else None

def etapa(tid):
    l = log_de(tid)
    if not l: return 0, "", None
    txt = open(l, errors="ignore").read()
    atual = max((i for i, (_, rx) in enumerate(ETAPAS) if re.search(rx, txt, re.M)), default=0)
    rev = re.search(r"^Revisão \((\w+)\): (OK|PROBLEMAS)", txt, re.M)
    return atual, rev.group(2) if rev else "", rev.group(1) if rev else None

SPIN = '⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏'
FLUXO = ['─▶', '═▶', '━▶', '═▶']

def pipeline(i, ok, f=0):
    """Nós em caixa ligados por setas (estilo n8n): 3 linhas por tarefa."""
    top, mid, bot = [], [], []
    for k, (nome, _) in enumerate(ETAPAS):
        feito, atual = k < i, k == i
        cor = col(71) if feito else (col(167) if atual and ok == "PROBLEMAS" else col(220)) if atual else D
        if atual and k == len(ETAPAS) - 1: cor = col(71)
        mark = "●" if feito else (SPIN[f % len(SPIN)] if atual and k < len(ETAPAS) - 1 else "◉") if atual else "○"
        w = 10
        top.append(f"{cor}╭{'─' * w}╮{R}"); bot.append(f"{cor}╰{'─' * w}╯{R}")
        mid.append(f"{cor}│{(mark + ' ' + nome).center(w)}│{R}")
        if k < len(ETAPAS) - 1:
            lig = (col(71) if feito else D)
            top.append("   "); bot.append("   "); seta = FLUXO[f % len(FLUXO)] if k == i - 1 else "─▶"
            mid.append(f"{col(220) if k == i - 1 else lig}{seta}{R} ")
    return "\n".join("    " + "".join(x) for x in (top, mid, bot))


def barra(pct, w=14):
    n = round(w * pct / 100)
    cor = col(71) if pct < 60 else col(220) if pct < 85 else col(167)
    return f"{cor}{'█' * n}{R}{D}{'░' * (w - n)}{R} {cor}{pct:>3.0f}%{R}"

def quando(ts):
    d = ts - time.time()
    return f"{int(d // 3600)}h{int(d % 3600 // 60):02d}" if d < 86400 else time.strftime("%d/%m %H:%M", time.localtime(ts))

def usos():
    """Cota de cada LLM: Claude e Gemini pelos caches do flow, Codex pelo último rate_limits da sessão."""
    out = []
    try:
        r = json.load(open(os.path.join(C, "claude-limites.json")))["rate_limits"]
        out.append(("Claude", [("5h", r["five_hour"]["used_percentage"], r["five_hour"]["resets_at"]), ("7d", r["seven_day"]["used_percentage"], r["seven_day"]["resets_at"])]))
    except Exception: out.append(("Claude", []))
    try:
        f = max(glob.glob(os.path.expanduser("~/.codex/sessions/*/*/*/*.jsonl")), key=os.path.getmtime)
        m = re.findall(r'"primary":\{"used_percent":([\d.]+),"window_minutes":\d+,"resets_at":(\d+)\},"secondary":\{"used_percent":([\d.]+),"window_minutes":\d+,"resets_at":(\d+)', open(f, errors="ignore").read())[-1]
        out.append(("Codex", [("5h", float(m[0]), int(m[1])), ("7d", float(m[2]), int(m[3]))]))
    except Exception: out.append(("Codex", []))
    try:
        g = json.load(open(os.path.join(C, "gemini-limites.json")))["grupos"]
        out.append(("Gemini", [(x["nome"][:6], 100 - x["restantePct"], x["renovaEm"] / 1000) for x in g]))
    except Exception: out.append(("Gemini", []))
    return out

def _quadro(f):
    global hist
    hist = {}
    for l in open(os.path.join(C, "historico.jsonl")):
        try: j = json.loads(l); hist.setdefault(j["id"], j)
        except Exception: pass
    mem = next(int(l.split()[1]) // 1024 for l in open("/proc/meminfo") if l.startswith("MemAvailable"))
    cm = col(71) if mem >= 3000 else col(167)
    print(f"\n {B}JARVIS · fábrica de agentes{R}   {D}{time.strftime('%H:%M:%S')}{R}   RAM livre {cm}{'█' * min(mem // 500, 16)}{R}{D}{'░' * (16 - min(mem // 500, 16))}{R} {cm}{mem} MB{R}\n")
    rod = sorted(glob.glob(os.path.join(C, "rodando-*")))
    if not rod: print(f"  {D}nenhuma tarefa rodando{R}\n")
    for p in rod:
        dev, tid = os.path.basename(p)[8:].split("-", 1)
        pedido = (hist.get(tid, {}).get("pedido") or next((re.sub(r"\s+", " ", open(l, errors="ignore").read().split("flow.ts", 1)[-1])[:60] for l in [log_de(tid)] if l), ""))[:58]
        i, ok, _ = etapa(tid)
        idade = int((time.time() - os.path.getmtime(p)) // 60)
        print(f"  {B}{DEV.get(dev, '')}{dev:<6}{R} {B}{tid}{R}  {D}{idade} min{R}  {pedido}")
        print(pipeline(i, ok, f))
        if i >= 5 and ok: print(f"    {'revisão ' + (col(71) + 'LIMPA' if ok == 'OK' else col(167) + 'COM PROBLEMAS')}{R}")
        print()
    print(f" {B}Uso das LLMs{R}")
    for nome, janelas in usos():
        cn = {"Claude": col(173), "Codex": col(75), "Gemini": col(141)}[nome]
        if not janelas: print(f"  {cn}{B}{nome:<7}{R} {D}sem leitura{R}"); continue
        print(f"  {cn}{B}{nome:<7}{R} " + "   ".join(f"{D}{j}{R} {barra(u)} {D}↻ {quando(t)}{R}" for j, u, t in janelas))
    print()
    print(f" {B}Voz{R}  {D}(jarvis-voz){R}")
    try:
        import subprocess
        fala = subprocess.run(["journalctl", "--user", "-u", "jarvis-voz", "-n", "60", "--no-pager", "-o", "cat"], capture_output=True, text=True, timeout=3).stdout
        linhas = [l for l in fala.splitlines() if re.search(r"gatilho|ouvi:|resposta:|erro:", l)][-6:]
    except Exception: linhas = []
    if not linhas: print(f"  {D}sem falas ainda{R}")
    for l in linhas:
        m = re.match(r"(\d\d:\d\d):\d\d (gatilho|ouvi:|resposta:|erro:)\s*(.*)", l)
        if m: print(f"  {D}{m[1]}{R} {col({'gatilho': 220, 'ouvi:': 75, 'resposta:': 71, 'erro:': 167}[m[2]])}{m[2].rstrip(':'):<9}{R} {m[3][:90]}")
    print()
    print(f" {B}Histórico{R}")
    for l in list(open(os.path.join(C, "historico.jsonl")))[-8:]:
        try: j = json.loads(l)
        except Exception: continue
        r = j["resultado"]
        cor = col(71) if r.startswith("aprovada") else col(167) if r.startswith(("recusada", "não rodou")) else col(250)
        print(f"  {D}{j.get('em', '')[11:16]}{R} {cor}{r[:26]:<26}{R} {j['id']:<12} {D}{(j.get('pedido') or '')[:40]}{R}")
    print()


def quadro(f):
    import io, contextlib
    buf = io.StringIO()
    with contextlib.redirect_stdout(buf):
        _quadro(f)
    return buf.getvalue()

if __name__ == "__main__":
    import sys
    if not sys.stdout.isatty() or "--uma-vez" in sys.argv:
        print(quadro(0), end=""); sys.exit()
    f = 0
    sys.stdout.write("\033[?25l\033[2J")  # esconde o cursor, limpa a tela
    try:
        while True:
            tela = quadro(f)
            sys.stdout.write("\033[H" + tela.replace("\n", "\033[K\n") + "\033[J")
            sys.stdout.flush(); f += 1; time.sleep(0.12)
    except KeyboardInterrupt:
        pass
    finally:
        sys.stdout.write("\033[?25h\n")
