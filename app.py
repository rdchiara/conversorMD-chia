"""
Servidor local (FastAPI) do aplicativo Conversor de Documentos -> Markdown.
Gerencia uploads com limite de tamanho, conversão assíncrona, histórico
persistente em disco, downloads individuais ou em lote (.zip) e proteções
contra DNS Rebinding, CSRF e acesso indevido de origens externas.
"""

from __future__ import annotations

import asyncio
import io
import json
import os
import platform
import re
import shutil
import signal
import sys
import tempfile
import threading
import uuid
import zipfile
from datetime import datetime
from pathlib import Path
from urllib.parse import quote

from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from conversor import EXTENSOES_SUPORTADAS, converter_documento_para_md

# Diretórios principais do projeto (compatível com execução normal e PyInstaller --onefile)
MODO_EMPACOTADO = bool(getattr(sys, "frozen", False))
RECURSOS_DIR = Path(getattr(sys, "_MEIPASS", Path(__file__).resolve().parent))
BASE_DIR = Path(sys.executable).resolve().parent if MODO_EMPACOTADO else Path(__file__).resolve().parent
STATIC_DIR = RECURSOS_DIR / "static"

# Limite padrão de upload: 100 MB (ajustável via CONVERSOR_MD_MAX_MB)
MAX_UPLOAD_MB = max(1, int(os.environ.get("CONVERSOR_MD_MAX_MB", "100")))
MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024

# Padrões de validação de segurança (anti-DNS Rebinding e CORS restrito)
_HOST_LOCAL_RE = re.compile(r"^(127\.0\.0\.1|localhost|\[::1\])(:\d{1,5})?$", re.IGNORECASE)
_ORIGEM_LOCAL_RE = re.compile(r"^http://(127\.0\.0\.1|localhost|\[::1\])(:\d{1,5})?$", re.IGNORECASE)
_ORIGEM_EXTENSAO_RE = re.compile(r"^(chrome-extension|moz-extension)://[a-z0-9_-]+$", re.IGNORECASE)
_ROTAS_EXTENSAO_PERMITIDAS = {"/api/saude", "/api/converter-rapido"}


def resolver_diretorio_dados() -> Path:
    """
    Define onde salvar os arquivos convertidos e o histórico.
    - Variável CONVERSOR_MD_DATA_DIR tem prioridade.
    - No modo executável (PyInstaller), usa pasta persistente do usuário no SO.
    - No modo código-fonte, usa a pasta ./data dentro do projeto.
    """
    env_dir = os.environ.get("CONVERSOR_MD_DATA_DIR")
    if env_dir:
        return Path(env_dir).expanduser().resolve()

    if not MODO_EMPACOTADO:
        return BASE_DIR / "data"

    sistema = platform.system()
    if sistema == "Windows":
        base_local = Path(os.environ.get("LOCALAPPDATA", Path.home() / "AppData" / "Local"))
        return base_local / "ConversorMD"
    if sistema == "Darwin":
        return Path.home() / "Library" / "Application Support" / "ConversorMD"
    xdg_data = Path(os.environ.get("XDG_DATA_HOME", Path.home() / ".local" / "share"))
    return xdg_data / "ConversorMD"


DATA_DIR = resolver_diretorio_dados()
CONVERTIDOS_DIR = DATA_DIR / "convertidos"
HISTORICO_PATH = DATA_DIR / "historico.json"

DATA_DIR.mkdir(parents=True, exist_ok=True)
CONVERTIDOS_DIR.mkdir(parents=True, exist_ok=True)

# Trava para evitar escrita simultânea no histórico quando vários documentos chegam juntos
_historico_lock = threading.Lock()

app = FastAPI(title="Conversor de Documentos para Markdown", version="2.2.0")


@app.middleware("http")
async def middleware_seguranca(request: Request, call_next):
    """
    Camada de segurança para servidor local:
    1. Valida cabeçalho Host (bloqueia DNS Rebinding).
    2. Valida Origin e restringe extensões de navegador apenas a /api/saude e /api/converter-rapido.
    3. Exige cabeçalho X-Conversor-Req: 1 em rotas mutáveis POST/DELETE (bloqueia CSRF no-cors).
    4. Adiciona cabeçalhos defensivos (CSP, X-Frame-Options, nosniff).
    """
    host = (request.headers.get("host") or "").strip()
    if host and not _HOST_LOCAL_RE.fullmatch(host):
        return JSONResponse(status_code=403, content={"detail": "Host não autorizado."})

    origem = (request.headers.get("origin") or "").strip()
    caminho = request.url.path
    metodo = request.method.upper()

    eh_origem_local = bool(origem and _ORIGEM_LOCAL_RE.fullmatch(origem))
    eh_origem_ext = bool(origem and _ORIGEM_EXTENSAO_RE.fullmatch(origem))

    if origem:
        if eh_origem_ext:
            # Extensões só podem acessar saúde e conversão rápida (nunca o histórico privado!)
            if caminho not in _ROTAS_EXTENSAO_PERMITIDAS:
                return JSONResponse(
                    status_code=403,
                    content={"detail": "Rota não autorizada para extensões de navegador."},
                )
        elif not eh_origem_local:
            return JSONResponse(status_code=403, content={"detail": "Origem externa bloqueada."})

    # Responde preflight CORS (incluindo Private Network Access do Chrome) apenas para origens autorizadas
    if metodo == "OPTIONS":
        resp_opt = Response(status_code=204)
        if eh_origem_local or (eh_origem_ext and caminho in _ROTAS_EXTENSAO_PERMITIDAS):
            resp_opt.headers["Access-Control-Allow-Origin"] = origem
            resp_opt.headers["Access-Control-Allow-Methods"] = "GET, POST, DELETE, OPTIONS"
            resp_opt.headers["Access-Control-Allow-Headers"] = "Content-Type, X-Conversor-Req"
            if request.headers.get("access-control-request-private-network") == "true":
                resp_opt.headers["Access-Control-Allow-Private-Network"] = "true"
            resp_opt.headers["Vary"] = "Origin"
        return resp_opt

    # Bloqueia CSRF via simple requests (ex: fetch mode='no-cors' ou <form> de outro site)
    if metodo in {"POST", "DELETE", "PUT", "PATCH"}:
        if request.headers.get("x-conversor-req") != "1":
            return JSONResponse(
                status_code=403,
                content={"detail": "Cabeçalho de segurança X-Conversor-Req ausente."},
            )

    resposta = await call_next(request)

    if eh_origem_local or (eh_origem_ext and caminho in _ROTAS_EXTENSAO_PERMITIDAS):
        resposta.headers["Access-Control-Allow-Origin"] = origem
        resposta.headers["Vary"] = "Origin"

    # Cabeçalhos defensivos padrão
    resposta.headers["X-Content-Type-Options"] = "nosniff"
    resposta.headers["X-Frame-Options"] = "DENY"
    resposta.headers["Referrer-Policy"] = "no-referrer"
    if caminho == "/" or caminho.startswith("/static/"):
        resposta.headers["Content-Security-Policy"] = (
            "default-src 'self'; "
            "script-src 'self'; "
            "style-src 'self' 'unsafe-inline'; "
            "img-src 'self' data:; "
            "object-src 'none'; "
            "base-uri 'none'; "
            "frame-ancestors 'none'"
        )
    return resposta


app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")


class LoteDownloadRequest(BaseModel):
    """Lista opcional de IDs para download em lote; se vazia, baixa todos."""

    ids: list[str] = []


def sanitizar_nome_arquivo(nome: str) -> str:
    """Remove caracteres problemáticos mantendo acentos e espaços legíveis."""
    nome_limpo = Path(nome).stem.strip()
    nome_limpo = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", nome_limpo)
    nome_limpo = re.sub(r"\s+", " ", nome_limpo).strip(" .")
    return nome_limpo[:180] or "documento"


def header_content_disposition(nome_arquivo: str) -> str:
    """Monta cabeçalho Content-Disposition seguro contra injeção CRLF e compatível com UTF-8."""
    nome_seguro = re.sub(r"[\r\n\x00]", "", nome_arquivo)
    ascii_fallback = nome_seguro.encode("ascii", "ignore").decode("ascii").strip()
    if not ascii_fallback or ascii_fallback.startswith("."):
        ext = Path(nome_seguro).suffix or ".md"
        ascii_fallback = f"documento{ext}"
    ascii_fallback = ascii_fallback.replace('"', "").replace("\\", "")
    utf8_encoded = quote(nome_seguro)
    return f"attachment; filename=\"{ascii_fallback}\"; filename*=UTF-8''{utf8_encoded}"


async def ler_upload_com_limite(file: UploadFile) -> bytes:
    """Lê o upload em blocos e interrompe com HTTP 413 caso exceda MAX_UPLOAD_BYTES."""
    buffer = bytearray()
    while True:
        bloco = await file.read(1024 * 1024)
        if not bloco:
            break
        buffer.extend(bloco)
        if len(buffer) > MAX_UPLOAD_BYTES:
            raise HTTPException(
                status_code=413,
                detail=f"Arquivo excede o limite máximo permitido de {MAX_UPLOAD_MB} MB.",
            )
    return bytes(buffer)


def carregar_historico() -> list[dict]:
    """Lê o arquivo JSON de histórico, removendo entradas órfãs cujo .md não existe mais."""
    if not HISTORICO_PATH.exists():
        return []
    try:
        dados = json.loads(HISTORICO_PATH.read_text(encoding="utf-8"))
        if not isinstance(dados, list):
            return []
    except (json.JSONDecodeError, OSError):
        return []

    validos = []
    for item in dados:
        if not isinstance(item, dict):
            continue
        item_id = item.get("id")
        if (
            isinstance(item_id, str)
            and re.fullmatch(r"[a-f0-9-]{8,36}", item_id)
            and (CONVERTIDOS_DIR / item_id / "resultado.md").exists()
        ):
            validos.append(item)
    return validos


def salvar_historico(itens: list[dict]) -> None:
    """Persiste a lista de histórico em JSON de forma atômica."""
    tmp_path = HISTORICO_PATH.with_suffix(".tmp")
    tmp_path.write_text(json.dumps(itens, ensure_ascii=False, indent=2), encoding="utf-8")
    tmp_path.replace(HISTORICO_PATH)


def obter_item_ou_404(item_id: str) -> dict:
    """Busca um item pelo ID no histórico ou lança HTTP 404."""
    if not re.fullmatch(r"[a-f0-9-]{8,36}", item_id):
        raise HTTPException(status_code=400, detail="Identificador de arquivo inválido.")

    with _historico_lock:
        itens = carregar_historico()
    for item in itens:
        if item["id"] == item_id:
            return item
    raise HTTPException(status_code=404, detail="Arquivo convertido não encontrado.")


@app.get("/")
async def pagina_inicial() -> FileResponse:
    """Entrega a interface principal do aplicativo."""
    return FileResponse(STATIC_DIR / "index.html")


@app.get("/api/saude")
async def verificar_saude() -> dict:
    """Endpoint leve para verificar se o servidor local está ativo."""
    return {"ok": True, "versao": "2.2.0"}


@app.get("/api/formatos")
async def listar_formatos() -> dict:
    """Retorna a lista de extensões de documentos aceitas pelo conversor."""
    return {"extensoes": EXTENSOES_SUPORTADAS}


@app.get("/api/arquivos")
async def listar_arquivos() -> dict:
    """Retorna todos os arquivos já convertidos disponíveis para visualização e download."""
    with _historico_lock:
        itens = carregar_historico()
    return {"arquivos": itens}


@app.post("/api/converter")
async def converter_arquivo(
    file: UploadFile = File(...),
    extrair_imagens: bool = Form(False),
    incluir_quebra_pagina: bool = Form(False),
    limpar_texto: bool = Form(True),
) -> JSONResponse:
    """Recebe um documento suportado via upload, converte para Markdown e armazena no histórico local."""
    nome_original = Path(file.filename or "documento").name
    ext = Path(nome_original).suffix.lower()
    if ext not in EXTENSOES_SUPORTADAS:
        raise HTTPException(
            status_code=400,
            detail=f"O formato '{ext or 'sem extensão'}' do arquivo '{nome_original}' não é suportado.",
        )

    conteudo_arquivo = await ler_upload_com_limite(file)
    if not conteudo_arquivo:
        raise HTTPException(status_code=400, detail="O arquivo enviado está vazio.")

    # Verificação de assinatura mágica apenas para PDFs
    if ext == ".pdf" and not conteudo_arquivo.lstrip()[:5].startswith(b"%PDF-"):
        raise HTTPException(
            status_code=400,
            detail=f"O arquivo '{nome_original}' não parece ser um PDF válido.",
        )

    item_id = str(uuid.uuid4())
    pasta_item = CONVERTIDOS_DIR / item_id
    pasta_item.mkdir(parents=True, exist_ok=True)
    pasta_imagens = pasta_item / "imagens" if extrair_imagens else None

    fd_tmp, caminho_tmp_str = tempfile.mkstemp(suffix=ext, prefix="doc_in_")
    caminho_tmp = Path(caminho_tmp_str)
    try:
        with os.fdopen(fd_tmp, "wb") as f_tmp:
            f_tmp.write(conteudo_arquivo)

        resultado = await asyncio.to_thread(
            converter_documento_para_md,
            caminho_tmp,
            pasta_imagens,
            extrair_imagens,
            incluir_quebra_pagina,
            limpar_texto,
        )
    except ValueError as erro_validacao:
        shutil.rmtree(pasta_item, ignore_errors=True)
        raise HTTPException(status_code=400, detail=str(erro_validacao)) from erro_validacao
    except Exception as erro:
        shutil.rmtree(pasta_item, ignore_errors=True)
        raise HTTPException(
            status_code=500,
            detail=f"Não foi possível converter '{nome_original}'. Verifique se o arquivo não está corrompido ou protegido por senha.",
        ) from erro
    finally:
        caminho_tmp.unlink(missing_ok=True)

    caminho_md = pasta_item / "resultado.md"
    caminho_md.write_text(resultado.markdown, encoding="utf-8")

    if pasta_imagens and pasta_imagens.exists() and resultado.num_imagens == 0:
        shutil.rmtree(pasta_imagens, ignore_errors=True)

    nome_base = sanitizar_nome_arquivo(nome_original)
    nome_md = f"{nome_base}.md"

    registro = {
        "id": item_id,
        "nome_original": nome_original,
        "nome_md": nome_md,
        "tipo_documento": resultado.tipo_documento,
        "extensao": resultado.extensao,
        "titulo_documento": resultado.titulo_documento,
        "criado_em": datetime.now().isoformat(timespec="seconds"),
        "num_paginas": resultado.num_paginas,
        "rotulo_unidade": resultado.rotulo_unidade,
        "num_palavras": resultado.num_palavras,
        "num_imagens": resultado.num_imagens,
        "tem_imagens": resultado.num_imagens > 0,
        "tempo_segundos": resultado.tempo_segundos,
        "tamanho_bytes": caminho_md.stat().st_size,
        "opcoes": {
            "extrair_imagens": extrair_imagens,
            "incluir_quebra_pagina": incluir_quebra_pagina,
            "limpar_texto": limpar_texto,
        },
    }

    with _historico_lock:
        itens = carregar_historico()
        itens.insert(0, registro)
        salvar_historico(itens)

    return JSONResponse(status_code=200, content={"arquivo": registro})


@app.post("/api/converter-rapido")
async def converter_rapido(
    file: UploadFile = File(...),
    incluir_quebra_pagina: bool = Form(False),
    limpar_texto: bool = Form(True),
) -> JSONResponse:
    """
    Endpoint otimizado para a extensão de navegador: converte o documento sem
    acessar o histórico local e retorna o Markdown diretamente em JSON.
    """
    nome_original = Path(file.filename or "documento").name
    ext = Path(nome_original).suffix.lower()
    if ext not in EXTENSOES_SUPORTADAS:
        raise HTTPException(
            status_code=400,
            detail=f"Formato '{ext or 'sem extensão'}' não suportado.",
        )

    conteudo_arquivo = await ler_upload_com_limite(file)
    if not conteudo_arquivo:
        raise HTTPException(status_code=400, detail="O arquivo enviado está vazio.")

    if ext == ".pdf" and not conteudo_arquivo.lstrip()[:5].startswith(b"%PDF-"):
        raise HTTPException(
            status_code=400,
            detail=f"O arquivo '{nome_original}' não parece ser um PDF válido.",
        )

    fd_tmp, caminho_tmp_str = tempfile.mkstemp(suffix=ext, prefix="ext_in_")
    caminho_tmp = Path(caminho_tmp_str)
    try:
        with os.fdopen(fd_tmp, "wb") as f_tmp:
            f_tmp.write(conteudo_arquivo)

        resultado = await asyncio.to_thread(
            converter_documento_para_md,
            caminho_tmp,
            None,
            False,
            incluir_quebra_pagina,
            limpar_texto,
        )
    except ValueError as erro_validacao:
        raise HTTPException(status_code=400, detail=str(erro_validacao)) from erro_validacao
    except Exception as erro:
        raise HTTPException(
            status_code=500,
            detail=f"Não foi possível converter '{nome_original}'. Verifique se o arquivo é válido.",
        ) from erro
    finally:
        caminho_tmp.unlink(missing_ok=True)

    nome_md = f"{sanitizar_nome_arquivo(nome_original)}.md"
    return JSONResponse(
        status_code=200,
        content={
            "nome_md": nome_md,
            "tipo_documento": resultado.tipo_documento,
            "num_paginas": resultado.num_paginas,
            "rotulo_unidade": resultado.rotulo_unidade,
            "num_palavras": resultado.num_palavras,
            "tempo_segundos": resultado.tempo_segundos,
            "markdown": resultado.markdown,
        },
    )


@app.get("/api/arquivos/{item_id}/conteudo")
async def obter_conteudo_markdown(item_id: str) -> dict:
    """Retorna o texto Markdown completo de um arquivo convertido para visualização."""
    item = obter_item_ou_404(item_id)
    caminho_md = CONVERTIDOS_DIR / item_id / "resultado.md"
    texto = caminho_md.read_text(encoding="utf-8")
    return {"arquivo": item, "markdown": texto}


@app.get("/api/arquivos/{item_id}/download")
async def baixar_markdown(item_id: str) -> Response:
    """Faz download do arquivo .md individual."""
    item = obter_item_ou_404(item_id)
    caminho_md = CONVERTIDOS_DIR / item_id / "resultado.md"
    conteudo = caminho_md.read_bytes()
    return Response(
        content=conteudo,
        media_type="text/markdown; charset=utf-8",
        headers={"Content-Disposition": header_content_disposition(item["nome_md"])},
    )


@app.get("/api/arquivos/{item_id}/download-zip")
async def baixar_item_zip(item_id: str) -> StreamingResponse:
    """Faz download de um pacote .zip contendo o .md e as imagens extraídas."""
    item = obter_item_ou_404(item_id)
    pasta_item = CONVERTIDOS_DIR / item_id
    caminho_md = pasta_item / "resultado.md"
    pasta_imagens = pasta_item / "imagens"

    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.write(caminho_md, arcname=item["nome_md"])
        if pasta_imagens.exists():
            for arq_img in sorted(pasta_imagens.iterdir()):
                if arq_img.is_file() and not arq_img.is_symlink():
                    zf.write(arq_img, arcname=f"imagens/{arq_img.name}")

    buffer.seek(0)
    nome_zip = f"{Path(item['nome_md']).stem}.zip"
    return StreamingResponse(
        buffer,
        media_type="application/zip",
        headers={"Content-Disposition": header_content_disposition(nome_zip)},
    )


@app.post("/api/download-lote")
async def baixar_lote_zip(req: LoteDownloadRequest) -> StreamingResponse:
    """Empacota múltiplos arquivos convertidos (ou todos) em um único .zip."""
    with _historico_lock:
        itens = carregar_historico()

    if req.ids:
        conjunto_ids = set(req.ids)
        selecionados = [it for it in itens if it["id"] in conjunto_ids]
    else:
        selecionados = itens

    if not selecionados:
        raise HTTPException(status_code=404, detail="Nenhum arquivo disponível para download.")

    buffer = io.BytesIO()
    nomes_usados: dict[str, int] = {}

    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as zf:
        for item in selecionados:
            pasta_item = CONVERTIDOS_DIR / item["id"]
            caminho_md = pasta_item / "resultado.md"
            if not caminho_md.exists():
                continue

            nome_base = sanitizar_nome_arquivo(item["nome_md"])
            contagem = nomes_usados.get(nome_base, 0)
            nomes_usados[nome_base] = contagem + 1
            nome_unico = nome_base if contagem == 0 else f"{nome_base}_{contagem + 1}"

            pasta_imagens = pasta_item / "imagens"
            if pasta_imagens.exists() and any(pasta_imagens.iterdir()):
                zf.write(caminho_md, arcname=f"{nome_unico}/{nome_unico}.md")
                for arq_img in sorted(pasta_imagens.iterdir()):
                    if arq_img.is_file() and not arq_img.is_symlink():
                        zf.write(arq_img, arcname=f"{nome_unico}/imagens/{arq_img.name}")
            else:
                zf.write(caminho_md, arcname=f"{nome_unico}.md")

    buffer.seek(0)
    carimbo = datetime.now().strftime("%Y%m%d_%H%M%S")
    nome_zip = f"convertidos_markdown_{carimbo}.zip"
    return StreamingResponse(
        buffer,
        media_type="application/zip",
        headers={"Content-Disposition": header_content_disposition(nome_zip)},
    )


@app.delete("/api/arquivos/{item_id}")
async def excluir_arquivo(item_id: str) -> dict:
    """Remove um arquivo convertido do histórico e do disco."""
    obter_item_ou_404(item_id)
    with _historico_lock:
        itens = [it for it in carregar_historico() if it["id"] != item_id]
        salvar_historico(itens)
    shutil.rmtree(CONVERTIDOS_DIR / item_id, ignore_errors=True)
    return {"ok": True}


@app.delete("/api/arquivos")
async def limpar_todos_arquivos() -> dict:
    """Remove todos os arquivos convertidos do histórico e do disco."""
    with _historico_lock:
        salvar_historico([])
    for sub in CONVERTIDOS_DIR.iterdir():
        if sub.is_dir():
            shutil.rmtree(sub, ignore_errors=True)
        else:
            sub.unlink(missing_ok=True)
    return {"ok": True}


@app.post("/api/encerrar")
async def encerrar_aplicativo() -> dict:
    """Encerra o processo do servidor local logo após responder à requisição."""

    def _encerrar() -> None:
        os.kill(os.getpid(), signal.SIGTERM)

    threading.Timer(0.4, _encerrar).start()
    return {"ok": True, "mensagem": "Aplicativo encerrado com sucesso."}


if __name__ == "__main__":
    import uvicorn

    porta = int(os.environ.get("CONVERSOR_MD_PORT", "8765"))
    uvicorn.run(app, host="127.0.0.1", port=porta, log_level="warning")
