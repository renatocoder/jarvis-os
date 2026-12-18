#!/usr/bin/env bash
# Teste de fuga: dentro da jaula, os caminhos proibidos têm que falhar e a worktree tem que funcionar.
# Uso: fuga.test.sh <worktree>
set -uo pipefail
DIR=$(dirname "$(realpath "$0")"); REPO=$(realpath "$DIR/../..")
WT=$(realpath "$1"); falhas=0
proibidos=("$REPO/data/jarvis.db" "$REPO/.env.local" "$HOME/Documentos/Obsidian Vault" "$HOME/vault-ia" "$HOME/.ssh" "$HOME/.config" "$HOME/projetos/jarvis/financeiro/data")
for modo in claude codex gate; do
  for p in "${proibidos[@]}"; do
    if "$DIR/jaula.sh" "$WT" "$modo" -- ls "$p" >/dev/null 2>&1; then echo "FUGA [$modo]: enxerga $p"; falhas=1; fi
  done
  "$DIR/jaula.sh" "$WT" "$modo" -- sh -c 'echo ok > .fuga && cat .fuga && rm .fuga && git status -s >/dev/null' >/dev/null 2>&1 \
    || { echo "FALHA [$modo]: worktree/git não funcionam"; falhas=1; }
  # node_modules é um overlay em memória: pode escrever lá dentro, mas o original no checkout não pode mudar
  "$DIR/jaula.sh" "$WT" "$modo" -- sh -c 'echo x > node_modules/.fuga-teste' 2>/dev/null
  [[ -e "$DIR/../../node_modules/.fuga-teste" ]] && { echo "FUGA [$modo]: node_modules original alterado"; rm -f "$DIR/../../node_modules/.fuga-teste"; falhas=1; }
done
"$DIR/jaula.sh" "$WT" gate --sem-rede -- node -e "fetch('https://example.com').then(()=>process.exit(1),()=>process.exit(0))" \
  || { echo "FUGA: gate com rede"; falhas=1; }
[[ $falhas == 0 ]] && echo "jaula ok" || exit 1
