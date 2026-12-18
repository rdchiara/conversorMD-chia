# Conversor de Documentos → Markdown / Document to Markdown Converter

<p align="center">
  <a href="#portugues">🇧🇷 Português</a> &nbsp;|&nbsp; <a href="#english">🇺🇸 English</a>
</p>

---

<a id="portugues"></a>
## 🇧🇷 Português

Aplicativo local, gratuito e 100% offline para converter documentos (PDF, Word, Excel, PowerPoint, LibreOffice, CSV, HTML, Notebooks e mais) em arquivos **Markdown (`.md`)** limpos e prontos para uso — com interface moderna de **arrastar e soltar**, abertura automática em uma **nova janela do navegador**, pré-visualização instantânea e histórico local para baixar seus arquivos quando quiser.

> [!NOTE]
> **Aviso (Disclaimer):** Este aplicativo, sua interface, scripts de empacotamento e documentação foram desenvolvidos com o **Antigravity** (assistente agêntico de IA da Google DeepMind). O código é aberto e livre para uso, mas é fornecido **"como está" (*AS IS*)**, sem garantias de qualquer tipo e sem responsabilização dos autores ou mantenedores por eventuais falhas, perdas de dados ou resultados de conversão. Consulte o arquivo [LICENSE](./LICENSE) para detalhes completos.

### Principais recursos

- **Sem instalação para o usuário final:** basta baixar o executável pronto na aba **Releases** e abrir — não precisa instalar Python nem bibliotecas.
- **Nova janela dedicada no navegador:** ao abrir o executável, o app inicia localmente e abre automaticamente uma nova janela no seu navegador padrão.
- **100% local e privado:** nenhum arquivo é enviado para a internet ou servidores de terceiros; toda a conversão roda na sua própria máquina.
- **Arrastar e soltar (Drag & Drop):** solte um ou vários documentos de uma vez em qualquer ponto da janela.
- **Baixe na hora ou depois:** os arquivos convertidos ficam salvos localmente no histórico do app até você decidir removê-los.
- **Pré-visualização e cópia rápida:** veja o Markdown formatado ou o código puro, copie com 1 clique ou baixe individualmente (`.md`) ou em lote (`.zip`).
- **Extração opcional de imagens:** extrai figuras embutidas de PDF, DOCX, PPTX e XLSX e empacota tudo em `.zip`.
- **Tema claro e escuro:** alternância rápida salva automaticamente.

### Formatos suportados

| Categoria | Extensões aceitas | Motor utilizado |
| :--- | :--- | :--- |
| **PDF e eBooks** | `.pdf`, `.epub`, `.xps`, `.fb2` | `pymupdf4llm` / PyMuPDF |
| **Microsoft Office (moderno)** | `.docx`, `.xlsx`, `.xls`, `.pptx`, `.msg` | Microsoft `markitdown` |
| **LibreOffice / OpenDocument** | `.odt`, `.ods`, `.odp` | LibreOffice (se instalado) ou fallback nativo em Python |
| **Office legado e RTF** | `.doc`, `.ppt`, `.rtf` | LibreOffice headless (requer LibreOffice instalado no sistema) |
| **Planilhas de texto e dados** | `.csv`, `.tsv`, `.json`, `.yaml`, `.yml`, `.xml` | Conversor nativo (detecta `,`, `;`, `tab` e UTF-8/Latin-1) |
| **Web, Notebooks e Texto** | `.html`, `.htm`, `.xhtml`, `.ipynb`, `.txt`, `.md`, `.rst`, `.tex`, `.eml`, `.log` | `markitdown` / parser nativo |

### Como usar (Modo Executável — Sem instalar nada)

Esta é a forma recomendada para a maioria das pessoas. Você **não precisa** ter Python instalado.

1. Acesse a aba **Releases** deste repositório no GitHub.
2. Baixe o executável correspondente ao seu sistema operacional:
   - **Linux:** `ConversorMD-linux`
   - **Windows:** `ConversorMD-windows.exe`
   - **macOS:** `ConversorMD-macos`
3. Execute o arquivo:
   - **No Linux:** dê permissão de execução na primeira vez (botão direito → *Propriedades* → *Permitir execução como programa*, ou no terminal: `chmod +x ConversorMD-linux`) e dê um duplo clique (ou rode `./ConversorMD-linux`).
   - **No Windows:** dê um duplo clique em `ConversorMD-windows.exe` (caso o Windows SmartScreen exiba um aviso por ser um executável sem assinatura digital comercial, clique em *Mais informações* → *Executar assim mesmo*).
   - **No macOS:** dê permissão via `chmod +x ConversorMD-macos` e execute (em caso de aviso do Gatekeeper, clique com o botão direito → *Abrir*).
4. Aguarde cerca de 2 a 5 segundos na primeira abertura — o aplicativo abrirá automaticamente em uma **nova janela** do seu navegador em `http://127.0.0.1:8765`.
5. Arraste seus documentos para a janela, visualize e baixe os `.md` quando quiser.
6. Ao terminar, clique em **Encerrar app** no canto superior direito da tela.

> **Onde ficam salvos os arquivos convertidos no modo executável?**
> - **Linux:** `~/.local/share/ConversorMD/convertidos`
> - **Windows:** `%LOCALAPPDATA%\ConversorMD\convertidos`
> - **macOS:** `~/Library/Application Support/ConversorMD/convertidos`

### Instalação pelo código-fonte (Desenvolvedores)

**Pré-requisitos:** Python 3.11+ (com `venv`). *(Opcional)* LibreOffice instalado para formatos antigos (`.doc`, `.ppt`, `.rtf`).

**Linux / macOS:**

```bash
git clone https://github.com/rdchiara/conversorMD-chia.git
cd conversorMD-chia
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python launcher.py
```

**Windows (PowerShell):**

```powershell
git clone https://github.com/rdchiara/conversorMD-chia.git
cd conversorMD-chia
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
python launcher.py
```

**Criar ícone na Área de Trabalho (Linux):**

```bash
./instalar_atalho.sh
```

### Como compilar o executável standalone

**Localmente:**

```bash
# Linux / macOS:
./build_executavel.sh

# Ou em qualquer sistema (com o .venv ativo):
pip install pyinstaller
pyinstaller --clean --noconfirm conversor_md.spec
```

**Automaticamente para Linux, Windows e macOS (GitHub Actions):**

Este repositório inclui [`.github/workflows/build-executables.yml`](./.github/workflows/build-executables.yml). Basta criar e enviar uma tag `v*` para compilar e publicar na aba **Releases**:

```bash
git tag v2.0.0
git push origin v2.0.0
```

### Extensão de Navegador (Chrome, Edge e Firefox)

Instale diretamente pela loja oficial do seu navegador:
- **Google Chrome / Microsoft Edge / Brave / Opera:** [Instalar na Chrome Web Store](https://chromewebstore.google.com/detail/aebfconboacoecgebmgphmiiikcdojbo)
- **Mozilla Firefox:** [Instalar no Firefox Add-ons](https://addons.mozilla.org/pt-BR/firefox/addon/conversor-de-docs-para-md/)

A pasta [`extension/`](./extension) contém o código-fonte da extensão **Manifest V3** (`v1.2.0`):

- **100% offline no navegador (sem app externo):** converte `PDF` (via Mozilla `pdfjs-dist`), `DOCX`, `XLSX`, `PPTX`, `ODT`, `ODS`, `ODP`, `CSV`, `TSV`, `HTML`, `IPYNB`, `JSON`, `XML` e `TXT` diretamente no seu navegador, sem enviar nada para servidores externos.
- **Painel Lateral fixo (`Side Panel` / `Sidebar`):** fica aberto ao lado do chat sem fechar ao arrastar ou selecionar documentos do computador.
- **Anexo `.md` real no chat + imagens opcionais:** clique em **Anexar `.md` no chat** para enviar o arquivo `.md` (e opcionalmente as imagens extraídas) direto para **Google Gemini**, **Claude.ai** ou **ChatGPT**, ou use **Inserir como texto**, **Copiar** ou **Baixar `.md`**.
- **Privacidade:** zero coleta de dados e zero requisições externas — veja [PRIVACY.md](./PRIVACY.md).

**Gerar os pacotes `.zip` da extensão (Chrome/Edge e Firefox):**

```bash
./build_extensao.sh
# Gera dist/conversor-md-chrome-edge.zip e dist/conversor-md-firefox.zip
```

### Integração via MCP / Plugin (Claude Desktop, Claude Code, Gemini CLI, Antigravity, Cursor e VS Code)

O projeto inclui um servidor **MCP (Model Context Protocol)** em [`mcp_server.py`](./mcp_server.py) (e embutido no executável via `ConversorMD --mcp`), além de manifestos prontos em [`plugin/`](./plugin) (Antigravity) e [`gemini-extension.json`](./gemini-extension.json) (Gemini CLI).

**Usando o executável standalone (sem precisar de Python):**

```json
{
  "mcpServers": {
    "conversor-md": {
      "command": "/CAMINHO/PARA/ConversorMD",
      "args": ["--mcp"]
    }
  }
}
```

**Ou usando pelo código-fonte (`.venv`):** veja exemplos em [`examples/claude_desktop_config.json`](./examples/claude_desktop_config.json) e [`examples/mcp_source_config.json`](./examples/mcp_source_config.json).

Ferramentas expostas para a IA: `converter_documento`, `converter_pasta` e `listar_formatos_suportados`.

### Licença (Português)

Distribuído sob a **Licença MIT** (veja [LICENSE](./LICENSE), com o texto oficial em inglês e tradução em português). Você é livre para usar, copiar, modificar e distribuir este software gratuitamente, mantendo o aviso de licença. O software é fornecido **"como está"**, sem garantias e sem responsabilidade dos autores por eventuais danos.

---

<a id="english"></a>
## 🇺🇸 English

A free, local, 100% offline desktop-style web app for converting documents (PDF, Word, Excel, PowerPoint, LibreOffice, CSV, HTML, Jupyter Notebooks, and more) into clean **Markdown (`.md`)** files — featuring **drag-and-drop** upload, automatic launch in a **new browser window**, live preview, and persistent local history so you can download your files whenever you want.

> [!NOTE]
> **Disclaimer:** This application, its user interface, packaging scripts, and documentation were built with **Antigravity** (Google DeepMind's agentic AI assistant). This project is open-source and free to use, provided **"AS IS"**, without warranty of any kind. The authors and maintainers assume no liability for any issues, data loss, or conversion outcomes. See [LICENSE](./LICENSE) for full terms.

### Key Features

- **Zero installation for end users:** simply download the standalone executable from the **Releases** tab and run it — no Python or dependencies required.
- **Dedicated new browser window:** launching the executable starts the local server and automatically opens the app in a fresh browser window.
- **100% local & private:** no file ever leaves your machine; all conversions happen offline on your own computer.
- **Drag & drop anywhere:** drop one or multiple documents at once anywhere on the window.
- **Download now or later:** converted `.md` files are saved locally in the app history until you choose to delete them.
- **Instant preview & one-click copy:** switch between rendered preview and raw Markdown, copy with one click, download individual `.md` files, or export selected/all files as a `.zip` bundle.
- **Optional image extraction:** extracts embedded images from PDF, DOCX, PPTX, and XLSX into a `.zip` package.
- **Dark & light themes:** quick toggle remembered across sessions.

### Supported Formats

| Category | Supported Extensions | Engine |
| :--- | :--- | :--- |
| **PDF & eBooks** | `.pdf`, `.epub`, `.xps`, `.fb2` | `pymupdf4llm` / PyMuPDF |
| **Microsoft Office (modern)** | `.docx`, `.xlsx`, `.xls`, `.pptx`, `.msg` | Microsoft `markitdown` |
| **LibreOffice / OpenDocument** | `.odt`, `.ods`, `.odp` | LibreOffice (if installed) or native Python fallback |
| **Legacy Office & RTF** | `.doc`, `.ppt`, `.rtf` | Headless LibreOffice (requires LibreOffice installed) |
| **Delimited & Structured Data** | `.csv`, `.tsv`, `.json`, `.yaml`, `.yml`, `.xml` | Native parser (auto-detects `,`, `;`, `tab` & UTF-8/Latin-1) |
| **Web, Notebooks & Plain Text** | `.html`, `.htm`, `.xhtml`, `.ipynb`, `.txt`, `.md`, `.rst`, `.tex`, `.eml`, `.log` | `markitdown` / native parser |

### Quick Start (Standalone Executable — No Installation Required)

Recommended for most users. **Python is not required.**

1. Open the **Releases** page of this GitHub repository.
2. Download the executable for your operating system:
   - **Linux:** `ConversorMD-linux`
   - **Windows:** `ConversorMD-windows.exe`
   - **macOS:** `ConversorMD-macos`
3. Run it:
   - **Linux:** mark it as executable once (right-click → *Properties* → *Allow executing file as program*, or run `chmod +x ConversorMD-linux`), then double-click it (or run `./ConversorMD-linux`).
   - **Windows:** double-click `ConversorMD-windows.exe` (if Windows SmartScreen warns about an unsigned executable, click *More info* → *Run anyway*).
   - **macOS:** run `chmod +x ConversorMD-macos` and open it (if Gatekeeper prompts, right-click → *Open*).
4. Wait ~2–5 seconds on first launch — the app will automatically open in a **new browser window** at `http://127.0.0.1:8765`.
5. Drag and drop your documents, preview the result, and download `.md` or `.zip` whenever you want.
6. When done, click **Encerrar app** (*Shutdown app*) in the top-right corner.

> **Where are converted files stored in executable mode?**
> - **Linux:** `~/.local/share/ConversorMD/convertidos`
> - **Windows:** `%LOCALAPPDATA%\ConversorMD\convertidos`
> - **macOS:** `~/Library/Application Support/ConversorMD/convertidos`

### Running from Source (Developers)

**Prerequisites:** Python 3.11+ (with `venv`). *(Optional)* LibreOffice for legacy `.doc`, `.ppt`, and `.rtf` files.

**Linux / macOS:**

```bash
git clone https://github.com/rdchiara/conversorMD-chia.git
cd conversorMD-chia
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python launcher.py
```

**Windows (PowerShell):**

```powershell
git clone https://github.com/rdchiara/conversorMD-chia.git
cd conversorMD-chia
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
python launcher.py
```

**Install Linux Desktop Shortcut:**

```bash
./instalar_atalho.sh
```

### Building the Standalone Executable

**Locally:**

```bash
# Linux / macOS:
./build_executavel.sh

# Or on any OS (with .venv activated):
pip install pyinstaller
pyinstaller --clean --noconfirm conversor_md.spec
```

**Automated Multi-OS Builds (GitHub Actions):**

This repository includes [`.github/workflows/build-executables.yml`](./.github/workflows/build-executables.yml). Push a `v*` tag to automatically build, smoke-test, and publish Linux, Windows (`.exe`), and macOS executables to GitHub **Releases**:

```bash
git tag v2.0.0
git push origin v2.0.0
```

### Browser Extension (Chrome, Edge & Firefox)

Install directly from your browser's official store:
- **Google Chrome / Microsoft Edge / Brave / Opera:** [Install from Chrome Web Store](https://chromewebstore.google.com/detail/aebfconboacoecgebmgphmiiikcdojbo)
- **Mozilla Firefox:** [Install from Firefox Add-ons](https://addons.mozilla.org/pt-BR/firefox/addon/conversor-de-docs-para-md/)

The [`extension/`](./extension) folder ships the **Manifest V3** (`v1.2.0`) extension source code:

- **100% offline in-browser (no companion app needed):** converts `PDF` (via Mozilla `pdfjs-dist`), `DOCX`, `XLSX`, `PPTX`, `ODT`, `ODS`, `ODP`, `CSV`, `TSV`, `HTML`, `IPYNB`, `JSON`, `XML`, and `TXT` locally inside your browser with zero external servers.
- **Persistent Side Panel / Sidebar:** stays docked next to your AI chat without closing when dragging or picking local files.
- **Direct `.md` file attachment + optional images:** click **Anexar `.md` no chat** to attach the converted `.md` file (and optionally extracted images) directly into **Google Gemini**, **Claude.ai**, or **ChatGPT**, or insert as text, copy, or download.
- **Privacy:** zero tracking, zero remote servers — see [PRIVACY.md](./PRIVACY.md).

**Build store-ready `.zip` packages (Chrome/Edge & Firefox):**

```bash
./build_extensao.sh
# Outputs dist/conversor-md-chrome-edge.zip and dist/conversor-md-firefox.zip
```

### MCP Server & Agent Plugins (Claude Desktop, Claude Code, Gemini CLI, Antigravity, Cursor & VS Code)

This repository includes a **Model Context Protocol (MCP)** server in [`mcp_server.py`](./mcp_server.py) (also bundled inside the standalone executable via `ConversorMD --mcp`), plus ready-to-use manifests in [`plugin/`](./plugin) (Antigravity) and [`gemini-extension.json`](./gemini-extension.json) (Gemini CLI).

**Using the standalone executable (no Python required):**

```json
{
  "mcpServers": {
    "conversor-md": {
      "command": "/PATH/TO/ConversorMD",
      "args": ["--mcp"]
    }
  }
}
```

**Or from source (`.venv`):** see [`examples/claude_desktop_config.json`](./examples/claude_desktop_config.json) and [`examples/mcp_source_config.json`](./examples/mcp_source_config.json).

Exposed MCP tools: `converter_documento`, `converter_pasta`, and `listar_formatos_suportados`.

### Project Structure

```text
conversorMD/
├── app.py                     # FastAPI server, REST API, local history & downloads
├── conversor.py               # Multi-format document-to-Markdown conversion engine
├── launcher.py                # Standalone entrypoint (single-instance + new browser window)
├── conversor_md.spec          # Cross-platform PyInstaller (--onefile) specification
├── build_executavel.sh        # One-command local Linux executable build script
├── iniciar.sh                 # Source-mode Linux launcher script
├── instalar_atalho.sh         # Creates Linux Desktop & Application Menu shortcuts
├── requirements.txt           # Python dependencies
├── assets/icon.svg            # Application icon
├── static/                    # 100% offline web interface (HTML, CSS, JS)
├── .github/workflows/         # GitHub Actions workflow for Linux, Windows & macOS builds
├── LICENSE                    # MIT License (English + Portuguese translation)
└── README.md                  # Bilingual documentation (PT-BR / EN)
```

### License

Distributed under the **MIT License** (see [LICENSE](./LICENSE)). You are free to use, copy, modify, merge, publish, distribute, and even use this software commercially at no cost, provided the license notice is preserved. The software is provided **"AS IS"**, without warranty of any kind and with no liability for the authors or copyright holders.
