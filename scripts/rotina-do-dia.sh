#!/usr/bin/env bash
# Gera rotina/<hoje>.md no vault com o mesmo prompt da tarefa agendada do Claude Desktop (`jarvis-rotina-do-dia`),
# mas disparada pelo systemd (jarvis-rotina.timer, Persistent=true): roda às 05:30 ou, se o PC estava desligado, assim que ligar.
# O prompt nunca sobrescreve uma nota existente, então duas execuções no mesmo dia são inofensivas.
set -euo pipefail
VAULT="${JARVIS_VAULT:-$HOME/Documentos/Obsidian Vault}"
SKILL="$HOME/.claude/scheduled-tasks/jarvis-rotina-do-dia/SKILL.md"
HOJE="$(TZ=America/Sao_Paulo date +%F)"
[ -e "$VAULT/rotina/$HOJE.md" ] && { echo "rotina de $HOJE já existe"; exit 0; }
cd "$VAULT"
PROMPT="$(awk 'BEGIN{n=0} /^---$/{n++; next} n>=2' "$SKILL")" # tira o frontmatter da skill
exec claude -p "$PROMPT" --model "${JARVIS_ROTINA_MODEL:-sonnet}" --permission-mode acceptEdits \
  --allowedTools "Read Write Edit Glob Grep" --add-dir "$VAULT"
