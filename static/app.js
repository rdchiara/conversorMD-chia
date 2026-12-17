/**
 * Lógica de interface do Conversor PDF -> Markdown.
 * Gerencia arrastar-e-soltar (drag & drop), envio paralelo de PDFs,
 * pré-visualização offline de Markdown, cópia e downloads individuais/em lote.
 */

const estado = {
  arquivos: [],
  extensoesSuportadas: new Set([
    ".pdf", ".epub", ".xps", ".fb2",
    ".docx", ".doc", ".xlsx", ".xls", ".pptx", ".ppt", ".msg",
    ".odt", ".ods", ".odp", ".rtf",
    ".csv", ".tsv", ".html", ".htm", ".xhtml", ".xml", ".ipynb", ".eml",
    ".txt", ".md", ".markdown", ".rst", ".log", ".json", ".yaml", ".yml", ".tex",
  ]),
  selecionados: new Set(),
  filtro: "",
  modalItemId: null,
  modalMarkdown: "",
  profundidadeArrasto: 0,
};

// Referências dos elementos da interface
const el = {
  overlayDrop: document.getElementById("overlay-drop"),
  zonaDrop: document.getElementById("zona-drop"),
  inputArquivos: document.getElementById("input-arquivos"),
  btnSelecionar: document.getElementById("btn-selecionar"),
  btnTema: document.getElementById("btn-tema"),
  btnEncerrar: document.getElementById("btn-encerrar"),
  optQuebraPagina: document.getElementById("opt-quebra-pagina"),
  optExtrairImagens: document.getElementById("opt-extrair-imagens"),
  optLimparTexto: document.getElementById("opt-limpar-texto"),
  areaFila: document.getElementById("area-fila"),
  filaTitulo: document.getElementById("fila-titulo"),
  filaContador: document.getElementById("fila-contador"),
  listaFila: document.getElementById("lista-fila"),
  contadorArquivos: document.getElementById("contador-arquivos"),
  campoBusca: document.getElementById("campo-busca"),
  btnBaixarLote: document.getElementById("btn-baixar-lote"),
  btnLimparTudo: document.getElementById("btn-limpar-tudo"),
  barraSelecao: document.getElementById("barra-selecao"),
  checkTodos: document.getElementById("check-todos"),
  textoSelecao: document.getElementById("texto-selecao"),
  estadoVazio: document.getElementById("estado-vazio"),
  listaArquivos: document.getElementById("lista-arquivos"),
  modalPrevia: document.getElementById("modal-previa"),
  modalTitulo: document.getElementById("modal-titulo"),
  modalMeta: document.getElementById("modal-meta"),
  abaFormatada: document.getElementById("aba-formatada"),
  abaCodigo: document.getElementById("aba-codigo"),
  visaoFormatada: document.getElementById("visao-formatada"),
  visaoCodigo: document.getElementById("visao-codigo"),
  textoCodigo: document.getElementById("texto-codigo"),
  btnModalCopiar: document.getElementById("btn-modal-copiar"),
  btnModalBaixar: document.getElementById("btn-modal-baixar"),
  containerToast: document.getElementById("container-toast"),
};

// ---------------- Utilitários ----------------

function mostrarToast(mensagem, tipo = "info") {
  const div = document.createElement("div");
  div.className = `toast ${tipo}`;
  div.textContent = mensagem;
  el.containerToast.appendChild(div);
  setTimeout(() => {
    div.style.opacity = "0";
    div.style.transition = "opacity 0.25s ease";
    setTimeout(() => div.remove(), 260);
  }, 3400);
}

function formatarTamanho(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatarData(iso) {
  try {
    const d = new Date(iso);
    return d.toLocaleString("pt-BR", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

function escaparHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Renderizador leve e seguro de Markdown para HTML (funciona 100% offline).
 */
function renderizarMarkdownParaHtml(md) {
  const linhas = md.replace(/\r\n/g, "\n").split("\n");
  const saida = [];
  let emCodigo = false;
  let bufferCodigo = [];
  let emListaUl = false;
  let emListaOl = false;

  const fecharListas = () => {
    if (emListaUl) {
      saida.push("</ul>");
      emListaUl = false;
    }
    if (emListaOl) {
      saida.push("</ol>");
      emListaOl = false;
    }
  };

  const formatarInline = (texto) => {
    let s = escaparHtml(texto);
    // Código inline
    s = s.replace(/`([^`]+)`/g, "<code>$1</code>");
    // Negrito e itálico
    s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/__([^_]+)__/g, "<strong>$1</strong>");
    s = s.replace(/\*([^*]+)\*/g, "<em>$1</em>");
    // Links simples http(s) validados
    s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_m, rotulo, urlRaw) => {
      try {
        const u = new URL(urlRaw.replace(/&amp;/g, "&"));
        if (u.protocol === "http:" || u.protocol === "https:") {
          return `<a href="${escaparHtml(u.href)}" target="_blank" rel="noopener noreferrer">${rotulo}</a>`;
        }
      } catch {
        // Ignora URL inválida
      }
      return rotulo;
    });
    return s;
  };

  for (let i = 0; i < linhas.length; i++) {
    const linha = linhas[i];

    // Blocos de código cercados por ```
    if (linha.trim().startsWith("```")) {
      fecharListas();
      if (!emCodigo) {
        emCodigo = true;
        bufferCodigo = [];
      } else {
        saida.push(`<pre><code>${escaparHtml(bufferCodigo.join("\n"))}</code></pre>`);
        emCodigo = false;
      }
      continue;
    }

    if (emCodigo) {
      bufferCodigo.push(linha);
      continue;
    }

    const limpa = linha.trim();

    if (!limpa) {
      fecharListas();
      continue;
    }

    // Comentário HTML de quebra de página
    if (limpa.startsWith("<!--") && limpa.endsWith("-->")) {
      continue;
    }

    // Linha horizontal
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(limpa)) {
      fecharListas();
      saida.push("<hr />");
      continue;
    }

    // Títulos
    const mTitulo = limpa.match(/^(#{1,6})\s+(.+)$/);
    if (mTitulo) {
      fecharListas();
      const nivel = mTitulo[1].length;
      saida.push(`<h${nivel}>${formatarInline(mTitulo[2])}</h${nivel}>`);
      continue;
    }

    // Citação
    if (limpa.startsWith("> ")) {
      fecharListas();
      saida.push(`<blockquote>${formatarInline(limpa.slice(2))}</blockquote>`);
      continue;
    }

    // Lista não ordenada
    const mUl = limpa.match(/^[-*+]\s+(.+)$/);
    if (mUl) {
      if (emListaOl) {
        saida.push("</ol>");
        emListaOl = false;
      }
      if (!emListaUl) {
        saida.push("<ul>");
        emListaUl = true;
      }
      saida.push(`<li>${formatarInline(mUl[1])}</li>`);
      continue;
    }

    // Lista ordenada
    const mOl = limpa.match(/^\d+\.\s+(.+)$/);
    if (mOl) {
      if (emListaUl) {
        saida.push("</ul>");
        emListaUl = false;
      }
      if (!emListaOl) {
        saida.push("<ol>");
        emListaOl = true;
      }
      saida.push(`<li>${formatarInline(mOl[1])}</li>`);
      continue;
    }

    // Tabela simples em Markdown
    if (limpa.startsWith("|") && limpa.endsWith("|") && i + 1 < linhas.length && /^\|[\s:|-]+\|$/.test(linhas[i + 1].trim())) {
      fecharListas();
      const cabecalhos = limpa.slice(1, -1).split("|").map((c) => c.trim());
      i++; // Pula a linha separadora
      let htmlTabela = "<table><thead><tr>";
      for (const h of cabecalhos) htmlTabela += `<th>${formatarInline(h)}</th>`;
      htmlTabela += "</tr></thead><tbody>";
      while (i + 1 < linhas.length && linhas[i + 1].trim().startsWith("|")) {
        i++;
        const celulas = linhas[i].trim().slice(1, -1).split("|").map((c) => c.trim());
        htmlTabela += "<tr>";
        for (const c of celulas) htmlTabela += `<td>${formatarInline(c)}</td>`;
        htmlTabela += "</tr>";
      }
      htmlTabela += "</tbody></table>";
      saida.push(htmlTabela);
      continue;
    }

    fecharListas();
    saida.push(`<p>${formatarInline(limpa)}</p>`);
  }

  if (emCodigo) {
    saida.push(`<pre><code>${escaparHtml(bufferCodigo.join("\n"))}</code></pre>`);
  }
  fecharListas();
  return saida.join("\n");
}

// ---------------- Tema Claro / Escuro ----------------

function aplicarTema(claro) {
  document.body.classList.toggle("tema-claro", claro);
  el.btnTema.textContent = claro ? "🌙 Tema escuro" : "☀️ Tema claro";
  localStorage.setItem("conversor_md_tema", claro ? "claro" : "escuro");
}

aplicarTema(localStorage.getItem("conversor_md_tema") === "claro");

el.btnTema.addEventListener("click", () => {
  aplicarTema(!document.body.classList.contains("tema-claro"));
});

// ---------------- Comunicação com API ----------------

function obterExtensao(nome) {
  const idx = nome.lastIndexOf(".");
  return idx >= 0 ? nome.slice(idx).toLowerCase() : "";
}

function classeCorTipo(tipo) {
  const t = (tipo || "PDF").toUpperCase();
  if (t === "PDF" || t === "EPUB") return "chip-pdf";
  if (t === "DOCX" || t === "DOC" || t === "RTF") return "chip-word";
  if (t === "XLSX" || t === "XLS") return "chip-excel";
  if (t === "PPTX" || t === "PPT") return "chip-ppt";
  if (t === "ODT" || t === "ODS" || t === "ODP") return "chip-odf";
  if (t === "CSV" || t === "TSV" || t === "JSON" || t === "XML") return "chip-dados";
  return "";
}

function formatarContagemUnidade(arq) {
  const qtd = arq.num_paginas || 0;
  if (qtd <= 0) return "";
  const rotulo = arq.rotulo_unidade || "pág.";
  return `📑 ${qtd} ${rotulo}`;
}

async function carregarFormatos() {
  try {
    const resp = await fetch("/api/formatos");
    if (!resp.ok) return;
    const dados = await resp.json();
    if (Array.isArray(dados.extensoes) && dados.extensoes.length > 0) {
      estado.extensoesSuportadas = new Set(dados.extensoes);
      el.inputArquivos.setAttribute("accept", dados.extensoes.join(","));
    }
  } catch {
    // Mantém lista padrão já embutida
  }
}

async function carregarArquivos() {
  try {
    const resp = await fetch("/api/arquivos");
    if (!resp.ok) throw new Error("Não foi possível carregar o histórico.");
    const dados = await resp.json();
    estado.arquivos = dados.arquivos || [];
    // Mantém apenas seleções válidas
    const idsExistentes = new Set(estado.arquivos.map((a) => a.id));
    for (const id of [...estado.selecionados]) {
      if (!idsExistentes.has(id)) estado.selecionados.delete(id);
    }
    renderizarLista();
  } catch (err) {
    mostrarToast(err.message, "erro");
  }
}

async function enviarArquivos(fileList) {
  const todos = Array.from(fileList || []);
  if (todos.length === 0) return;

  const validos = todos.filter((f) => estado.extensoesSuportadas.has(obterExtensao(f.name)));
  const ignorados = todos.length - validos.length;

  if (ignorados > 0) {
    mostrarToast(
      `${ignorados} arquivo(s) ignorado(s): formato não suportado.`,
      "erro"
    );
  }
  if (validos.length === 0) return;

  el.areaFila.classList.remove("oculto");
  el.listaFila.innerHTML = "";
  let concluidos = 0;
  el.filaTitulo.textContent = "Convertendo documentos...";
  el.filaContador.textContent = `0 / ${validos.length}`;

  const itensFila = validos.map((arquivo) => {
    const li = document.createElement("li");
    li.className = "item-fila";
    li.innerHTML = `
      <span class="nome-fila" title="${escaparHtml(arquivo.name)}">📄 ${escaparHtml(arquivo.name)}</span>
      <span class="status-fila processando">Convertendo...</span>
    `;
    el.listaFila.appendChild(li);
    return { arquivo, statusEl: li.querySelector(".status-fila") };
  });

  // Processa em sequência controlada para manter responsividade e ordem
  for (const item of itensFila) {
    const formData = new FormData();
    formData.append("file", item.arquivo);
    formData.append("extrair_imagens", el.optExtrairImagens.checked ? "true" : "false");
    formData.append("incluir_quebra_pagina", el.optQuebraPagina.checked ? "true" : "false");
    formData.append("limpar_texto", el.optLimparTexto.checked ? "true" : "false");

    try {
      const resp = await fetch("/api/converter", {
        method: "POST",
        headers: { "X-Conversor-Req": "1" },
        body: formData,
      });
      const dados = await resp.json();
      if (!resp.ok) {
        throw new Error(dados.detail || "Erro ao converter o arquivo.");
      }

      item.statusEl.className = "status-fila ok";
      item.statusEl.textContent = `✓ Pronto (${dados.arquivo.tempo_segundos}s)`;
      estado.arquivos.unshift(dados.arquivo);
      renderizarLista();
    } catch (err) {
      item.statusEl.className = "status-fila erro";
      item.statusEl.textContent = `✕ ${err.message}`;
      mostrarToast(`Erro em ${item.arquivo.name}: ${err.message}`, "erro");
    } finally {
      concluidos++;
      el.filaContador.textContent = `${concluidos} / ${validos.length}`;
    }
  }

  el.filaTitulo.textContent = "Conversão finalizada";
  mostrarToast("Conversão concluída! Seus arquivos estão prontos abaixo.", "sucesso");

  // Esconde a fila automaticamente após alguns segundos se tudo deu certo
  const houveErro = itensFila.some((i) => i.statusEl.classList.contains("erro"));
  if (!houveErro) {
    setTimeout(() => {
      el.areaFila.classList.add("oculto");
    }, 3500);
  }
}

async function abrirPrevia(itemId) {
  try {
    const resp = await fetch(`/api/arquivos/${itemId}/conteudo`);
    if (!resp.ok) throw new Error("Não foi possível carregar o conteúdo do arquivo.");
    const dados = await resp.json();

    estado.modalItemId = itemId;
    estado.modalMarkdown = dados.markdown;

    const arq = dados.arquivo;
    el.modalTitulo.textContent = arq.nome_md;
    const partesMeta = [
      arq.tipo_documento || "DOC",
      formatarContagemUnidade(arq).replace("📑 ", ""),
      `${arq.num_palavras} palavras`,
      formatarTamanho(arq.tamanho_bytes),
    ].filter(Boolean);
    el.modalMeta.textContent = partesMeta.join(" • ");

    el.visaoFormatada.innerHTML = renderizarMarkdownParaHtml(dados.markdown);
    el.textoCodigo.textContent = dados.markdown;
    selecionarAbaModal("formatada");

    el.modalPrevia.classList.remove("oculto");
  } catch (err) {
    mostrarToast(err.message, "erro");
  }
}

function fecharPrevia() {
  el.modalPrevia.classList.add("oculto");
  estado.modalItemId = null;
}

function selecionarAbaModal(qual) {
  const formatada = qual === "formatada";
  el.abaFormatada.classList.toggle("ativa", formatada);
  el.abaFormatada.setAttribute("aria-selected", String(formatada));
  el.abaCodigo.classList.toggle("ativa", !formatada);
  el.abaCodigo.setAttribute("aria-selected", String(!formatada));
  el.visaoFormatada.classList.toggle("oculto", !formatada);
  el.visaoCodigo.classList.toggle("oculto", formatada);
}

async function copiarMarkdownDoItem(itemId) {
  try {
    const resp = await fetch(`/api/arquivos/${itemId}/conteudo`);
    if (!resp.ok) throw new Error("Falha ao ler Markdown.");
    const dados = await resp.json();
    await navigator.clipboard.writeText(dados.markdown);
    mostrarToast(`Markdown de "${dados.arquivo.nome_md}" copiado!`, "sucesso");
  } catch (err) {
    mostrarToast(`Não foi possível copiar: ${err.message}`, "erro");
  }
}

function baixarIndividual(itemId, comoZip = false) {
  const rota = comoZip
    ? `/api/arquivos/${itemId}/download-zip`
    : `/api/arquivos/${itemId}/download`;
  const link = document.createElement("a");
  link.href = rota;
  link.download = "";
  document.body.appendChild(link);
  link.click();
  link.remove();
}

async function baixarLote() {
  const ids = [...estado.selecionados];
  try {
    el.btnBaixarLote.disabled = true;
    const resp = await fetch("/api/download-lote", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Conversor-Req": "1" },
      body: JSON.stringify({ ids }),
    });
    if (!resp.ok) throw new Error("Falha ao gerar arquivo ZIP.");

    const blob = await resp.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "convertidos_markdown.zip";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    mostrarToast("Download do pacote .zip iniciado!", "sucesso");
  } catch (err) {
    mostrarToast(err.message, "erro");
  } finally {
    atualizarControlesBiblioteca();
  }
}

async function excluirItem(itemId, nome) {
  try {
    const resp = await fetch(`/api/arquivos/${encodeURIComponent(itemId)}`, {
      method: "DELETE",
      headers: { "X-Conversor-Req": "1" },
    });
    if (!resp.ok) throw new Error("Não foi possível excluir o arquivo.");
    estado.arquivos = estado.arquivos.filter((a) => a.id !== itemId);
    estado.selecionados.delete(itemId);
    renderizarLista();
    mostrarToast(`"${nome}" removido da lista.`, "info");
  } catch (err) {
    mostrarToast(err.message, "erro");
  }
}

async function limparTodos() {
  if (!confirm("Remover todos os arquivos convertidos da lista?")) return;
  try {
    const resp = await fetch("/api/arquivos", {
      method: "DELETE",
      headers: { "X-Conversor-Req": "1" },
    });
    if (!resp.ok) throw new Error("Não foi possível limpar a lista.");
    estado.arquivos = [];
    estado.selecionados.clear();
    renderizarLista();
    mostrarToast("Lista limpa com sucesso.", "info");
  } catch (err) {
    mostrarToast(err.message, "erro");
  }
}

// ---------------- Renderização da Lista ----------------

function obterArquivosFiltrados() {
  const termo = estado.filtro.trim().toLowerCase();
  if (!termo) return estado.arquivos;
  return estado.arquivos.filter(
    (a) =>
      a.nome_md.toLowerCase().includes(termo) ||
      a.nome_original.toLowerCase().includes(termo)
  );
}

function atualizarControlesBiblioteca() {
  const total = estado.arquivos.length;
  const qtdSel = estado.selecionados.size;

  el.contadorArquivos.textContent = String(total);
  el.btnBaixarLote.disabled = total === 0;
  el.btnLimparTudo.disabled = total === 0;

  if (qtdSel > 0) {
    el.btnBaixarLote.textContent = `⬇ Baixar selecionados (${qtdSel}) (.zip)`;
    el.textoSelecao.textContent = `${qtdSel} selecionado(s)`;
  } else {
    el.btnBaixarLote.textContent = "⬇ Baixar todos (.zip)";
    el.textoSelecao.textContent = "Selecionar todos";
  }

  const filtrados = obterArquivosFiltrados();
  el.barraSelecao.classList.toggle("oculto", total === 0);
  el.checkTodos.checked =
    filtrados.length > 0 && filtrados.every((a) => estado.selecionados.has(a.id));
}

function renderizarLista() {
  const filtrados = obterArquivosFiltrados();
  el.listaArquivos.innerHTML = "";
  el.estadoVazio.classList.toggle("oculto", estado.arquivos.length > 0);

  if (estado.arquivos.length > 0 && filtrados.length === 0) {
    const li = document.createElement("li");
    li.className = "estado-vazio";
    li.innerHTML = "<p>Nenhum arquivo corresponde à busca.</p>";
    el.listaArquivos.appendChild(li);
  }

  for (const arq of filtrados) {
    const li = document.createElement("li");
    li.className = "card-arquivo";
    const marcado = estado.selecionados.has(arq.id);

    const badgeImg = arq.tem_imagens
      ? `<span>🖼️ ${Number(arq.num_imagens) || 0} img</span>`
      : "";
    const tipoDoc = (arq.tipo_documento || "PDF").toUpperCase();
    const corTipo = classeCorTipo(tipoDoc);
    const contagemTexto = formatarContagemUnidade(arq);
    const contagemHtml = contagemTexto
      ? `<span>${escaparHtml(contagemTexto)}</span>`
      : "";

    li.innerHTML = `
      <div class="arquivo-esquerda">
        <input type="checkbox" class="item-check" ${marcado ? "checked" : ""} aria-label="Selecionar ${escaparHtml(arq.nome_md)}" />
        <div class="arquivo-info">
          <div class="arquivo-nome"><span class="tag-tipo ${corTipo}">${escaparHtml(tipoDoc)}</span>${escaparHtml(arq.nome_md)}</div>
          <div class="arquivo-meta">
            ${contagemHtml}
            <span>📝 ${Number(arq.num_palavras) || 0} palavras</span>
            <span>💾 ${escaparHtml(formatarTamanho(Number(arq.tamanho_bytes) || 0))}</span>
            ${badgeImg}
            <span>⏱ ${Number(arq.tempo_segundos) || 0}s</span>
            <span>🕒 ${escaparHtml(formatarData(arq.criado_em))}</span>
          </div>
        </div>
      </div>
      <div class="arquivo-acoes">
        <button class="btn btn-secundario btn-pequeno acao-ver" type="button">👁 Visualizar</button>
        <button class="btn btn-secundario btn-pequeno acao-copiar" type="button">📋 Copiar</button>
        <button class="btn btn-primario btn-pequeno acao-baixar" type="button">⬇ Baixar .md</button>
        ${
          arq.tem_imagens
            ? '<button class="btn btn-secundario btn-pequeno acao-baixar-zip" type="button">📦 .zip + imagens</button>'
            : ""
        }
        <button class="btn btn-perigo-suave btn-pequeno acao-excluir" title="Excluir" type="button">🗑</button>
      </div>
    `;

    li.querySelector(".item-check").addEventListener("change", (ev) => {
      if (ev.target.checked) estado.selecionados.add(arq.id);
      else estado.selecionados.delete(arq.id);
      atualizarControlesBiblioteca();
    });

    li.querySelector(".acao-ver").addEventListener("click", () => abrirPrevia(arq.id));
    li.querySelector(".acao-copiar").addEventListener("click", () => copiarMarkdownDoItem(arq.id));
    li.querySelector(".acao-baixar").addEventListener("click", () => baixarIndividual(arq.id, false));
    const btnZip = li.querySelector(".acao-baixar-zip");
    if (btnZip) {
      btnZip.addEventListener("click", () => baixarIndividual(arq.id, true));
    }
    li.querySelector(".acao-excluir").addEventListener("click", () => excluirItem(arq.id, arq.nome_md));

    el.listaArquivos.appendChild(li);
  }

  atualizarControlesBiblioteca();
}

// ---------------- Eventos de Drag & Drop e Botões ----------------

el.btnSelecionar.addEventListener("click", (ev) => {
  ev.stopPropagation();
  el.inputArquivos.click();
});

el.zonaDrop.addEventListener("click", () => el.inputArquivos.click());
el.zonaDrop.addEventListener("keydown", (ev) => {
  if (ev.key === "Enter" || ev.key === " ") {
    ev.preventDefault();
    el.inputArquivos.click();
  }
});

el.inputArquivos.addEventListener("change", (ev) => {
  enviarArquivos(ev.target.files);
  ev.target.value = "";
});

// Arrastar em qualquer lugar da janela abre a sobreposição amigável
window.addEventListener("dragenter", (ev) => {
  if (!ev.dataTransfer?.types?.includes("Files")) return;
  ev.preventDefault();
  estado.profundidadeArrasto++;
  el.overlayDrop.classList.remove("oculto");
  el.zonaDrop.classList.add("arrastando");
});

window.addEventListener("dragover", (ev) => {
  if (!ev.dataTransfer?.types?.includes("Files")) return;
  ev.preventDefault();
});

window.addEventListener("dragleave", (ev) => {
  if (!ev.dataTransfer?.types?.includes("Files")) return;
  estado.profundidadeArrasto = Math.max(0, estado.profundidadeArrasto - 1);
  if (estado.profundidadeArrasto === 0) {
    el.overlayDrop.classList.add("oculto");
    el.zonaDrop.classList.remove("arrastando");
  }
});

window.addEventListener("drop", (ev) => {
  ev.preventDefault();
  estado.profundidadeArrasto = 0;
  el.overlayDrop.classList.add("oculto");
  el.zonaDrop.classList.remove("arrastando");
  if (ev.dataTransfer?.files?.length) {
    enviarArquivos(ev.dataTransfer.files);
  }
});

el.campoBusca.addEventListener("input", (ev) => {
  estado.filtro = ev.target.value;
  renderizarLista();
});

el.checkTodos.addEventListener("change", (ev) => {
  const filtrados = obterArquivosFiltrados();
  if (ev.target.checked) {
    for (const arq of filtrados) estado.selecionados.add(arq.id);
  } else {
    for (const arq of filtrados) estado.selecionados.delete(arq.id);
  }
  renderizarLista();
});

el.btnBaixarLote.addEventListener("click", baixarLote);
el.btnLimparTudo.addEventListener("click", limparTodos);

// Eventos do Modal
document.querySelectorAll("[data-fechar-modal]").forEach((btn) => {
  btn.addEventListener("click", fecharPrevia);
});

window.addEventListener("keydown", (ev) => {
  if (ev.key === "Escape" && !el.modalPrevia.classList.contains("oculto")) {
    fecharPrevia();
  }
});

el.abaFormatada.addEventListener("click", () => selecionarAbaModal("formatada"));
el.abaCodigo.addEventListener("click", () => selecionarAbaModal("codigo"));

el.btnModalCopiar.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(estado.modalMarkdown);
    mostrarToast("Markdown copiado para a área de transferência!", "sucesso");
  } catch {
    mostrarToast("Não foi possível copiar o texto.", "erro");
  }
});

el.btnModalBaixar.addEventListener("click", () => {
  if (estado.modalItemId) baixarIndividual(estado.modalItemId, false);
});

// Botão encerrar servidor local
el.btnEncerrar.addEventListener("click", async () => {
  if (!confirm("Deseja encerrar o aplicativo Conversor de Documentos → Markdown?")) return;
  try {
    await fetch("/api/encerrar", {
      method: "POST",
      headers: { "X-Conversor-Req": "1" },
    });
    document.body.innerHTML = `
      <div style="min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;text-align:center;">
        <div class="card" style="max-width:440px;">
          <h2 style="margin-bottom:8px;">Aplicativo encerrado</h2>
          <p style="color:var(--texto-sec);">Você já pode fechar esta aba. Para abrir novamente, basta clicar no ícone <strong>Conversor para MD</strong> na sua Área de Trabalho.</p>
        </div>
      </div>
    `;
  } catch {
    mostrarToast("O servidor já foi encerrado.", "info");
  }
});

// Carrega formatos suportados e histórico salvo assim que a página abre
carregarFormatos();
carregarArquivos();
