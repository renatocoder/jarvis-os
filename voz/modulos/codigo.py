"""Pedidos de programar: entrega ao Flow pelo /api/assistant. `post` é injetado pelo daemon (jarvis_voz), dono do cookie e da URL."""
import json
import uuid

from logica import PESSOAL, atalho_flow

OUTRO_PEDIDO = PESSOAL
post = None  # post(caminho, corpo, tipo) -> str


def casa(texto: str) -> bool:
    return atalho_flow(texto)


def executa(texto: str, historico: list[dict] | None = None, req_id: str | None = None) -> str | None:
    """Devolve a fala, ou None quando não é pedido ao Flow (o daemon segue para o chat)."""
    if post is None:
        return "O envio ao Flow não está disponível agora, senhor."
    corpo = json.dumps({"reqId": req_id or str(uuid.uuid4()), "pedido": texto, "messages": (historico or [])[-6:]}).encode()
    rota = json.loads(post("/api/assistant", corpo, "application/json"))
    if rota.get("rota") == "flow":
        return rota.get("msg", "Encaminhei ao Flow, senhor.")
    if rota.get("rota") == "esclarecer" and rota.get("pergunta"):
        return rota["pergunta"]
    return None
