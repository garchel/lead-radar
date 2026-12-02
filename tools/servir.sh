#!/usr/bin/env bash
# Sobe o servidor destacado do shell que chamou.
#
# Motivo: quando o processo é iniciado preso ao terminal do agente, matá-lo no deploy
# faz o wrapper sair com 127 e gera um aviso de "processo falhou" a cada publicação.
# Destacando com nohup + disown, o wrapper termina com 0 e o servidor segue sozinho.
set -euo pipefail
cd "$(dirname "$0")/.."

LOG="${LOCALAPPDATA:-/tmp}/Temp/leadradar.log"
PID="${LOCALAPPDATA:-/tmp}/Temp/leadradar.pid"

# O Node NÃO é escolhido pelo PATH.
#
# O better-sqlite3 é um módulo nativo: só carrega no Node que o compilou. Quando o cron do
# Hermes roda este script, o PATH aponta para o Node embarcado dele (26.x) e o binário do
# banco foi compilado no 24.x — o servidor sobe e morre na primeira query, com
# ERR_DLOPEN_FAILED. Aqui a escolha é por teste: o primeiro Node que consegue abrir o banco.
NODE_BIN=""
for candidato in \
  "C:/Program Files/nodejs/node.exe" \
  "C:/Program Files (x86)/nodejs/node.exe" \
  "$(command -v node 2>/dev/null || true)"
do
  [ -n "$candidato" ] && [ -x "$candidato" ] || continue
  if "$candidato" -e "require('better-sqlite3')" >/dev/null 2>&1; then
    NODE_BIN="$candidato"
    break
  fi
done

if [ -z "$NODE_BIN" ]; then
  echo "Nenhum Node compatível com o better-sqlite3 deste projeto."
  echo "Rode: npm rebuild better-sqlite3 — ou use o Node que compilou o módulo."
  exit 1
fi

NODE_ENV=production nohup "$NODE_BIN" dist/server.cjs >>"$LOG" 2>&1 &
echo $! >"$PID"
disown || true
echo "servidor iniciado (pid $(cat "$PID"), node $("$NODE_BIN" -v)) — log: $LOG"
