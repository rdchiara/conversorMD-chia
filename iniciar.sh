#!/usr/bin/env bash
# Script de inicialização do aplicativo Conversor de Documentos -> Markdown.
# Se o servidor local já estiver rodando, apenas abre uma nova janela no navegador.

set -euo pipefail

PROJETO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PYTHON_BIN="$PROJETO_DIR/.venv/bin/python"
PORTA="${CONVERSOR_MD_PORT:-8765}"
if ! [[ "$PORTA" =~ ^[0-9]{1,5}$ ]] || [ "$PORTA" -lt 1 ] || [ "$PORTA" -gt 65535 ]; then
  echo "Porta inválida: $PORTA" >&2
  exit 1
fi
URL="http://127.0.0.1:${PORTA}"
LOG_DIR="$PROJETO_DIR/data"
LOG_ARQUIVO="$LOG_DIR/app.log"

mkdir -p "$LOG_DIR"

servidor_ativo() {
  "$PYTHON_BIN" - "${URL}/api/saude" <<'PYEOF' >/dev/null 2>&1
import sys, urllib.request
urllib.request.urlopen(sys.argv[1], timeout=1)
PYEOF
}

abrir_navegador_nova_janela() {
  local padrao=""
  if command -v xdg-settings >/dev/null 2>&1; then
    padrao="$(xdg-settings get default-web-browser 2>/dev/null | tr '[:upper:]' '[:lower:]' || true)"
  fi

  local navegador=""
  case "$padrao" in
    *firefox*) navegador="firefox" ;;
    *chrome*)  navegador="google-chrome" ;;
    *chromium*) navegador="chromium" ;;
    *brave*)   navegador="brave-browser" ;;
    *edge*)    navegador="microsoft-edge" ;;
  esac

  # Tenta abrir uma janela nova no navegador padrão ou em navegadores conhecidos
  for cmd in "$navegador" firefox google-chrome chromium chromium-browser brave-browser microsoft-edge; do
    if [ -n "$cmd" ] && command -v "$cmd" >/dev/null 2>&1; then
      nohup "$cmd" --new-window "$URL" >/dev/null 2>&1 &
      return 0
    fi
  done

  # Fallback genérico
  if command -v xdg-open >/dev/null 2>&1; then
    nohup xdg-open "$URL" >/dev/null 2>&1 &
  fi
}

# Se o servidor já está ativo, só abre uma nova janela no navegador
if servidor_ativo; then
  abrir_navegador_nova_janela
  exit 0
fi

# Inicia o servidor FastAPI totalmente desacoplado do launcher/terminal
cd "$PROJETO_DIR"
if command -v setsid >/dev/null 2>&1; then
  CONVERSOR_MD_PORT="$PORTA" setsid -f "$PYTHON_BIN" "$PROJETO_DIR/app.py" </dev/null >>"$LOG_ARQUIVO" 2>&1
else
  CONVERSOR_MD_PORT="$PORTA" nohup "$PYTHON_BIN" "$PROJETO_DIR/app.py" </dev/null >>"$LOG_ARQUIVO" 2>&1 &
fi

# Aguarda o servidor ficar pronto (até 15 segundos)
for _ in $(seq 1 50); do
  if servidor_ativo; then
    abrir_navegador_nova_janela
    exit 0
  fi
  sleep 0.3
done

# Aviso caso não tenha conseguido iniciar
if command -v notify-send >/dev/null 2>&1; then
  notify-send "Conversor para Markdown" "Não foi possível iniciar o aplicativo. Verifique $LOG_ARQUIVO"
fi
exit 1
