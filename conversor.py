"""
Módulo responsável pela conversão de diversos formatos de documento para
Markdown (.md):
- PDF e eBooks (.pdf, .epub, .xps, .fb2): pymupdf4llm / PyMuPDF
- Microsoft Office (.docx, .xlsx, .xls, .pptx, .msg): MarkItDown
- Formatos legados e LibreOffice (.doc, .ppt, .odt, .ods, .odp, .rtf):
  conversão via LibreOffice headless (com fallback em Python puro)
- Planilhas de texto (.csv, .tsv): detecção automática de delimitador e encoding
- Web, Notebooks e Texto (.html, .htm, .xml, .json, .ipynb, .txt, .md, .rst, .tex, .eml, .log)
"""

from __future__ import annotations

import csv
import io
import json
import re
import shutil
import subprocess
import tempfile
import time
import zipfile
from dataclasses import dataclass
from pathlib import Path

from defusedxml import ElementTree as ET

# Limites de segurança contra Zip Bomb ao inspecionar contêineres Office/ODF
MAX_ZIP_XML_BYTES = 20 * 1024 * 1024        # 20 MB por XML interno
MAX_ZIP_IMG_ARQUIVOS = 200                  # Máximo de imagens extraídas
MAX_ZIP_IMG_UNIDADE_BYTES = 15 * 1024 * 1024  # 15 MB por imagem
MAX_ZIP_IMG_TOTAL_BYTES = 50 * 1024 * 1024    # 50 MB somados de imagens

import pymupdf
import pymupdf4llm
from charset_normalizer import from_bytes
from markitdown import MarkItDown

# Conjunto completo de extensões suportadas (em minúsculas)
EXTENSOES_PDF_EBOOK = {".pdf", ".epub", ".xps", ".fb2"}
EXTENSOES_OFFICE_MODERNAS = {".docx", ".xlsx", ".xls", ".pptx", ".msg"}
EXTENSOES_LIBREOFFICE_MAPA = {
    ".doc": "docx",
    ".odt": "docx",
    ".rtf": "docx",
    ".ods": "xlsx",
    ".ppt": "pptx",
    ".odp": "pptx",
}
EXTENSOES_PLANILHA_TEXTO = {".csv", ".tsv"}
EXTENSOES_MARKITDOWN_DIRETO = {".html", ".htm", ".xhtml", ".xml", ".ipynb", ".eml"}
EXTENSOES_TEXTO_PURO = {".txt", ".md", ".markdown", ".rst", ".log", ".json", ".yaml", ".yml", ".tex"}

EXTENSOES_SUPORTADAS = sorted(
    EXTENSOES_PDF_EBOOK
    | EXTENSOES_OFFICE_MODERNAS
    | set(EXTENSOES_LIBREOFFICE_MAPA.keys())
    | EXTENSOES_PLANILHA_TEXTO
    | EXTENSOES_MARKITDOWN_DIRETO
    | EXTENSOES_TEXTO_PURO
)


@dataclass
class ResultadoConversao:
    """Resultado estruturado da conversão de qualquer documento suportado."""

    markdown: str
    tipo_documento: str
    extensao: str
    num_paginas: int
    rotulo_unidade: str
    num_palavras: int
    num_imagens: int
    tempo_segundos: float
    titulo_documento: str


def limpar_markdown(texto: str) -> str:
    """
    Aplica limpeza leve no Markdown gerado:
    - Normaliza quebras de linha (\r\n -> \n)
    - Remove espaços em branco no final das linhas
    - Reduz excesso de linhas em branco consecutivas (máximo 2)
    """
    texto = texto.replace("\r\n", "\n").replace("\r", "\n")
    linhas = [linha.rstrip() for linha in texto.split("\n")]
    texto = "\n".join(linhas)
    texto = re.sub(r"\n{3,}", "\n\n", texto)
    return texto.strip() + "\n"


def decodificar_bytes(dados: bytes) -> str:
    """Decodifica bytes de texto tentando UTF-8 primeiro e depois charset_normalizer."""
    try:
        return dados.decode("utf-8-sig")
    except UnicodeDecodeError:
        melhor = from_bytes(dados).best()
        if melhor is not None:
            return str(melhor)
        return dados.decode("latin-1", errors="replace")


def _escapar_celula_md(valor: str) -> str:
    """Escapa quebras de linha e pipes dentro de uma célula de tabela Markdown."""
    return valor.replace("|", "\\|").replace("\r\n", " ").replace("\n", " ").strip()


def _converter_csv_tsv(caminho: Path, ext: str) -> tuple[str, int, str]:
    """Converte CSV ou TSV em tabela Markdown detectando delimitador (vírgula, ponto-e-vírgula ou tab)."""
    texto = decodificar_bytes(caminho.read_bytes())
    if not texto.strip():
        return "", 0, "linhas"

    if ext == ".tsv":
        delimitador = "\t"
    else:
        amostra = "\n".join(texto.splitlines()[:20])
        try:
            dialeto = csv.Sniffer().sniff(amostra, delimiters=",;\t|")
            delimitador = dialeto.delimiter
        except csv.Error:
            delimitador = ";" if amostra.count(";") > amostra.count(",") else ","

    leitor = csv.reader(io.StringIO(texto), delimiter=delimitador)
    linhas = [linha for linha in leitor if any(c.strip() for c in linha)]
    if not linhas:
        return "", 0, "linhas"

    num_cols = max(len(l) for l in linhas)
    normalizadas = [l + [""] * (num_cols - len(l)) for l in linhas]

    cabecalho = [_escapar_celula_md(c) for c in normalizadas[0]]
    separador = ["---"] * num_cols

    linhas_md = [
        f"# {caminho.stem}",
        "",
        "| " + " | ".join(cabecalho) + " |",
        "| " + " | ".join(separador) + " |",
    ]
    for linha in normalizadas[1:]:
        celulas = [_escapar_celula_md(c) for c in linha]
        linhas_md.append("| " + " | ".join(celulas) + " |")

    return "\n".join(linhas_md), len(normalizadas), "linhas"


def _converter_ipynb(caminho: Path) -> tuple[str, int, str]:
    """Converte Jupyter Notebook (.ipynb) preservando células Markdown e blocos de código."""
    dados = json.loads(decodificar_bytes(caminho.read_bytes()))
    celulas = dados.get("cells", [])
    linguagem = (
        dados.get("metadata", {})
        .get("kernelspec", {})
        .get("language", "python")
        or "python"
    )

    partes: list[str] = []
    for celula in celulas:
        tipo = celula.get("cell_type")
        fonte = "".join(celula.get("source", [])).strip()
        if not fonte:
            continue
        if tipo == "markdown":
            partes.append(fonte)
        elif tipo == "code":
            partes.append(f"```{linguagem}\n{fonte}\n```")
        elif tipo == "raw":
            partes.append(f"```text\n{fonte}\n```")

    return "\n\n".join(partes), len(celulas), "células"


def _converter_texto_puro(caminho: Path, ext: str) -> tuple[str, int, str]:
    """Lê arquivos de texto, código ou estruturados e envolve em bloco quando apropriado."""
    texto = decodificar_bytes(caminho.read_bytes())
    num_linhas = len(texto.splitlines())

    if ext in {".md", ".markdown", ".txt", ".rst"}:
        return texto, num_linhas, "linhas"

    if ext == ".json":
        try:
            obj = json.loads(texto)
            texto = json.dumps(obj, ensure_ascii=False, indent=2)
        except json.JSONDecodeError:
            pass
        return f"# {caminho.stem}\n\n```json\n{texto.strip()}\n```", num_linhas, "linhas"

    mapa_lang = {".yaml": "yaml", ".yml": "yaml", ".tex": "latex", ".log": "text"}
    lang = mapa_lang.get(ext, "text")
    return f"# {caminho.stem}\n\n```{lang}\n{texto.strip()}\n```", num_linhas, "linhas"


def _converter_com_libreoffice(caminho: Path, formato_alvo: str, pasta_saida: Path) -> Path:
    """Usa o LibreOffice em modo headless com perfil isolado para converter formatos legados/ODF."""
    binario = shutil.which("libreoffice") or shutil.which("soffice")
    if not binario:
        raise RuntimeError("LibreOffice não está instalado no sistema.")

    perfil_tmp = pasta_saida / "lo_profile"
    perfil_tmp.mkdir(parents=True, exist_ok=True)

    cmd = [
        binario,
        f"-env:UserInstallation=file://{perfil_tmp}",
        "--headless",
        "--nologo",
        "--nodefault",
        "--nofirststartwizard",
        "--norestore",
        "--nolockcheck",
        "--convert-to",
        formato_alvo,
        "--outdir",
        str(pasta_saida),
        str(caminho.resolve()),
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=90, check=False)
    esperado = pasta_saida / f"{caminho.stem}.{formato_alvo}"
    if proc.returncode != 0 or not esperado.exists():
        # Procura qualquer arquivo convertido com a extensão alvo
        candidatos = list(pasta_saida.glob(f"*.{formato_alvo}"))
        if candidatos:
            return candidatos[0]
        erro_msg = (proc.stderr or proc.stdout or "erro desconhecido").strip()
        raise RuntimeError(f"LibreOffice falhou ao converter para .{formato_alvo}: {erro_msg}")
    return esperado


def _ler_entrada_zip_segura(zf: zipfile.ZipFile, nome: str, max_bytes: int) -> bytes:
    """Lê uma entrada ZIP com proteção contra Zip Bomb (mesmo se o cabeçalho mentir o tamanho)."""
    info = zf.getinfo(nome)
    if info.file_size > max_bytes:
        raise ValueError(f"Entrada '{nome}' excede o limite de segurança ({max_bytes // (1024 * 1024)} MB).")
    with zf.open(info, "r") as stream:
        dados = stream.read(max_bytes + 1)
    if len(dados) > max_bytes:
        raise ValueError(f"Entrada '{nome}' excede o limite de descompressão (possível Zip Bomb).")
    return dados


def _fallback_odf_xml(caminho: Path) -> str:
    """Fallback em Python puro para extrair texto de arquivos OpenDocument (.odt/.odp/.ods)."""
    with zipfile.ZipFile(caminho, "r") as zf:
        xml_bytes = _ler_entrada_zip_segura(zf, "content.xml", MAX_ZIP_XML_BYTES)
    raiz = ET.fromstring(xml_bytes)
    paragrafos: list[str] = []
    for elem in raiz.iter():
        tag = elem.tag.rsplit("}", 1)[-1]
        if tag in {"h", "p"}:
            texto = "".join(elem.itertext()).strip()
            if texto:
                if tag == "h":
                    paragrafos.append(f"## {texto}")
                else:
                    paragrafos.append(texto)
    return "\n\n".join(paragrafos)


def _contar_unidades_office(caminho: Path, ext: str) -> tuple[int, str]:
    """Extrai contagem amigável (abas, slides, parágrafos) para arquivos Office."""
    try:
        if ext == ".xlsx":
            import openpyxl

            wb = openpyxl.load_workbook(caminho, read_only=True, data_only=True)
            qtd = len(wb.sheetnames)
            wb.close()
            return qtd, "abas" if qtd != 1 else "aba"
        if ext == ".xls":
            import xlrd

            wb = xlrd.open_workbook(str(caminho))
            qtd = wb.nsheets
            return qtd, "abas" if qtd != 1 else "aba"
        if ext == ".pptx":
            from pptx import Presentation

            prs = Presentation(str(caminho))
            qtd = len(prs.slides)
            return qtd, "slides" if qtd != 1 else "slide"
        if ext == ".docx":
            with zipfile.ZipFile(caminho, "r") as zf:
                if "docProps/app.xml" in zf.namelist():
                    xml_bytes = _ler_entrada_zip_segura(zf, "docProps/app.xml", 2 * 1024 * 1024)
                    raiz = ET.fromstring(xml_bytes)
                    for elem in raiz.iter():
                        if elem.tag.endswith("Pages") and elem.text and elem.text.isdigit():
                            qtd = int(elem.text)
                            return qtd, "pág."
    except Exception:
        pass
    return 0, ""


def _extrair_imagens_office(caminho: Path, ext: str, pasta_imagens: Path) -> int:
    """Extrai imagens embutidas de arquivos .docx/.pptx/.xlsx com limites contra Zip Bomb e Path Traversal."""
    prefixos = {".docx": "word/media/", ".pptx": "ppt/media/", ".xlsx": "xl/media/"}
    prefixo = prefixos.get(ext)
    if not prefixo:
        return 0
    pasta_imagens.mkdir(parents=True, exist_ok=True)
    extraidas = 0
    total_bytes = 0
    try:
        with zipfile.ZipFile(caminho, "r") as zf:
            for nome in sorted(zf.namelist()):
                if extraidas >= MAX_ZIP_IMG_ARQUIVOS:
                    break
                if nome.startswith(prefixo) and not nome.endswith("/") and ".." not in Path(nome).parts:
                    nome_arq = Path(nome).name
                    if not nome_arq or nome_arq in {".", ".."}:
                        continue
                    dados = _ler_entrada_zip_segura(zf, nome, MAX_ZIP_IMG_UNIDADE_BYTES)
                    if total_bytes + len(dados) > MAX_ZIP_IMG_TOTAL_BYTES:
                        break
                    total_bytes += len(dados)
                    (pasta_imagens / nome_arq).write_bytes(dados)
                    extraidas += 1
    except Exception:
        return extraidas
    return extraidas


def _converter_via_markitdown(
    caminho: Path,
    ext: str,
    pasta_imagens: Path | None,
    extrair_imagens: bool,
    incluir_quebra_pagina: bool,
) -> tuple[str, int, str, int, str]:
    """Converte arquivos Office/HTML/XML usando Microsoft MarkItDown."""
    md_engine = MarkItDown(enable_plugins=False)
    resultado = md_engine.convert(str(caminho))
    texto = resultado.text_content or ""
    titulo = (getattr(resultado, "title", None) or "").strip()

    if incluir_quebra_pagina and ext == ".pptx":
        # Insere divisor visual antes de cada marcador de slide
        texto = re.sub(r"(?m)^<!-- Slide number: (\d+) -->", r"---\n\n<!-- Slide \1 -->", texto)
        if texto.startswith("---\n\n"):
            texto = texto[5:]

    qtd, unidade = _contar_unidades_office(caminho, ext)

    num_imagens = 0
    if extrair_imagens and pasta_imagens is not None and ext in {".docx", ".pptx", ".xlsx"}:
        num_imagens = _extrair_imagens_office(caminho, ext, pasta_imagens)

    return texto, qtd, unidade, num_imagens, titulo


def _converter_pdf_ou_ebook(
    caminho: Path,
    pasta_imagens: Path | None,
    extrair_imagens: bool,
    incluir_quebra_pagina: bool,
) -> tuple[str, int, str, int, str]:
    """Converte PDF, EPUB, XPS ou FB2 utilizando pymupdf4llm."""
    with pymupdf.open(caminho) as doc:
        num_paginas = len(doc)
        metadados = doc.metadata or {}
        titulo_doc = (metadados.get("title") or "").strip()

    opcoes: dict = {
        "show_progress": False,
        "page_chunks": incluir_quebra_pagina,
    }

    if extrair_imagens and pasta_imagens is not None:
        pasta_imagens.mkdir(parents=True, exist_ok=True)
        opcoes["write_images"] = True
        opcoes["image_path"] = str(pasta_imagens)
        opcoes["image_format"] = "png"

    resultado_bruto = pymupdf4llm.to_markdown(str(caminho), **opcoes)

    if incluir_quebra_pagina and isinstance(resultado_bruto, list):
        partes = []
        for indice, bloco in enumerate(resultado_bruto, start=1):
            conteudo_pagina = bloco.get("text", "") if isinstance(bloco, dict) else str(bloco)
            conteudo_pagina = conteudo_pagina.strip()
            if conteudo_pagina:
                partes.append(f"<!-- Página {indice} -->\n\n{conteudo_pagina}")
        markdown = "\n\n---\n\n".join(partes)
    else:
        markdown = str(resultado_bruto)

    num_imagens = 0
    if extrair_imagens and pasta_imagens is not None and pasta_imagens.exists():
        arquivos_img = sorted(p for p in pasta_imagens.iterdir() if p.is_file())
        num_imagens = len(arquivos_img)
        prefixo_abs = str(pasta_imagens).replace("\\", "/")
        markdown = markdown.replace("\\", "/")
        markdown = markdown.replace(f"{prefixo_abs}/", "imagens/")

    return markdown, num_paginas, "pág.", num_imagens, titulo_doc


def converter_documento_para_md(
    caminho_arquivo: Path,
    pasta_imagens: Path | None = None,
    extrair_imagens: bool = False,
    incluir_quebra_pagina: bool = False,
    limpar_texto: bool = True,
) -> ResultadoConversao:
    """
    Converte qualquer documento suportado em texto Markdown.

    Parâmetros:
        caminho_arquivo: Caminho do arquivo de entrada.
        pasta_imagens: Diretório onde imagens extraídas serão salvas (quando aplicável).
        extrair_imagens: Se True, extrai imagens embutidas quando o formato permitir.
        incluir_quebra_pagina: Se True, insere separadores entre páginas/slides.
        limpar_texto: Se True, aplica limpeza de espaços e linhas vazias excessivas.
    """
    inicio = time.perf_counter()
    ext = caminho_arquivo.suffix.lower()

    if ext not in EXTENSOES_SUPORTADAS:
        raise ValueError(f"Formato '{ext or 'sem extensão'}' não suportado.")

    titulo_doc = ""
    num_imagens = 0
    qtd_unidades = 0
    rotulo_unidade = ""

    if ext in EXTENSOES_PDF_EBOOK:
        markdown, qtd_unidades, rotulo_unidade, num_imagens, titulo_doc = _converter_pdf_ou_ebook(
            caminho_arquivo, pasta_imagens, extrair_imagens, incluir_quebra_pagina
        )
    elif ext in EXTENSOES_OFFICE_MODERNAS:
        markdown, qtd_unidades, rotulo_unidade, num_imagens, titulo_doc = _converter_via_markitdown(
            caminho_arquivo, ext, pasta_imagens, extrair_imagens, incluir_quebra_pagina
        )
    elif ext in EXTENSOES_LIBREOFFICE_MAPA:
        formato_alvo = EXTENSOES_LIBREOFFICE_MAPA[ext]
        with tempfile.TemporaryDirectory(prefix="conv_lo_") as dir_tmp:
            try:
                convertido = _converter_com_libreoffice(caminho_arquivo, formato_alvo, Path(dir_tmp))
                markdown, qtd_unidades, rotulo_unidade, num_imagens, titulo_doc = _converter_via_markitdown(
                    convertido, f".{formato_alvo}", pasta_imagens, extrair_imagens, incluir_quebra_pagina
                )
            except Exception:
                # Fallback em Python puro para arquivos OpenDocument (.odt/.ods/.odp)
                if ext == ".ods":
                    import pandas as pd

                    planilhas = pd.read_excel(caminho_arquivo, sheet_name=None, engine="odf")
                    blocos = []
                    for nome_aba, df in planilhas.items():
                        blocos.append(f"## {nome_aba}\n\n{df.fillna('').to_markdown(index=False)}")
                    markdown = "\n\n".join(blocos)
                    qtd_unidades = len(planilhas)
                    rotulo_unidade = "abas" if qtd_unidades != 1 else "aba"
                elif ext in {".odt", ".odp"}:
                    markdown = _fallback_odf_xml(caminho_arquivo)
                else:
                    raise
    elif ext in EXTENSOES_PLANILHA_TEXTO:
        markdown, qtd_unidades, rotulo_unidade = _converter_csv_tsv(caminho_arquivo, ext)
    elif ext == ".ipynb":
        markdown, qtd_unidades, rotulo_unidade = _converter_ipynb(caminho_arquivo)
    elif ext in EXTENSOES_MARKITDOWN_DIRETO:
        markdown, qtd_unidades, rotulo_unidade, num_imagens, titulo_doc = _converter_via_markitdown(
            caminho_arquivo, ext, None, False, False
        )
    else:
        markdown, qtd_unidades, rotulo_unidade = _converter_texto_puro(caminho_arquivo, ext)

    if limpar_texto:
        markdown = limpar_markdown(markdown)

    num_palavras = len(markdown.split())
    tempo_segundos = round(time.perf_counter() - inicio, 2)

    return ResultadoConversao(
        markdown=markdown,
        tipo_documento=ext.lstrip(".").upper(),
        extensao=ext,
        num_paginas=qtd_unidades,
        rotulo_unidade=rotulo_unidade,
        num_palavras=num_palavras,
        num_imagens=num_imagens,
        tempo_segundos=tempo_segundos,
        titulo_documento=titulo_doc,
    )


# Mantém alias retrocompatível com a versão anterior
converter_pdf_para_md = converter_documento_para_md
