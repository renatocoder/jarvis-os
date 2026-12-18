#!/bin/sh
# Instalação: ln -sf ../../scripts/flow/pre-commit.sh .git/hooks/pre-commit
# Pular em emergência: git commit --no-verify (e anotar o motivo em LICOES.md)
cd "$(git rev-parse --show-toplevel)" && exec npm run gate --silent
