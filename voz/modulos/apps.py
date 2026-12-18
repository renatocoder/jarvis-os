"""Abre e fecha apps conhecidos do PC. Só nomes da tabela: nunca texto falado vira comando."""
import re
import subprocess

from comandos import APPS as NOMES, norma

# chave de APPS em lib/acoes.ts -> (como abrir, padrão de `pkill -f` para fechar; None = não fecha, é só uma página web)
COMANDOS = {
    "spotify": (["flatpak", "run", "com.spotify.Client"], "com.spotify.Client"),
    "navegador": (["flatpak", "run", "app.zen_browser.zen"], "app.zen_browser.zen"),
    "chrome": (["flatpak", "run", "com.google.Chrome"], "com.google.Chrome"),
    "codigo": (["code"], "/code "),
    "obsidian": (["flatpak", "run", "md.obsidian.Obsidian"], "md.obsidian.Obsidian"),
    "terminal": (["cosmic-term"], "cosmic-term"),
    "arquivos": (["cosmic-files"], "cosmic-files"),
    "configuracoes": (["cosmic-settings"], "cosmic-settings"),
    "discord": (["discord"], "discord"),
    "teams": (["flatpak", "run", "com.github.IsmaelMartinez.teams_for_linux"], "teams_for_linux"),
    "dbeaver": (["flatpak", "run", "io.dbeaver.DBeaverCommunity"], "io.dbeaver.DBeaverCommunity"),
    "monitor": (["flatpak", "run", "io.missioncenter.MissionCenter"], "io.missioncenter.MissionCenter"),
    "gmail": (["xdg-open", "https://mail.google.com"], None),
    "whatsapp": (["xdg-open", "https://web.whatsapp.com"], None),
    "jarvis": (["xdg-open", "http://127.0.0.1:3000/"], None),
}
PEDIDO = re.compile(r"(abre|abrir|abra|inicia|iniciar|fecha|fechar|feche|encerra|encerrar) (?:o |a |os |as )?(.{2,40})")


def _pedido(texto: str) -> tuple[str, str] | None:
    m = PEDIDO.fullmatch(norma(texto))
    if not m or m[2] not in NOMES:
        return None
    return ("abrir" if m[1].startswith(("abr", "inici")) else "fechar"), NOMES[m[2]]


def casa(texto: str) -> bool:
    return _pedido(texto) is not None


def executa(texto: str) -> str:
    pedido = _pedido(texto)
    if not pedido:
        return "Não reconheci um app conhecido."
    acao, app = pedido
    abrir, padrao = COMANDOS[app]
    try:
        if acao == "abrir":
            subprocess.Popen(abrir, shell=False, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
            return "Abrindo."
        if padrao is None:
            return "Isso é uma página web; feche pela aba do navegador, senhor."
        achou = subprocess.run(["pkill", "-f", padrao], shell=False, check=False, timeout=3).returncode == 0
        return "Fechando." if achou else "Esse app não está aberto, senhor."
    except (OSError, subprocess.SubprocessError):
        return "Não consegui executar isso agora."
