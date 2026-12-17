---
name: conversor-md
description: Converte documentos locais (PDF, DOCX, XLSX, XLS, PPTX, ODT, ODS, ODP, CSV, HTML, EPUB, IPYNB, RTF e texto) em Markdown (.md) 100% offline usando o servidor MCP conversor-md. Use sempre que o usuário pedir para extrair texto ou transformar arquivos Office/PDF em Markdown.
---

# Conversor de Documentos para Markdown

Use as ferramentas do servidor MCP `conversor-md` sempre que o usuário precisar converter documentos locais em `.md`:

- **`converter_documento`**: converte um único arquivo (`caminho_arquivo`) e, opcionalmente, salva o resultado em disco (`salvar_em`), insere divisores `---` (`incluir_quebra_pagina`) ou extrai imagens embutidas (`extrair_imagens`).
- **`converter_pasta`**: converte todos os documentos suportados de um diretório de uma só vez (`recursivo=True` se o usuário quiser incluir subpastas).
- **`listar_formatos_suportados`**: consulta a lista completa de extensões suportadas.

## Boas práticas
1. Ao converter arquivos grandes para entrega ao usuário, informe `salvar_em` para gravar o `.md` diretamente em disco e evitar truncamento na resposta.
2. Em arquivos PDF ou apresentações PPTX, pergunte ou habilite `incluir_quebra_pagina=True` quando o usuário quiser manter a separação por páginas/slides.
