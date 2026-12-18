#!/usr/bin/env bash
# Jaula bubblewrap dos agentes: enxerga só a worktree, o .git, o login da própria IA e as ferramentas.
# Invisíveis: data/ (extrato), .env.local, vault, ~/vault-ia, ~/.ssh.
# Uso: jaula.sh <worktree> <claude|codex|gate|baseline> [--sem-rede] -- <comando...>
set -euo pipefail
WT=$(realpath "$1"); MODO=$2; shift 2
FLOWDIR=$(realpath "$(dirname "$0")")
REPO=$(realpath "${JAULA_REPO:-$FLOWDIR/../..}") # JAULA_REPO: outro projeto que o flow cuida
REDE=()
[[ ${1:-} == --sem-rede ]] && { REDE=(--unshare-net); shift; }
[[ ${1:-} == -- ]] && shift
[[ -d $WT ]] || { echo "worktree não existe: $WT" >&2; exit 2; }
[[ $WT == "$REPO" ]] && { echo "recuso rodar no checkout principal" >&2; exit 2; }

NODE_DIR=$(dirname "$(dirname "$(command -v node)")")
ARGS=(
  --unshare-pid --unshare-ipc --die-with-parent --new-session "${REDE[@]}"
  --ro-bind /usr /usr --symlink usr/bin /bin --symlink usr/lib /lib --symlink usr/lib64 /lib64 --symlink usr/sbin /sbin
  --ro-bind /etc/ssl /etc/ssl --ro-bind /etc/resolv.conf /etc/resolv.conf --ro-bind /etc/hosts /etc/hosts
  --ro-bind /etc/passwd /etc/passwd --ro-bind /etc/nsswitch.conf /etc/nsswitch.conf --ro-bind /etc/ca-certificates /etc/ca-certificates
  --proc /proc --dev /dev --tmpfs /tmp --tmpfs "$HOME"
  --ro-bind "$NODE_DIR" "$NODE_DIR"
  --bind "$WT" "$WT"
  --bind "$REPO/.git" "$REPO/.git"
  --overlay-src "$REPO/node_modules" --tmp-overlay "$WT/node_modules" # gravável só na memória; o original não muda
  --setenv HOME "$HOME" --setenv PATH "$NODE_DIR/bin:/usr/local/bin:/usr/bin:/bin"
  --chdir "$WT"
)
case $MODO in
  claude) ARGS+=(--bind "$HOME/.claude" "$HOME/.claude" --ro-bind "$HOME/.local/share/claude" "$HOME/.local/share/claude" --ro-bind "$HOME/.local/bin" "$HOME/.local/bin"
                 --setenv PATH "$HOME/.local/bin:$NODE_DIR/bin:/usr/bin:/bin" --ro-bind "$FLOWDIR/skills" "$FLOWDIR/skills") ;; # skills: biblioteca de métodos, só leitura
  codex)  ARGS+=(--bind "$HOME/.codex" "$HOME/.codex" --ro-bind "$FLOWDIR/skills" "$FLOWDIR/skills"
                 --setenv PATH "$HOME/.codex/packages/app-server-daemon/current/bin:$NODE_DIR/bin:/usr/local/bin:/usr/bin:/bin") ;; # o codex mora no pacote do app (o do npm sumiu em 27/10)
  gate)   ARGS+=(--ro-bind "$FLOWDIR" "$FLOWDIR") ;; # o gate.ts mora no Jarvis, vale para qualquer projeto
  baseline) ARGS+=(--ro-bind "$REPO/scripts" "$REPO/scripts" --ro-bind "$REPO/lib" "$REPO/lib") ;; # script e importações confiáveis, nunca os da worktree
  *) echo "modo inválido: $MODO" >&2; exit 2 ;;
esac
exec bwrap "${ARGS[@]}" "$@"
