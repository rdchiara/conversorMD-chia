#!/usr/bin/env bash
# Compila o executável standalone (--onefile) para Linux em dist/ConversorMD.

set -euo pipefail

PROJETO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$PROJETO_DIR"

VENV_PYTHON="$PROJETO_DIR/.venv/bin/python"
VENV_PIP="$PROJETO_DIR/.venv/bin/pip"

if [ ! -x "$VENV_PYTHON" ]; then
  echo "Ambiente virtual .venv não encontrado. Criando..."
  python3 -m venv "$PROJETO_DIR/.venv"
  "$VENV_PIP" install -r "$PROJETO_DIR/requirements.txt"
fi

if ! "$VENV_PYTHON" -c "import PyInstaller" >/dev/null 2>&1; then
  echo "Instalando PyInstaller no ambiente virtual..."
  "$VENV_PIP" install pyinstaller
fi

echo "Compilando executável standalone (pode levar cerca de 1 minuto)..."
"$VENV_PYTHON" -m PyInstaller --clean --noconfirm "$PROJETO_DIR/conversor_md.spec"

chmod +x "$PROJETO_DIR/dist/ConversorMD"
echo "Concluído! Executável gerado em: $PROJETO_DIR/dist/ConversorMD"
ls -lh "$PROJETO_DIR/dist/ConversorMD"
