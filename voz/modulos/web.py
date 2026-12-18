"""Pesquisa sem histórico; o daemon injeta o POST autenticado e o retorno por voz."""
import json
import re
import threading
import unicodedata
import uuid

from logica import PESSOAL, atalho_flow, limpa_fala, tira_resultado

post = None  # post(caminho, corpo, tipo) -> str
retorno = None  # retorno(texto): fala e avisa
FALHA = "Perdão, senhor, não consegui concluir a pesquisa."


def inicia(alvo):
    threading.Thread(target=alvo, daemon=True).start()


def _bloqueado(p: str) -> bool:
    if atalho_flow(p) or PESSOAL.search(p):
        return True
    partes = re.split(r"[,;]|\s+e\s+|\s+tambem\s+", p)
    pessoal = any(
        re.search(r"^\s*(?:lig\w*|deslig\w*|acend\w*|apag\w*|cri\w*|marqu\w*|registr\w*|consult\w*|me lembr\w*)\b.*\b(lampada|luz|tomada|tarefa|habito|consulta|evento|lembrete|mercado)\b", parte)
        and not re.search(r"\b(botao|pagina|codigo|projeto|componente|endpoint)\b", parte)
        for parte in partes
    )
    if pessoal or re.search(r"\b(lampada|luz|tomada)\b.*\b(esta|ligada|desligada)\b", p):
        return True
    if re.search(r"\b(tarefas?|lembretes?|meu|minha|meus|minhas|vault|extrato|summaryforai|contextforai)\b|\b(tenho|gastei|recebi|paguei|devo)\b|\b(dados|gastos|agenda|rotina|saldo)\b.*\bdo usuario\b", p):
        return True
    return False


def casa(texto: str) -> bool:
    # A voz reconhece mais temas que ehPesquisa em lib/roteador.ts, mantendo as guardas pessoais e técnicas.
    p = re.sub(r"[\u0300-\u036f]", "", unicodedata.normalize("NFD", texto)).lower()
    if _bloqueado(p):
        return False
    return bool(re.search(
        r"\b(pesquis\w*|procur\w* na (internet|web)|busca\w*)\b|\bquem (e|foi|ganhou|inventou|descobriu)\b|\bo que (e|sao|foi|significa)\b|\bquando (foi|nasceu|morreu)\b|\bonde fica\b|\bqual (e|foi) a capital\b|\bquantos?\b.*\b(tem|existem|mede)\b"
        r"|\b(clima|tempo (?:hoje|amanha|agora|em|no|na|para)|previsao|temperatura|chov\w*|chuva)\b"
        r"|\b(cotacao|dolar|euro|bitcoin|preco d[oa])\b"
        r"|\b(placar|resultado do jogo|jogo d[oa]|quem ganhou)\b"
        r"|\b(noticias?|quanto custa|quanto (?:esta|ta|vale) o|que horas abre|abre que horas|horario de funcionamento)\b", p))


def pergunta(texto: str) -> bool:
    p = re.sub(r"[\u0300-\u036f]", "", unicodedata.normalize("NFD", texto)).lower().strip()
    if _bloqueado(p) or re.search(r"\b(agenda|rotina|aula|prova|faculdade|moodle|trabalho|estagio|email|e-mail|gmail|treino|peso|habito|diario|lista de mercado|musica|spotify|saldo|fatura|cartao|gasto|compromisso|evento|voce|jarvis)\b", p):
        return False
    return p.endswith("?") or bool(re.match(r"(?:qual|quais|quem|quanto|quanta|quantos|quando|onde|como|por que|porque|o que|que)\b", p))


def executa(texto: str) -> str:
    if post is None:
        return "A pesquisa não está disponível agora, senhor."
    corpo = json.dumps({"reqId": str(uuid.uuid4()), "messages": [{"role": "user", "content": texto}], "rapido": True, "voz": True}).encode()

    def pesquisa():
        try:
            # Um único POST por id: a reserva e o TTL pertencem ao servidor.
            resumo = tira_resultado(post("/api/chat", corpo, "application/json"))
            fala = limpa_fala(resumo).lower()
            if not fala or "não compreendi" in fala:
                resumo = FALHA
        except Exception:
            resumo = FALHA
        if retorno is not None:
            retorno(resumo)

    inicia(pesquisa)
    return "Certo, vou pesquisar e te retorno."
