#!/usr/bin/env bash
# Empacota a extensão Manifest V3 em dois arquivos prontos para publicação:
# - dist/conversor-md-chrome-edge.zip (Chrome Web Store e Edge Add-ons com Side Panel fixo)
# - dist/conversor-md-firefox.zip     (Firefox Add-ons / AMO com Sidebar fixa + gecko)
# Também mantém dist/conversor-md-extensao.zip como cópia do pacote Chrome/Edge.

set -euo pipefail

PROJETO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
EXT_DIR="$PROJETO_DIR/extension"
OUT_DIR="$PROJETO_DIR/dist"

mkdir -p "$OUT_DIR"

"$PROJETO_DIR/.venv/bin/python" - "$EXT_DIR" "$OUT_DIR" <<'PYEOF'
import copy
import json
import sys
import zipfile
from pathlib import Path

ext_dir = Path(sys.argv[1])
out_dir = Path(sys.argv[2])

# Manifesto base para Chrome/Edge (Side Panel + Service Worker)
manifest_chrome = json.loads((ext_dir / "manifest.json").read_text(encoding="utf-8"))

# Adaptação oficial para Firefox Add-ons (abre a Sidebar fixa ao clicar no ícone)
manifest_firefox = copy.deepcopy(manifest_chrome)
manifest_firefox.pop("side_panel", None)
manifest_firefox["permissions"] = [p for p in manifest_firefox.get("permissions", []) if p != "sidePanel"]
manifest_firefox["background"] = {"scripts": ["background_firefox.js"]}
manifest_firefox["sidebar_action"] = {
    "default_title": "Conversor para Markdown",
    "default_panel": "popup.html",
    "default_icon": {
        "32": "icons/icon32.png"
    }
}
manifest_firefox["browser_specific_settings"] = {
    "gecko": {
        "id": "conversor-md@rdchiara.github.io",
        "strict_min_version": "113.0",
        "data_collection_permissions": {
            "required": ["none"]
        }
    }
}

def gerar_zip(destino: Path, manifest_dict: dict, excluir_arquivos: set[str]) -> None:
    if destino.exists():
        destino.unlink()
    with zipfile.ZipFile(destino, "w", zipfile.ZIP_DEFLATED) as zf:
        for arq in sorted(ext_dir.rglob("*")):
            if not arq.is_file() or arq.is_symlink() or arq.name.startswith("."):
                continue
            rel = str(arq.relative_to(ext_dir))
            if rel in excluir_arquivos:
                continue
            if rel == "manifest.json":
                zf.writestr("manifest.json", json.dumps(manifest_dict, ensure_ascii=False, indent=2) + "\n")
            else:
                zf.write(arq, arcname=rel)
    print("Pacote gerado:", destino)

gerar_zip(out_dir / "conversor-md-chrome-edge.zip", manifest_chrome, {"background_firefox.js"})
gerar_zip(out_dir / "conversor-md-extensao.zip", manifest_chrome, {"background_firefox.js"})
gerar_zip(out_dir / "conversor-md-firefox.zip", manifest_firefox, {"background.js"})
PYEOF

ls -lh "$OUT_DIR"/conversor-md-*.zip
