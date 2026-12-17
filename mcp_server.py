"""
Servidor MCP (Model Context Protocol) do Conversor de Documentos -> Markdown.
Compatível com Claude Desktop, Claude Code, Gemini CLI, Antigravity, Cursor,
VS Code e qualquer outro cliente MCP via transporte stdio.
"""

from __future__ import annotations

import json
from pathlib import Path

try:
    # SDK MCP v2.x
    from mcp.server.mcpserver import MCPServer
except ImportError:
    # Compatibilidade com SDK MCP v1.x
    from mcp.server.fastmcp import FastMCP as MCPServer

from conversor import EXTENSOES_SUPORTADAS, converter_documento_para_md

mcp = MCPServer("conversor-md")


@mcp.tool()
def listar_formatos_suportados() -> str:
    """Lista todas as extensões de documento suportadas para conversão em Markdown (.md)."""
    return json.dumps(
        {
            "total": len(EXTENSOES_SUPORTADAS),
            "extensoes": EXTENSOES_SUPORTADAS,
            "observacao": "Arquivos .doc, .ppt e .rtf usam LibreOffice se estiver instalado; os demais funcionam sem dependências externas.",
        },
        ensure_ascii=False,
        indent=2,
    )


@mcp.tool()
def converter_documento(
    caminho_arquivo: str,
    salvar_em: str = "",
    incluir_quebra_pagina: bool = False,
    extrair_imagens: bool = False,
    limpar_texto: bool = True,
) -> str:
    """
    Converte um documento local (PDF, DOCX, XLSX, XLS, PPTX, ODT, ODS, ODP, CSV,
    HTML, EPUB, IPYNB, RTF, JSON, TXT, etc.) para Markdown (.md).

    Parâmetros:
        caminho_arquivo: Caminho absoluto ou relativo do arquivo a converter.
        salvar_em: (Opcional) Caminho de saída para salvar o arquivo .md gerado.
        incluir_quebra_pagina: Insere divisores --- entre páginas/slides.
        extrair_imagens: Extrai imagens embutidas (requer salvar_em informado).
        limpar_texto: Remove espaços extras e linhas vazias repetidas.
    """
    origem = Path(caminho_arquivo).expanduser().resolve()
    if not origem.exists() or not origem.is_file():
        return f"Erro: arquivo não encontrado em '{origem}'."

    pasta_imagens: Path | None = None
    destino_md: Path | None = None
    if salvar_em.strip():
        destino_bruto = Path(salvar_em).expanduser()
        if destino_bruto.is_symlink():
            return "Erro: não é permitido gravar diretamente sobre links simbólicos."
        destino_md = destino_bruto.resolve()
        if destino_md.is_dir():
            destino_md = destino_md / f"{origem.stem}.md"
        elif destino_md.suffix.lower() != ".md":
            # Impede sobrescrita acidental ou induzida de arquivos de configuração/scripts (ex: .bashrc)
            return "Erro: o caminho informado em 'salvar_em' deve ser uma pasta ou um arquivo com extensão .md."
        destino_md.parent.mkdir(parents=True, exist_ok=True)
        if extrair_imagens:
            pasta_imagens = destino_md.parent / f"{destino_md.stem}_imagens"

    try:
        res = converter_documento_para_md(
            origem,
            pasta_imagens=pasta_imagens,
            extrair_imagens=bool(extrair_imagens and pasta_imagens is not None),
            incluir_quebra_pagina=incluir_quebra_pagina,
            limpar_texto=limpar_texto,
        )
    except Exception as erro:
        return f"Erro ao converter '{origem.name}': {erro}"

    cabecalho_info = [
        f"Arquivo convertido: {origem.name} ({res.tipo_documento})",
        f"Palavras: {res.num_palavras} | Tempo: {res.tempo_segundos}s",
    ]
    if res.num_paginas > 0 and res.rotulo_unidade:
        cabecalho_info.append(f"Estrutura: {res.num_paginas} {res.rotulo_unidade}")
    if res.num_imagens > 0:
        cabecalho_info.append(f"Imagens extraídas: {res.num_imagens} (em {pasta_imagens})")

    if destino_md is not None:
        destino_md.write_text(res.markdown, encoding="utf-8")
        cabecalho_info.append(f"Salvo em: {destino_md}")

    resumo = "\n".join(cabecalho_info)
    # Limita retorno inline muito gigantesco caso já tenha sido salvo em disco
    if destino_md is not None and len(res.markdown) > 40000:
        previa = res.markdown[:15000]
        return (
            f"{resumo}\n\n"
            f"--- Prévia inicial (conteúdo completo salvo em {destino_md}) ---\n\n"
            f"{previa}\n\n[... truncado no retorno do chat; leia o arquivo salvo para ver o restante ...]"
        )

    return f"{resumo}\n\n---\n\n{res.markdown}"


@mcp.tool()
def converter_pasta(
    caminho_pasta: str,
    pasta_saida: str = "",
    recursivo: bool = False,
    incluir_quebra_pagina: bool = False,
) -> str:
    """
    Converte em lote todos os documentos suportados dentro de uma pasta para arquivos .md.

    Parâmetros:
        caminho_pasta: Diretório de entrada com os documentos.
        pasta_saida: (Opcional) Diretório de saída para os arquivos .md. Se omitido, salva em '<caminho_pasta>/convertidos_md'.
        recursivo: Se True, percorre subpastas mantendo a estrutura relativa.
        incluir_quebra_pagina: Insere divisores --- entre páginas/slides.
    """
    origem = Path(caminho_pasta).expanduser().resolve()
    if not origem.exists() or not origem.is_dir():
        return f"Erro: pasta não encontrada em '{origem}'."

    destino_base = (
        Path(pasta_saida).expanduser().resolve()
        if pasta_saida.strip()
        else origem / "convertidos_md"
    )
    destino_base.mkdir(parents=True, exist_ok=True)

    padrao = origem.rglob("*") if recursivo else origem.glob("*")
    extensoes_set = set(EXTENSOES_SUPORTADAS)
    candidatos = []
    for p in sorted(padrao):
        if p.is_symlink() or not p.is_file():
            continue
        if p.suffix.lower() not in extensoes_set:
            continue
        try:
            resolvido = p.resolve()
            if not resolvido.is_relative_to(origem):
                continue
        except OSError:
            continue
        if destino_base in p.parents:
            continue
        candidatos.append(p)

    if not candidatos:
        return f"Nenhum documento suportado encontrado em '{origem}'."

    sucessos = []
    erros = []
    for arq in candidatos:
        rel = arq.relative_to(origem)
        alvo = (destino_base / rel).with_suffix(".md")
        alvo.parent.mkdir(parents=True, exist_ok=True)
        try:
            res = converter_documento_para_md(
                arq,
                incluir_quebra_pagina=incluir_quebra_pagina,
                limpar_texto=True,
            )
            alvo.write_text(res.markdown, encoding="utf-8")
            sucessos.append({"origem": str(rel), "destino": str(alvo), "palavras": res.num_palavras})
        except Exception as exc:
            erros.append({"origem": str(rel), "erro": str(exc)})

    return json.dumps(
        {
            "pasta_saida": str(destino_base),
            "convertidos": len(sucessos),
            "erros": len(erros),
            "detalhes_sucesso": sucessos,
            "detalhes_erro": erros,
        },
        ensure_ascii=False,
        indent=2,
    )


def executar_servidor_mcp() -> None:
    """Inicia o servidor MCP no transporte padrão stdio."""
    mcp.run(transport="stdio")


if __name__ == "__main__":
    executar_servidor_mcp()
