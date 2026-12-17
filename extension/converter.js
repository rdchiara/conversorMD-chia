/**
 * Conversor nativo em JavaScript puro (100% offline, zero dependências externas)
 * para a extensão de navegador Conversor para Markdown.
 *
 * Suporta no navegador:
 * - Office moderno (.docx, .xlsx, .pptx) via leitor ZIP nativo (DecompressionStream) + DOMParser
 * - LibreOffice (.odt, .ods, .odp) via leitor ZIP + content.xml
 * - Planilhas de texto (.csv, .tsv) com detecção de separador
 * - Web, Notebooks e texto (.html, .htm, .ipynb, .json, .xml, .yaml, .yml, .txt, .md, .rst, .tex, .log)
 * - PDF simples (extração básica de texto) com indicação automática para o motor local em PDFs complexos
 */

// ---------------- Leitor ZIP nativo com proteção anti-Zip Bomb ----------------

const MAX_ZIP_ENTRADAS = 500;
const MAX_ZIP_ENTRADA_BYTES = 15 * 1024 * 1024; // 15 MB por arquivo interno
const MAX_ZIP_TOTAL_BYTES = 30 * 1024 * 1024;   // 30 MB descompactados no total

async function inflarDeflateRaw(bytesComprimidos, limiteBytes = MAX_ZIP_ENTRADA_BYTES) {
  const ds = new DecompressionStream("deflate-raw");
  const writer = ds.writable.getWriter();
  writer.write(bytesComprimidos);
  writer.close();

  const reader = ds.readable.getReader();
  const blocos = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limiteBytes) {
      await reader.cancel();
      throw new Error("Arquivo excede o limite de descompressão segura (possível Zip Bomb).");
    }
    blocos.push(value);
  }

  const resultado = new Uint8Array(total);
  let pos = 0;
  for (const b of blocos) {
    resultado.set(b, pos);
    pos += b.byteLength;
  }
  return resultado;
}

async function extrairEntradasZip(arrayBuffer) {
  if (arrayBuffer.byteLength > MAX_ZIP_TOTAL_BYTES) {
    throw new Error("Arquivo muito grande para o modo navegador (máximo 30 MB).");
  }
  const view = new DataView(arrayBuffer);
  const bytes = new Uint8Array(arrayBuffer);

  // Localiza assinatura End of Central Directory (0x06054b50) a partir do fim
  let eocdOffset = -1;
  const inicioBusca = Math.max(0, bytes.length - 65557);
  for (let i = bytes.length - 22; i >= inicioBusca; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    throw new Error("Arquivo ZIP/Office inválido ou corrompido.");
  }

  const totalEntradas = view.getUint16(eocdOffset + 10, true);
  if (totalEntradas > MAX_ZIP_ENTRADAS) {
    throw new Error("Arquivo possui entradas internas demais para conversão segura no navegador.");
  }

  let cdOffset = view.getUint32(eocdOffset + 16, true);
  const decodificador = new TextDecoder("utf-8");
  const arquivos = new Map();
  let totalDescompactado = 0;

  for (let i = 0; i < totalEntradas; i++) {
    if (cdOffset + 46 > bytes.length || view.getUint32(cdOffset, true) !== 0x02014b50) break;
    const metodo = view.getUint16(cdOffset + 10, true);
    const tamComprimido = view.getUint32(cdOffset + 20, true);
    const tamDescompactado = view.getUint32(cdOffset + 24, true);
    const tamNome = view.getUint16(cdOffset + 28, true);
    const tamExtra = view.getUint16(cdOffset + 30, true);
    const tamComentario = view.getUint16(cdOffset + 32, true);
    const localHeaderOffset = view.getUint32(cdOffset + 42, true);

    if (cdOffset + 46 + tamNome > bytes.length) break;
    const nome = decodificador.decode(bytes.subarray(cdOffset + 46, cdOffset + 46 + tamNome));
    cdOffset += 46 + tamNome + tamExtra + tamComentario;

    if (nome.endsWith("/") || nome.includes("..")) continue;
    if (tamDescompactado > MAX_ZIP_ENTRADA_BYTES) {
      throw new Error("Entrada interna do documento excede o limite de segurança.");
    }

    // Lê cabeçalho local validando limites de buffer
    if (localHeaderOffset + 30 > bytes.length) continue;
    const lTamNome = view.getUint16(localHeaderOffset + 26, true);
    const lTamExtra = view.getUint16(localHeaderOffset + 28, true);
    const dataInicio = localHeaderOffset + 30 + lTamNome + lTamExtra;
    if (dataInicio + tamComprimido > bytes.length) continue;
    const fatia = bytes.subarray(dataInicio, dataInicio + tamComprimido);

    let conteudo = null;
    if (metodo === 0) {
      conteudo = fatia;
    } else if (metodo === 8) {
      conteudo = await inflarDeflateRaw(fatia, MAX_ZIP_ENTRADA_BYTES);
    }

    if (conteudo) {
      totalDescompactado += conteudo.byteLength;
      if (totalDescompactado > MAX_ZIP_TOTAL_BYTES) {
        throw new Error("Documento excede o limite total de descompressão segura.");
      }
      arquivos.set(nome, conteudo);
    }
  }

  return arquivos;
}

function bytesParaTexto(u8) {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(u8);
  } catch {
    return new TextDecoder("windows-1252").decode(u8);
  }
}

function limparMarkdown(texto) {
  return (
    texto
      .replace(/\r\n/g, "\n")
      .replace(/\r/g, "\n")
      .split("\n")
      .map((l) => l.trimEnd())
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim() + "\n"
  );
}

function escaparCelula(s) {
  return String(s || "").replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim();
}

function montarTabelaMd(linhas) {
  if (!linhas.length) return "";
  const cols = Math.max(...linhas.map((l) => l.length));
  if (cols === 0) return "";
  const norm = linhas.map((l) => {
    const copia = l.map(escaparCelula);
    while (copia.length < cols) copia.push("");
    return copia;
  });
  const saida = [
    "| " + norm[0].join(" | ") + " |",
    "| " + Array(cols).fill("---").join(" | ") + " |",
  ];
  for (let i = 1; i < norm.length; i++) {
    saida.push("| " + norm[i].join(" | ") + " |");
  }
  return saida.join("\n");
}

// ---------------- Conversores específicos no navegador ----------------

async function converterDocxJs(arrayBuffer) {
  const entradas = await extrairEntradasZip(arrayBuffer);
  const xmlBytes = entradas.get("word/document.xml");
  if (!xmlBytes) throw new Error("word/document.xml não encontrado no DOCX.");

  const doc = new DOMParser().parseFromString(bytesParaTexto(xmlBytes), "application/xml");
  const body = doc.getElementsByTagNameNS("*", "body")[0];
  if (!body) return "";

  const blocos = [];
  for (const filho of Array.from(body.childNodes)) {
    if (filho.nodeType !== 1) continue;
    const tag = filho.localName;

    if (tag === "p") {
      const pStyle = filho.getElementsByTagNameNS("*", "pStyle")[0];
      const estilo = (pStyle?.getAttribute("w:val") || pStyle?.getAttribute("val") || "").toLowerCase();
      const temNum = filho.getElementsByTagNameNS("*", "numPr").length > 0;

      const partes = [];
      for (const run of Array.from(filho.getElementsByTagNameNS("*", "r"))) {
        const textos = Array.from(run.getElementsByTagNameNS("*", "t")).map((t) => t.textContent || "");
        let txt = textos.join("");
        if (!txt) continue;
        const rPr = run.getElementsByTagNameNS("*", "rPr")[0];
        const negrito = rPr && rPr.getElementsByTagNameNS("*", "b").length > 0;
        const italico = rPr && rPr.getElementsByTagNameNS("*", "i").length > 0;
        if (negrito && italico) txt = `***${txt}***`;
        else if (negrito) txt = `**${txt}**`;
        else if (italico) txt = `*${txt}*`;
        partes.push(txt);
      }

      const linha = partes.join("").trim();
      if (!linha) continue;

      const mHeading = estilo.match(/^(?:heading|título|titulo)\s*(\d)$/);
      if (mHeading) {
        const nivel = Math.min(6, Math.max(1, Number(mHeading[1])));
        blocos.push(`${"#".repeat(nivel)} ${linha.replace(/\*\*/g, "")}`);
      } else if (estilo === "title") {
        blocos.push(`# ${linha.replace(/\*\*/g, "")}`);
      } else if (temNum) {
        blocos.push(`- ${linha}`);
      } else {
        blocos.push(linha);
      }
    } else if (tag === "tbl") {
      const linhasTabela = [];
      for (const tr of Array.from(filho.getElementsByTagNameNS("*", "tr"))) {
        const celulas = [];
        for (const tc of Array.from(tr.getElementsByTagNameNS("*", "tc"))) {
          const textos = Array.from(tc.getElementsByTagNameNS("*", "t")).map((t) => t.textContent || "");
          celulas.push(textos.join(" ").trim());
        }
        if (celulas.some(Boolean)) linhasTabela.push(celulas);
      }
      if (linhasTabela.length) blocos.push(montarTabelaMd(linhasTabela));
    }
  }

  return blocos.join("\n\n");
}

function colunaExcelParaIndice(ref) {
  const letras = (ref || "").replace(/[0-9]/g, "").toUpperCase();
  let idx = 0;
  for (let i = 0; i < letras.length; i++) {
    idx = idx * 26 + (letras.charCodeAt(i) - 64);
  }
  return Math.max(0, idx - 1);
}

async function converterXlsxJs(arrayBuffer) {
  const entradas = await extrairEntradasZip(arrayBuffer);

  // Strings compartilhadas
  const sharedStrings = [];
  const ssBytes = entradas.get("xl/sharedStrings.xml");
  if (ssBytes) {
    const ssDoc = new DOMParser().parseFromString(bytesParaTexto(ssBytes), "application/xml");
    for (const si of Array.from(ssDoc.getElementsByTagNameNS("*", "si"))) {
      const texto = Array.from(si.getElementsByTagNameNS("*", "t"))
        .map((t) => t.textContent || "")
        .join("");
      sharedStrings.push(texto);
    }
  }

  // Nomes das abas via workbook.xml
  const nomesAbas = [];
  const wbBytes = entradas.get("xl/workbook.xml");
  if (wbBytes) {
    const wbDoc = new DOMParser().parseFromString(bytesParaTexto(wbBytes), "application/xml");
    for (const sheet of Array.from(wbDoc.getElementsByTagNameNS("*", "sheet"))) {
      nomesAbas.push(sheet.getAttribute("name") || `Aba ${nomesAbas.length + 1}`);
    }
  }

  const folhas = Array.from(entradas.keys())
    .filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k))
    .sort((a, b) => {
      const na = Number(a.match(/(\d+)/)[1]);
      const nb = Number(b.match(/(\d+)/)[1]);
      return na - nb;
    });

  const secoes = [];
  folhas.forEach((caminho, idx) => {
    const wsDoc = new DOMParser().parseFromString(bytesParaTexto(entradas.get(caminho)), "application/xml");
    const linhas = [];
    for (const row of Array.from(wsDoc.getElementsByTagNameNS("*", "row"))) {
      const linha = [];
      for (const c of Array.from(row.getElementsByTagNameNS("*", "c"))) {
        const ref = c.getAttribute("r") || "";
        const colIdx = ref ? colunaExcelParaIndice(ref) : linha.length;
        const tipo = c.getAttribute("t") || "";
        let valor = "";
        if (tipo === "s") {
          const v = c.getElementsByTagNameNS("*", "v")[0]?.textContent;
          valor = sharedStrings[Number(v)] ?? "";
        } else if (tipo === "inlineStr") {
          valor = Array.from(c.getElementsByTagNameNS("*", "t"))
            .map((t) => t.textContent || "")
            .join("");
        } else {
          valor = c.getElementsByTagNameNS("*", "v")[0]?.textContent || "";
        }
        while (linha.length < colIdx) linha.push("");
        linha[colIdx] = valor;
      }
      if (linha.some((v) => String(v || "").trim() !== "")) linhas.push(linha);
    }

    const tituloAba = nomesAbas[idx] || `Aba ${idx + 1}`;
    if (linhas.length) {
      secoes.push(`## ${tituloAba}\n\n${montarTabelaMd(linhas)}`);
    }
  });

  return { markdown: secoes.join("\n\n"), qtd: folhas.length, unidade: folhas.length === 1 ? "aba" : "abas" };
}

async function converterPptxJs(arrayBuffer, quebraSlide = false) {
  const entradas = await extrairEntradasZip(arrayBuffer);
  const slides = Array.from(entradas.keys())
    .filter((k) => /^ppt\/slides\/slide\d+\.xml$/i.test(k))
    .sort((a, b) => Number(a.match(/(\d+)/)[1]) - Number(b.match(/(\d+)/)[1]));

  const partes = [];
  slides.forEach((caminho, idx) => {
    const doc = new DOMParser().parseFromString(bytesParaTexto(entradas.get(caminho)), "application/xml");
    const paragrafos = [];
    for (const p of Array.from(doc.getElementsByTagNameNS("*", "p"))) {
      const txt = Array.from(p.getElementsByTagNameNS("*", "t"))
        .map((t) => t.textContent || "")
        .join("")
        .trim();
      if (txt) paragrafos.push(txt);
    }
    if (paragrafos.length) {
      const titulo = paragrafos[0];
      const corpo = paragrafos.slice(1).map((l) => `- ${l}`).join("\n");
      partes.push(`## Slide ${idx + 1}: ${titulo}${corpo ? "\n\n" + corpo : ""}`);
    }
  });

  const sep = quebraSlide ? "\n\n---\n\n" : "\n\n";
  return { markdown: partes.join(sep), qtd: slides.length, unidade: slides.length === 1 ? "slide" : "slides" };
}

async function converterOdfJs(arrayBuffer, ext) {
  const entradas = await extrairEntradasZip(arrayBuffer);
  const xmlBytes = entradas.get("content.xml");
  if (!xmlBytes) throw new Error("content.xml não encontrado no arquivo OpenDocument.");

  const doc = new DOMParser().parseFromString(bytesParaTexto(xmlBytes), "application/xml");

  if (ext === ".ods") {
    const secoes = [];
    const tabelas = Array.from(doc.getElementsByTagNameNS("*", "table"));
    tabelas.forEach((tbl, idx) => {
      const nome = tbl.getAttribute("table:name") || `Aba ${idx + 1}`;
      const linhas = [];
      for (const tr of Array.from(tbl.getElementsByTagNameNS("*", "table-row"))) {
        const celulas = [];
        for (const tc of Array.from(tr.getElementsByTagNameNS("*", "table-cell"))) {
          const repeticao = Math.min(50, Number(tc.getAttribute("table:number-columns-repeated") || "1"));
          const texto = (tc.textContent || "").trim();
          for (let r = 0; r < repeticao; r++) celulas.push(texto);
        }
        while (celulas.length && celulas[celulas.length - 1] === "") celulas.pop();
        if (celulas.some(Boolean)) linhas.push(celulas);
      }
      if (linhas.length) secoes.push(`## ${nome}\n\n${montarTabelaMd(linhas)}`);
    });
    return { markdown: secoes.join("\n\n"), qtd: tabelas.length, unidade: "abas" };
  }

  const blocos = [];
  const nos = doc.getElementsByTagNameNS("*", "*");
  for (const no of Array.from(nos)) {
    if (no.localName === "h") {
      const nivel = Math.min(6, Math.max(1, Number(no.getAttribute("text:outline-level") || "2")));
      const txt = (no.textContent || "").trim();
      if (txt) blocos.push(`${"#".repeat(nivel)} ${txt}`);
    } else if (no.localName === "p") {
      const txt = (no.textContent || "").trim();
      if (txt) blocos.push(txt);
    }
  }
  return { markdown: blocos.join("\n\n"), qtd: 0, unidade: "" };
}

function parseCsvLinha(linha, delim) {
  const res = [];
  let atual = "";
  let emAspas = false;
  for (let i = 0; i < linha.length; i++) {
    const ch = linha[i];
    if (ch === '"') {
      if (emAspas && linha[i + 1] === '"') {
        atual += '"';
        i++;
      } else {
        emAspas = !emAspas;
      }
    } else if (ch === delim && !emAspas) {
      res.push(atual);
      atual = "";
    } else {
      atual += ch;
    }
  }
  res.push(atual);
  return res;
}

function converterCsvJs(texto, nomeBase, ext) {
  const linhasRaw = texto.replace(/\r\n/g, "\n").split("\n").filter((l) => l.trim() !== "");
  if (!linhasRaw.length) return { markdown: "", qtd: 0, unidade: "linhas" };
  const amostra = linhasRaw.slice(0, 10).join("\n");
  const delim = ext === ".tsv" ? "\t" : amostra.split(";").length > amostra.split(",").length ? ";" : ",";
  const matriz = linhasRaw.map((l) => parseCsvLinha(l, delim));
  return {
    markdown: `# ${nomeBase}\n\n${montarTabelaMd(matriz)}`,
    qtd: matriz.length,
    unidade: "linhas",
  };
}

function converterHtmlJs(texto) {
  const doc = new DOMParser().parseFromString(texto, "text/html");
  doc.querySelectorAll("script, style, noscript").forEach((n) => n.remove());

  function percorrer(no) {
    if (no.nodeType === 3) return no.textContent || "";
    if (no.nodeType !== 1) return "";
    const tag = no.tagName.toLowerCase();
    const filhos = Array.from(no.childNodes).map(percorrer).join("");

    if (/^h[1-6]$/.test(tag)) return `\n\n${"#".repeat(Number(tag[1]))} ${filhos.trim()}\n\n`;
    if (tag === "p" || tag === "div" || tag === "section") return `\n\n${filhos.trim()}\n\n`;
    if (tag === "br") return "\n";
    if (tag === "strong" || tag === "b") return `**${filhos.trim()}**`;
    if (tag === "em" || tag === "i") return `*${filhos.trim()}*`;
    if (tag === "code") return `\`${filhos}\``;
    if (tag === "pre") return `\n\n\`\`\`\n${no.textContent.trim()}\n\`\`\`\n\n`;
    if (tag === "a") {
      const href = no.getAttribute("href");
      return href ? `[${filhos.trim()}](${href})` : filhos;
    }
    if (tag === "li") return `- ${filhos.trim()}\n`;
    if (tag === "ul" || tag === "ol") return `\n\n${filhos}\n\n`;
    if (tag === "table") {
      const linhas = Array.from(no.querySelectorAll("tr")).map((tr) =>
        Array.from(tr.querySelectorAll("th, td")).map((td) => td.textContent.trim())
      );
      return `\n\n${montarTabelaMd(linhas)}\n\n`;
    }
    return filhos;
  }

  return percorrer(doc.body || doc.documentElement);
}

function converterIpynbJs(texto) {
  const dados = JSON.parse(texto);
  const celulas = dados.cells || [];
  const lang = dados?.metadata?.kernelspec?.language || "python";
  const partes = [];
  for (const c of celulas) {
    const fonte = (Array.isArray(c.source) ? c.source.join("") : String(c.source || "")).trim();
    if (!fonte) continue;
    if (c.cell_type === "markdown") partes.push(fonte);
    else if (c.cell_type === "code") partes.push(`\`\`\`${lang}\n${fonte}\n\`\`\``);
    else partes.push(`\`\`\`text\n${fonte}\n\`\`\``);
  }
  return { markdown: partes.join("\n\n"), qtd: celulas.length, unidade: "células" };
}

/**
 * Converte um objeto File diretamente no navegador (sem servidor local).
 */
async function converterNoNavegador(file, opcoes = {}) {
  const inicio = performance.now();
  const nome = file.name || "documento";
  const idx = nome.lastIndexOf(".");
  const ext = idx >= 0 ? nome.slice(idx).toLowerCase() : "";
  const nomeBase = idx >= 0 ? nome.slice(0, idx) : nome;

  let markdown = "";
  let qtd = 0;
  let unidade = "";

  if (ext === ".docx") {
    markdown = await converterDocxJs(await file.arrayBuffer());
  } else if (ext === ".xlsx") {
    const res = await converterXlsxJs(await file.arrayBuffer());
    markdown = res.markdown;
    qtd = res.qtd;
    unidade = res.unidade;
  } else if (ext === ".pptx") {
    const res = await converterPptxJs(await file.arrayBuffer(), Boolean(opcoes.incluirQuebraPagina));
    markdown = res.markdown;
    qtd = res.qtd;
    unidade = res.unidade;
  } else if (ext === ".odt" || ext === ".ods" || ext === ".odp") {
    const res = await converterOdfJs(await file.arrayBuffer(), ext);
    markdown = res.markdown;
    qtd = res.qtd;
    unidade = res.unidade;
  } else if (ext === ".csv" || ext === ".tsv") {
    const texto = bytesParaTexto(new Uint8Array(await file.arrayBuffer()));
    const res = converterCsvJs(texto, nomeBase, ext);
    markdown = res.markdown;
    qtd = res.qtd;
    unidade = res.unidade;
  } else if (ext === ".html" || ext === ".htm" || ext === ".xhtml") {
    const texto = bytesParaTexto(new Uint8Array(await file.arrayBuffer()));
    markdown = converterHtmlJs(texto);
  } else if (ext === ".ipynb") {
    const texto = bytesParaTexto(new Uint8Array(await file.arrayBuffer()));
    const res = converterIpynbJs(texto);
    markdown = res.markdown;
    qtd = res.qtd;
    unidade = res.unidade;
  } else if ([".txt", ".md", ".markdown", ".rst", ".log", ".json", ".yaml", ".yml", ".xml", ".tex"].includes(ext)) {
    const texto = bytesParaTexto(new Uint8Array(await file.arrayBuffer()));
    qtd = texto.split(/\r?\n/).length;
    unidade = "linhas";
    if ([".txt", ".md", ".markdown", ".rst"].includes(ext)) {
      markdown = texto;
    } else {
      const lang = ext.slice(1);
      markdown = `# ${nomeBase}\n\n\`\`\`${lang}\n${texto.trim()}\n\`\`\``;
    }
  } else if (ext === ".pdf") {
    throw new Error(
      "Para converter PDF com alta fidelidade, abra o aplicativo ConversorMD local (ou use DOCX, XLSX, PPTX, ODT, CSV, HTML e TXT direto no navegador)."
    );
  } else {
    throw new Error(
      `O formato "${ext || "desconhecido"}" requer o aplicativo ConversorMD local aberto em segundo plano.`
    );
  }

  if (opcoes.limparTexto !== false) {
    markdown = limparMarkdown(markdown);
  }

  const numPalavras = markdown.trim() ? markdown.trim().split(/\s+/).length : 0;
  const tempo = Number(((performance.now() - inicio) / 1000).toFixed(2));

  return {
    nome_md: `${nomeBase}.md`,
    tipo_documento: ext.slice(1).toUpperCase() || "DOC",
    num_paginas: qtd,
    rotulo_unidade: unidade,
    num_palavras: numPalavras,
    tempo_segundos: tempo,
    markdown,
    motor: "navegador",
  };
}
