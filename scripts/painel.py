#!/usr/bin/env python3
"""Painel de terminal (só leitura): Flow rodando, o que falta (HANDOFF) e as sessões do Claude Code, com as que podem ser apagadas.
Uso: `watch -n10 -t -c python3 scripts/painel.py` (a aba "painel" do tmux jarvis abre isso). Versão janela: painel_gtk.py."""
import time

from painel_dados import falta, flow, sessoes

R, G, Y, D, B, X = "\033[31m", "\033[32m", "\033[33m", "\033[2m", "\033[1m", "\033[0m"
COR = {"ativa": G, "parada": Y, "apagar": R}

print(f"{B}== JARVIS · painel  {time.strftime('%H:%M:%S')}{X}\n")
print(f"{B}FLOW{X}")
print(flow())

print(f"\n{B}O QUE FALTA{X} {D}(HANDOFF.md){X}")
cab, linhas = falta()
if cab:
    print(f"  {D}{cab[:80]}{X}")
    for l in linhas:
        print("  " + l[:230])
else:
    print("  (HANDOFF.md não encontrado)")

print(f"\n{B}SESSÕES DO CLAUDE CODE{X} {D}(ativa = mexeu há < 15 min; apagar = parada há > 2 dias){X}")
lista = sessoes()
for estado, ida, mb, proj, tit, _ in lista:
    print(f"  {COR[estado]}{estado:<8}{X} {ida:>6}  {mb:5.1f} MB  {proj:<22} {tit}")
apagar = [f for e, *_, f in lista if e == "apagar"]
if apagar:
    print(f"\n  {R}{len(apagar)} podem ser apagadas{X} (nada é apagado aqui). Para apagar uma: rm '<caminho>.jsonl'")
    for f in apagar[:5]:
        print(f"  {D}{f}{X}")
