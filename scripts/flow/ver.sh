#!/usr/bin/env bash
# Orquestração do flow no terminal: `watch -n2 -t -c scripts/flow/ver.sh` (ou `scripts/flow/ver.sh` uma vez).
C=~/.cache/jarvis-flow
echo "== $(date +%H:%M:%S)  RAM livre: $(awk '/MemAvailable/{printf "%d MB", $2/1024}' /proc/meminfo)"
echo "-- rodando"
for l in "$C"/rodando-*; do [ -e "$l" ] || { echo "  (nada)"; break; }
  n=$(basename "$l"); id=${n##*-}; dev=${n#rodando-}; dev=${dev%%-*}
  p=$(jq -r --arg i "$id" 'select(.id==$i)|.pedido' "$C/historico.jsonl" 2>/dev/null | head -1 | cut -c1-60)
  log=$(grep -l "$id" "${CLAUDE_JOB_DIR:-/nonexistent}"/tmp/flow-*.log 2>/dev/null | tail -1)
  fase=$([ -n "$log" ] && grep -E "^$id:|correção automática|GATE|Revisão" "$log" | tail -1 | cut -c1-70)
  printf '  %-7s %-14s %s\n' "$dev" "$id" "${fase:-iniciando}"
done
echo "-- últimas decisões"
tail -8 "$C/historico.jsonl" | jq -r '"  \(.em[11:16] // "") \(.resultado|.[0:28]) \(.id) \(.pedido|.[0:45])"' 2>/dev/null
