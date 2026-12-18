"""Registro explícito dos módulos locais; a primeira regra que casar atende o pedido."""
from typing import Protocol

from . import apps, codigo, pc, web


class Modulo(Protocol):
    def casa(self, texto: str) -> bool: ...
    def executa(self, texto: str) -> str: ...


MODULOS: tuple[Modulo, ...] = (pc, apps, codigo, web)


def encontra(texto: str) -> Modulo | None:
    return next((modulo for modulo in MODULOS if modulo.casa(texto)), None)
