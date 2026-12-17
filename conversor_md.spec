# -*- mode: python ; coding: utf-8 -*-
"""
Receita PyInstaller (--onefile) para gerar o executável standalone do
Conversor de Documentos -> Markdown no Linux, Windows e macOS.
"""

from PyInstaller.utils.hooks import collect_all, collect_submodules

datas = [
    ("static", "static"),
]
binaries = []
hiddenimports = [
    "uvicorn.logging",
    "uvicorn.loops",
    "uvicorn.loops.auto",
    "uvicorn.protocols",
    "uvicorn.protocols.http",
    "uvicorn.protocols.http.auto",
    "uvicorn.protocols.websockets",
    "uvicorn.protocols.websockets.auto",
    "uvicorn.lifespan",
    "uvicorn.lifespan.on",
    "multipart",
    "python_multipart",
    "charset_normalizer",
    "tabulate",
    "olefile",
    "xlrd",
]

# Coleta pacotes com dados internos, modelos ONNX ou bibliotecas nativas
for pacote in [
    "pymupdf",
    "pymupdf4llm",
    "pymupdf_layout",
    "markitdown",
    "magika",
    "onnxruntime",
    "mcp",
]:
    p_datas, p_binaries, p_hidden = collect_all(pacote)
    datas += p_datas
    binaries += p_binaries
    hiddenimports += p_hidden

# Coleta submódulos dinâmicos de leitura Office/OpenDocument
for pacote in ["openpyxl", "pptx", "mammoth", "odf", "bs4", "markdownify", "uvicorn"]:
    hiddenimports += collect_submodules(pacote)

a = Analysis(
    ["launcher.py"],
    pathex=["."],
    binaries=binaries,
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=["tkinter", "matplotlib", "scipy", "pytest"],
    noarchive=False,
    optimize=0,
)

pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    a.binaries,
    a.datas,
    [],
    name="ConversorMD",
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    upx_exclude=[],
    runtime_tmpdir=None,
    console=False,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
)
