"""
Ponto de entrada standalone para o executável do Conversor de Documentos -> Markdown.
Permite rodar diretamente com duplo clique sem instalar Python ou dependências:
- Se o app já estiver ativo na porta padrão, apenas abre uma nova janela do navegador.
- Caso contrário, inicia o servidor local e abre a interface em uma nova janela.
"""

from __future__ import annotations

import argparse
import os
import platform
import shutil
import socket
import subprocess
import sys
import threading
import time
import urllib.request
import webbrowser

import uvicorn

from app import app


def servidor_ja_ativo(porta: int) -> bool:
    """Verifica se uma instância do ConversorMD já está respondendo na porta informada."""
    url = f"http://127.0.0.1:{porta}/api/saude"
    try:
        with urllib.request.urlopen(url, timeout=0.8) as resp:
            return resp.status == 200
    except Exception:
        return False


def porta_disponivel(porta: int) -> bool:
    """Verifica se a porta TCP local está livre para escuta."""
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
        try:
            s.bind(("127.0.0.1", porta))
            return True
        except OSError:
            return False


def escolher_porta(porta_preferida: int) -> int:
    """Retorna a porta preferida se livre, ou busca outra porta livre próxima."""
    if porta_disponivel(porta_preferida):
        return porta_preferida
    for candidata in range(porta_preferida + 1, porta_preferida + 50):
        if porta_disponivel(candidata):
            return candidata
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def _tentar_abrir_nova_janela_linux(url: str) -> bool:
    """No Linux, tenta abrir uma janela nova no navegador padrão (evitando reuso de aba)."""
    candidatos: list[str] = []

    # Tenta identificar o navegador padrão configurado no sistema
    if shutil.which("xdg-settings"):
        try:
            proc = subprocess.run(
                ["xdg-settings", "get", "default-web-browser"],
                capture_output=True,
                text=True,
                timeout=2,
                check=False,
            )
            desktop_id = proc.stdout.strip().lower()
            mapa = [
                ("firefox", "firefox"),
                ("chrome", "google-chrome"),
                ("chromium", "chromium"),
                ("brave", "brave-browser"),
                ("edge", "microsoft-edge"),
                ("vivaldi", "vivaldi"),
                ("opera", "opera"),
            ]
            for chave, comando in mapa:
                if chave in desktop_id:
                    candidatos.append(comando)
                    break
        except Exception:
            pass

    candidatos.extend(
        [
            "firefox",
            "google-chrome",
            "chromium",
            "chromium-browser",
            "brave-browser",
            "microsoft-edge",
        ]
    )

    vistos: set[str] = set()
    for nome_bin in candidatos:
        if nome_bin in vistos:
            continue
        vistos.add(nome_bin)
        caminho_bin = shutil.which(nome_bin)
        if not caminho_bin:
            continue
        try:
            subprocess.Popen(
                [caminho_bin, "--new-window", url],
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                start_new_session=True,
            )
            return True
        except OSError:
            continue
    return False


def _tentar_abrir_nova_janela_windows(url: str) -> bool:
    """No Windows, tenta abrir uma nova janela do Edge, Chrome ou Firefox."""
    candidatos = [
        ("msedge", ["--new-window", url]),
        ("chrome", ["--new-window", url]),
        ("firefox", ["-new-window", url]),
    ]
    caminhos_extras = [
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files\Mozilla Firefox\firefox.exe",
    ]
    for nome, args in candidatos:
        caminho = shutil.which(nome)
        if caminho:
            try:
                subprocess.Popen([caminho, *args], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                return True
            except OSError:
                continue
    for caminho in caminhos_extras:
        if os.path.exists(caminho):
            flag = "-new-window" if "firefox" in caminho.lower() else "--new-window"
            try:
                subprocess.Popen([caminho, flag, url], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                return True
            except OSError:
                continue
    return False


def _tentar_abrir_nova_janela_macos(url: str) -> bool:
    """No macOS, tenta abrir uma nova janela do navegador padrão ou instalado."""
    for app_nome in ("Google Chrome", "Firefox", "Brave Browser", "Microsoft Edge"):
        caminho_app = f"/Applications/{app_nome}.app"
        if os.path.exists(caminho_app):
            try:
                subprocess.Popen(
                    ["open", "-na", app_nome, "--args", "--new-window", url],
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                )
                return True
            except OSError:
                continue
    return False


def abrir_em_nova_janela(url: str) -> None:
    """Abre a URL em uma nova janela do navegador, com fallback seguro para webbrowser."""
    sistema = platform.system()
    abriu = False
    if sistema == "Linux":
        abriu = _tentar_abrir_nova_janela_linux(url)
    elif sistema == "Windows":
        abriu = _tentar_abrir_nova_janela_windows(url)
    elif sistema == "Darwin":
        abriu = _tentar_abrir_nova_janela_macos(url)

    if not abriu:
        webbrowser.open_new(url)


def abrir_navegador_quando_pronto(porta: int) -> None:
    """Aguarda o servidor responder em /api/saude e abre uma nova janela do navegador."""
    url = f"http://127.0.0.1:{porta}"
    for _ in range(60):
        if servidor_ja_ativo(porta):
            abrir_em_nova_janela(url)
            return
        time.sleep(0.25)


def main() -> None:
    parser = argparse.ArgumentParser(description="Conversor de Documentos para Markdown")
    parser.add_argument(
        "--port",
        type=int,
        default=int(os.environ.get("CONVERSOR_MD_PORT", "8765")),
        help="Porta local do servidor (padrão: 8765)",
    )
    parser.add_argument(
        "--no-browser",
        action="store_true",
        default=os.environ.get("CONVERSOR_MD_NO_BROWSER", "").lower() in {"1", "true", "yes"},
        help="Não abre o navegador automaticamente ao iniciar",
    )
    parser.add_argument(
        "--mcp",
        action="store_true",
        help="Executa como servidor MCP (stdio) para Claude, Gemini CLI, Antigravity e outros agentes",
    )
    args = parser.parse_args()

    if args.mcp:
        from mcp_server import executar_servidor_mcp

        executar_servidor_mcp()
        return

    # Evita duplicar instâncias quando o usuário clica no ícone mais de uma vez
    if servidor_ja_ativo(args.port):
        if not args.no_browser:
            abrir_em_nova_janela(f"http://127.0.0.1:{args.port}")
        sys.exit(0)

    porta = escolher_porta(args.port)

    if not args.no_browser:
        threading.Thread(
            target=abrir_navegador_quando_pronto,
            args=(porta,),
            daemon=True,
        ).start()

    # Em executáveis sem console (Windows/macOS), stdout/stderr podem ser None
    if sys.stdout is None:
        sys.stdout = open(os.devnull, "w", encoding="utf-8")
    if sys.stderr is None:
        sys.stderr = open(os.devnull, "w", encoding="utf-8")

    uvicorn.run(app, host="127.0.0.1", port=porta, log_config=None)


if __name__ == "__main__":
    main()
