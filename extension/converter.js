/**
 * Conversor nativo em JavaScript 100% offline para a extensão de navegador.
 *
 * Suporta diretamente no navegador (sem nenhum aplicativo externo):
 * - PDF (.pdf) via Mozilla PDF.js (vendor/pdf.min.mjs) com detecção de títulos e parágrafos
 * - Office moderno (.docx, .xlsx, .pptx) via leitor ZIP nativo (DecompressionStream) + DOMParser
 * - LibreOffice (.odt, .ods, .odp) via leitor ZIP + content.xml
 * - Planilhas de texto (.csv, .tsv) com detecção de separador
 * - Web, Notebooks e texto (.html, .htm, .ipynb, .json, .xml, .yaml, .yml, .txt, .md, .rst, .tex, .log)
 */

// ---------------- Conversor PDF offline via Mozilla PDF.js ----------------

let _pdfjsCache = null;

async function carregarPdfJs() {
  if (_pdfjsCache) return _pdfjsCache;
  const pdfjs = await import("./vendor/pdf.min.mjs");
  const runtime = (typeof browser !== "undefined" ? browser : chrome).runtime;
  pdfjs.GlobalWorkerOptions.workerSrc = runtime.getURL("vendor/pdf.worker.min.mjs");
  _pdfjsCache = pdfjs;
  return pdfjs;
}

const MAX_IMAGENS_EXTRACAO = 20;

function mimePorExtensaoImagem(nome) {
  const baixo = nome.toLowerCase();
  if (baixo.endsWith(".png")) return "image/png";
  if (baixo.endsWith(".jpg") || baixo.endsWith(".jpeg")) return "image/jpeg";
  if (baixo.endsWith(".webp")) return "image/webp";
  if (baixo.endsWith(".gif")) return "image/gif";
  return null;
}

function extrairImagensDeZip(entradas, prefixos) {
  const imagens = [];
  for (const [caminho, bytes] of entradas.entries()) {
    if (imagens.length >= MAX_IMAGENS_EXTRACAO) break;
    if (!prefixos.some((pref) => caminho.startsWith(pref))) continue;
    const nome = caminho.split("/").pop();
    if (!nome) continue;
    const mime = mimePorExtensaoImagem(nome);
    if (!mime) continue;
    imagens.push({ nome, mime, bytes });
  }
  return imagens;
}

async function objetoImagemPdfParaPngBytes(imgObj) {
  if (!imgObj || !imgObj.width || !imgObj.height || !imgObj.data) return null;
  // Ignora ícones/linhas minúsculas decorativas do layout do PDF
  if (imgObj.width < 48 || imgObj.height < 48) return null;

  const canvas = document.createElement("canvas");
  canvas.width = imgObj.width;
  canvas.height = imgObj.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  const totalPixels = imgObj.width * imgObj.height;
  const rgba = new Uint8ClampedArray(totalPixels * 4);
  const src = imgObj.data;

  if (src.length === totalPixels * 4) {
    rgba.set(src);
  } else if (src.length === totalPixels * 3) {
    for (let s = 0, d = 0; s < src.length; s += 3, d += 4) {
      rgba[d] = src[s];
      rgba[d + 1] = src[s + 1];
      rgba[d + 2] = src[s + 2];
      rgba[d + 3] = 255;
    }
  } else if (src.length === totalPixels) {
    for (let s = 0, d = 0; s < src.length; s++, d += 4) {
      rgba[d] = src[s];
      rgba[d + 1] = src[s];
      rgba[d + 2] = src[s];
      rgba[d + 3] = 255;
    }
  } else {
    return null;
  }

  ctx.putImageData(new ImageData(rgba, imgObj.width, imgObj.height), 0, 0);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) return null;
  return new Uint8Array(await blob.arrayBuffer());
}

async function extrairImagensPaginaPdf(pdfjs, pagina, numPag, limiteRestante) {
  const imagens = [];
  if (limiteRestante <= 0) return imagens;

  const opList = await pagina.getOperatorList();
  const OPS = pdfjs.OPS || {};
  const vistos = new Set();

  for (let i = 0; i < opList.fnArray.length && imagens.length < limiteRestante; i++) {
    const fn = opList.fnArray[i];
    if (fn === OPS.paintImageXObject || fn === OPS.paintJpegXObject) {
      const nomeObj = opList.argsArray[i]?.[0];
      if (!nomeObj || vistos.has(nomeObj)) continue;
      vistos.add(nomeObj);
      try {
        const imgObj = await new Promise((resolve) => {
          const timer = setTimeout(() => resolve(null), 1500);
          const pool = String(nomeObj).startsWith("g_") ? pagina.commonObjs : pagina.objs;
          pool.get(nomeObj, (obj) => {
            clearTimeout(timer);
            resolve(obj);
          });
        });
        const pngBytes = await objetoImagemPdfParaPngBytes(imgObj);
        if (pngBytes) {
          imagens.push({
            nome: `pagina_${numPag}_img_${imagens.length + 1}.png`,
            mime: "image/png",
            bytes: pngBytes,
          });
        }
      } catch {
        // Ignora imagem individual ilegível sem interromper o PDF
      }
    } else if (fn === OPS.paintInlineImageXObject) {
      try {
        const imgObj = opList.argsArray[i]?.[0];
        const pngBytes = await objetoImagemPdfParaPngBytes(imgObj);
        if (pngBytes) {
          imagens.push({
            nome: `pagina_${numPag}_img_${imagens.length + 1}.png`,
            mime: "image/png",
            bytes: pngBytes,
          });
        }
      } catch {
        // Ignora imagem inline ilegível
      }
    }
  }
  return imagens;
}

async function converterPdfJs(arrayBuffer, incluirQuebraPagina = false, extrairImagens = false) {
  const pdfjs = await carregarPdfJs();
  const tarefa = pdfjs.getDocument({
    data: new Uint8Array(arrayBuffer),
    isEvalSupported: false,
    useSystemFonts: true,
  });
  const pdf = await tarefa.promise;
  const totalPaginas = pdf.numPages;

  // Extrai linhas estruturadas de todas as páginas e coleta tamanhos de fonte para inferir títulos
  const paginasLinhas = [];
  const tamanhosFonte = [];
  const imagensExtraidas = [];

  for (let numPag = 1; numPag <= totalPaginas; numPag++) {
    const pagina = await pdf.getPage(numPag);
    const conteudo = await pagina.getTextContent();

    if (extrairImagens && imagensExtraidas.length < MAX_IMAGENS_EXTRACAO) {
      const imgsPag = await extrairImagensPaginaPdf(
        pdfjs,
        pagina,
        numPag,
        MAX_IMAGENS_EXTRACAO - imagensExtraidas.length
      );
      imagensExtraidas.push(...imgsPag);
    }

    const itens = [];
    for (const item of conteudo.items) {
      if (!item || typeof item.str !== "string") continue;
      const texto = item.str.replace(/\u00a0/g, " ");
      if (!texto.trim()) continue;
      const t = item.transform || [12, 0, 0, 12, 0, 0];
      const fontSize = Math.hypot(t[0], t[1]) || Math.abs(t[3]) || 12;
      const x = t[4] || 0;
      const y = t[5] || 0;
      const largura = item.width || 0;
      itens.push({ texto, x, y, largura, fontSize });
      if (texto.trim().length >= 3) {
        tamanhosFonte.push(Math.round(fontSize * 2) / 2);
      }
    }

    // Ordena de cima para baixo (Y decrescente no sistema de coordenadas PDF) e esquerda para direita
    itens.sort((a, b) => {
      const tol = Math.max(2, Math.min(a.fontSize, b.fontSize) * 0.45);
      if (Math.abs(a.y - b.y) > tol) return b.y - a.y;
      return a.x - b.x;
    });

    // Agrupa itens na mesma linha visual
    const linhas = [];
    for (const it of itens) {
      const ultima = linhas[linhas.length - 1];
      const tol = Math.max(2.5, it.fontSize * 0.48);
      if (ultima && Math.abs(ultima.y - it.y) <= tol) {
        ultima.itens.push(it);
        ultima.fontSizeMax = Math.max(ultima.fontSizeMax, it.fontSize);
      } else {
        linhas.push({ y: it.y, fontSizeMax: it.fontSize, itens: [it] });
      }
    }

    const linhasTexto = [];
    for (const linha of linhas) {
      linha.itens.sort((a, b) => a.x - b.x);
      let textoLinha = "";
      let fimAnterior = null;
      for (const it of linha.itens) {
        if (fimAnterior !== null) {
          const espaco = it.x - fimAnterior;
          if (espaco > it.fontSize * 0.18 && !textoLinha.endsWith(" ") && !it.texto.startsWith(" ")) {
            textoLinha += " ";
          }
        }
        textoLinha += it.texto;
        fimAnterior = it.x + it.largura;
      }
      const limpo = textoLinha.replace(/\s+/g, " ").trim();
      if (limpo) {
        linhasTexto.push({ y: linha.y, fontSize: linha.fontSizeMax, texto: limpo });
      }
    }

    paginasLinhas.push(linhasTexto);
  }

  // Calcula tamanho mediano de fonte do corpo do texto
  let fonteCorpo = 12;
  if (tamanhosFonte.length > 0) {
    tamanhosFonte.sort((a, b) => a - b);
    fonteCorpo = tamanhosFonte[Math.floor(tamanhosFonte.length / 2)];
  }

  const paginasMd = [];
  for (let pIdx = 0; pIdx < paginasLinhas.length; pIdx++) {
    const linhas = paginasLinhas[pIdx];
    const blocos = [];
    let paragrafoAtual = [];
    let yAnterior = null;
    let fonteAnterior = fonteCorpo;

    const descarregarParagrafo = () => {
      if (!paragrafoAtual.length) return;
      // Junta hifenizações no fim da linha (ex: "configu-\nração" -> "configuração")
      let combinado = paragrafoAtual[0];
      for (let i = 1; i < paragrafoAtual.length; i++) {
        if (/[A-Za-zÀ-ÿ]-$/.test(combinado) && /^[a-zà-ÿ]/.test(paragrafoAtual[i])) {
          combinado = combinado.slice(0, -1) + paragrafoAtual[i];
        } else {
          combinado += " " + paragrafoAtual[i];
        }
      }
      blocos.push(combinado);
      paragrafoAtual = [];
    };

    for (const linha of linhas) {
      const ratio = linha.fontSize / (fonteCorpo || 12);
      const ehTituloCurto = linha.texto.length <= 140 && !/[.;,]$/.test(linha.texto);

      if (ratio >= 1.55 && ehTituloCurto) {
        descarregarParagrafo();
        blocos.push(`# ${linha.texto}`);
      } else if (ratio >= 1.28 && ehTituloCurto) {
        descarregarParagrafo();
        blocos.push(`## ${linha.texto}`);
      } else if (ratio >= 1.14 && ehTituloCurto && linha.texto.length <= 90) {
        descarregarParagrafo();
        blocos.push(`### ${linha.texto}`);
      } else if (/^[•●▪▫–—-]\s+/.test(linha.texto)) {
        descarregarParagrafo();
        blocos.push("- " + linha.texto.replace(/^[•●▪▫–—-]\s+/, ""));
      } else {
        // Quebra parágrafo se o espaçamento vertical for bem maior que o normal da linha
        if (yAnterior !== null && Math.abs(yAnterior - linha.y) > fonteAnterior * 1.65) {
          descarregarParagrafo();
        }
        paragrafoAtual.push(linha.texto);
      }

      yAnterior = linha.y;
      fonteAnterior = linha.fontSize;
    }
    descarregarParagrafo();

    const corpoPagina = blocos.join("\n\n").trim();
    if (corpoPagina) {
      if (incluirQuebraPagina) {
        paginasMd.push(`<!-- Página ${pIdx + 1} -->\n\n${corpoPagina}`);
      } else {
        paginasMd.push(corpoPagina);
      }
    }
  }

  await pdf.destroy();

  const markdown = incluirQuebraPagina ? paginasMd.join("\n\n---\n\n") : paginasMd.join("\n\n");
  if (!markdown.trim()) {
    throw new Error(
      "Este PDF parece ser composto apenas por imagens escaneadas (sem camada de texto selecionável)."
    );
  }
  return {
    markdown,
    qtd: totalPaginas,
    unidade: totalPaginas === 1 ? "pág." : "págs.",
    imagens: imagensExtraidas,
  };
}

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

async function converterDocxJs(arrayBuffer, extrairImagens = false) {
  const entradas = await extrairEntradasZip(arrayBuffer);
  const xmlBytes = entradas.get("word/document.xml");
  if (!xmlBytes) throw new Error("word/document.xml não encontrado no DOCX.");
  const imagens = extrairImagens ? extrairImagensDeZip(entradas, ["word/media/"]) : [];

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

  return { markdown: blocos.join("\n\n"), imagens };
}

function colunaExcelParaIndice(ref) {
  const letras = (ref || "").replace(/[0-9]/g, "").toUpperCase();
  let idx = 0;
  for (let i = 0; i < letras.length; i++) {
    idx = idx * 26 + (letras.charCodeAt(i) - 64);
  }
  return Math.max(0, idx - 1);
}

async function converterXlsxJs(arrayBuffer, extrairImagens = false) {
  const entradas = await extrairEntradasZip(arrayBuffer);
  const imagens = extrairImagens ? extrairImagensDeZip(entradas, ["xl/media/"]) : [];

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

  return {
    markdown: secoes.join("\n\n"),
    qtd: folhas.length,
    unidade: folhas.length === 1 ? "aba" : "abas",
    imagens,
  };
}

async function converterPptxJs(arrayBuffer, quebraSlide = false, extrairImagens = false) {
  const entradas = await extrairEntradasZip(arrayBuffer);
  const imagens = extrairImagens ? extrairImagensDeZip(entradas, ["ppt/media/"]) : [];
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
  return {
    markdown: partes.join(sep),
    qtd: slides.length,
    unidade: slides.length === 1 ? "slide" : "slides",
    imagens,
  };
}

async function converterOdfJs(arrayBuffer, ext, extrairImagens = false) {
  const entradas = await extrairEntradasZip(arrayBuffer);
  const xmlBytes = entradas.get("content.xml");
  if (!xmlBytes) throw new Error("content.xml não encontrado no arquivo OpenDocument.");
  const imagens = extrairImagens ? extrairImagensDeZip(entradas, ["Pictures/"]) : [];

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
    return { markdown: secoes.join("\n\n"), qtd: tabelas.length, unidade: "abas", imagens };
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
  return { markdown: blocos.join("\n\n"), qtd: 0, unidade: "", imagens };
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
 * Converte um objeto File diretamente no navegador (100% offline, sem servidor local).
 */
export async function converterNoNavegador(file, opcoes = {}) {
  const inicio = performance.now();
  const nome = file.name || "documento";
  const idx = nome.lastIndexOf(".");
  const ext = idx >= 0 ? nome.slice(idx).toLowerCase() : "";
  const nomeBase = idx >= 0 ? nome.slice(0, idx) : nome;

  let markdown = "";
  let qtd = 0;
  let unidade = "";
  let imagens = [];
  const querImagens = Boolean(opcoes.extrairImagens);

  if (ext === ".pdf") {
    const res = await converterPdfJs(
      await file.arrayBuffer(),
      Boolean(opcoes.incluirQuebraPagina),
      querImagens
    );
    markdown = res.markdown;
    qtd = res.qtd;
    unidade = res.unidade;
    imagens = res.imagens || [];
  } else if (ext === ".docx") {
    const res = await converterDocxJs(await file.arrayBuffer(), querImagens);
    markdown = res.markdown;
    imagens = res.imagens || [];
  } else if (ext === ".xlsx") {
    const res = await converterXlsxJs(await file.arrayBuffer(), querImagens);
    markdown = res.markdown;
    qtd = res.qtd;
    unidade = res.unidade;
    imagens = res.imagens || [];
  } else if (ext === ".pptx") {
    const res = await converterPptxJs(
      await file.arrayBuffer(),
      Boolean(opcoes.incluirQuebraPagina),
      querImagens
    );
    markdown = res.markdown;
    qtd = res.qtd;
    unidade = res.unidade;
    imagens = res.imagens || [];
  } else if (ext === ".odt" || ext === ".ods" || ext === ".odp") {
    const res = await converterOdfJs(await file.arrayBuffer(), ext, querImagens);
    markdown = res.markdown;
    qtd = res.qtd;
    unidade = res.unidade;
    imagens = res.imagens || [];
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
  } else {
    throw new Error(
      `Formato "${ext || "desconhecido"}" ainda não suportado diretamente no navegador. Use PDF, DOCX, XLSX, PPTX, ODT, ODS, ODP, CSV, HTML, IPYNB, JSON ou TXT.`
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
    imagens,
    motor: "navegador",
  };
}
