#!/usr/bin/env bash
# Instala o atalho (.desktop) na Área de Trabalho e no Menu de Aplicativos do Linux.

set -euo pipefail

PROJETO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
DESKTOP_DIR="$(xdg-user-dir DESKTOP 2>/dev/null || echo "$HOME/Desktop")"
APPS_DIR="$HOME/.local/share/applications"

mkdir -p "$DESKTOP_DIR" "$APPS_DIR"
chmod +x "$PROJETO_DIR/iniciar.sh"

CONTEUDO_DESKTOP="[Desktop Entry]
Version=1.0
Type=Application
Name=Conversor para MD
Comment=Arraste PDF, DOCX, XLSX, PPTX e outros documentos para converter em Markdown (.md)
Exec=${PROJETO_DIR}/iniciar.sh
Icon=${PROJETO_DIR}/assets/icon.svg
Path=${PROJETO_DIR}
Terminal=false
Categories=Office;Utility;
StartupNotify=true
"

ATALHO_DESKTOP="${DESKTOP_DIR}/ConversorPDF-MD.desktop"
ATALHO_MENU="${APPS_DIR}/conversor-pdf-md.desktop"

printf '%s' "$CONTEUDO_DESKTOP" > "$ATALHO_DESKTOP"
printf '%s' "$CONTEUDO_DESKTOP" > "$ATALHO_MENU"

chmod +x "$ATALHO_DESKTOP" "$ATALHO_MENU"

# Marca o atalho como confiável em ambientes que usam gio (Cinnamon/GNOME)
if command -v gio >/dev/null 2>&1; then
  gio set "$ATALHO_DESKTOP" metadata::trusted true 2>/dev/null || true
fi

echo "Atalho criado em: $ATALHO_DESKTOP"
echo "Atalho criado no menu em: $ATALHO_MENU"
