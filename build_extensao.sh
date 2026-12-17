#!/usr/bin/env bash
# Empacota a extensão Manifest V3 em dist/conversor-md-extensao.zip
# pronto para envio à Chrome Web Store, Edge Add-ons e Firefox Add-ons.

set -euo pipefail

PROJETO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
EXT_DIR="$PROJETO_DIR/extension"
OUT_DIR="$PROJETO_DIR/dist"
ZIP_DEST="$OUT_DIR/conversor-md-extensao.zip"

mkdir -p "$OUT_DIR"
rm -f "$ZIP_DEST"

"$PROJETO_DIR/.venv/bin/python" -c "
import zipfile
from pathlib import Path

ext_dir = Path('${EXT_DIR}')
zip_dest = Path('${ZIP_DEST}')
with zipfile.ZipFile(zip_dest, 'w', zipfile.ZIP_DEFLATED) as zf:
    for arq in sorted(ext_dir.rglob('*')):
        if arq.is_file() and not arq.name.startswith('.'):
            zf.write(arq, arcname=arq.relative_to(ext_dir))
print('Pacote gerado:', zip_dest)
"

ls -lh "$ZIP_DEST"
