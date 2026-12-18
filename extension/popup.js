/**
 * Lógica do Painel Lateral da extensão Conversor para Markdown (v1.2.0).
 * 100% autônoma e offline dentro do navegador (PDF via Mozilla PDF.js +
 * DOCX, XLSX, PPTX, ODT, ODS, ODP, CSV, HTML, IPYNB, JSON e TXT em JS puro).
 * Permite copiar, baixar .md ou injetar o texto direto no chat ativo
 * (Google Gemini, Claude.ai, ChatGPT e outros).
 */

import { converterNoNavegador } from "./converter.js";

const api = typeof browser !== "undefined" ? browser : chrome;

const estado = {
  resultadoAtual: null,
};

const el = {
  zonaDrop: document.getElementById("zona-drop"),
  inputFile: document.getElementById("input-file"),
  optQuebra: document.getElementById("opt-quebra"),
  optExtrairImagens: document.getElementById("opt-extrair-imagens"),
  mensagem: document.getElementById("mensagem-status"),
  secaoResultado: document.getElementById("secao-resultado"),
  resNome: document.getElementById("res-nome"),
  resMeta: document.getElementById("res-meta"),
  resTexto: document.getElementById("res-texto"),
  boxImagens: document.getElementById("box-imagens"),
  chkAnexarImagens: document.getElementById("chk-anexar-imagens"),
  labelImagens: document.getElementById("label-imagens"),
  btnBaixarImagens: document.getElementById("btn-baixar-imagens"),
  btnAnexarChat: document.getElementById("btn-anexar-chat"),
  btnInserirChat: document.getElementById("btn-inserir-chat"),
  btnCopiar: document.getElementById("btn-copiar"),
  btnBaixar: document.getElementById("btn-baixar"),
  btnNovo: document.getElementById("btn-novo"),
};

function mostrarMensagem(texto, tipo = "info") {
  el.mensagem.textContent = texto;
  el.mensagem.className = `mensagem ${tipo}`;
  el.mensagem.classList.remove("oculto");
}

function esconderMensagem() {
  el.mensagem.classList.add("oculto");
}

function u8ParaBase64(u8) {
  let binario = "";
  const passo = 0x8000;
  for (let i = 0; i < u8.length; i += passo) {
    binario += String.fromCharCode(...u8.subarray(i, i + passo));
  }
  return btoa(binario);
}

async function processarArquivo(file) {
  if (!file) return;
  esconderMensagem();
  mostrarMensagem(`Convertendo "${file.name}" localmente...`, "info");

  try {
    const resultado = await converterNoNavegador(file, {
      incluirQuebraPagina: el.optQuebra.checked,
      extrairImagens: el.optExtrairImagens.checked,
      limparTexto: true,
    });

    estado.resultadoAtual = resultado;
    el.resNome.textContent = resultado.nome_md;
    const unidade =
      resultado.num_paginas > 0 && resultado.rotulo_unidade
        ? `${resultado.num_paginas} ${resultado.rotulo_unidade} • `
        : "";
    const qtdImgs = resultado.imagens?.length || 0;
    const infoImg = qtdImgs > 0 ? ` • ${qtdImgs} img` : "";
    el.resMeta.textContent = `${resultado.tipo_documento} • ${unidade}${resultado.num_palavras} palavras${infoImg}`;
    el.resTexto.value = resultado.markdown;

    if (qtdImgs > 0) {
      el.labelImagens.textContent = `Anexar ${qtdImgs} imagem(ns) junto com o .md`;
      el.chkAnexarImagens.checked = true;
      el.boxImagens.classList.remove("oculto");
    } else {
      el.boxImagens.classList.add("oculto");
    }

    el.zonaDrop.classList.add("oculto");
    el.secaoResultado.classList.remove("oculto");
    esconderMensagem();
  } catch (err) {
    mostrarMensagem(err?.message || "Erro ao converter arquivo.", "erro");
  }
}

/**
 * Função injetada na aba ativa para preencher o campo de mensagem do
 * Google Gemini, Claude, ChatGPT, Perplexity, DeepSeek ou qualquer editor focado.
 */
function injetarTextoNoChatDaPagina(textoParaInserir) {
  const seletores = [
    // Google Gemini
    'rich-textarea div.ql-editor[contenteditable="true"]',
    'div.ql-editor[contenteditable="true"]',
    // Claude.ai
    'div.ProseMirror[contenteditable="true"]',
    // ChatGPT
    '#prompt-textarea',
    // Outros chats e editores genéricos
    'textarea[data-testid*="prompt"]',
    'textarea[placeholder]',
    'div[contenteditable="true"][role="textbox"]',
    'textarea',
  ];

  let campo = null;
  if (
    document.activeElement &&
    (document.activeElement.tagName === "TEXTAREA" || document.activeElement.isContentEditable)
  ) {
    campo = document.activeElement;
  }

  if (!campo) {
    for (const sel of seletores) {
      const encontrado = document.querySelector(sel);
      if (encontrado && encontrado.offsetParent !== null) {
        campo = encontrado;
        break;
      }
    }
  }

  if (!campo) {
    return { ok: false, motivo: "Nenhuma caixa de mensagem encontrada nesta página." };
  }

  campo.focus();

  if (campo.tagName === "TEXTAREA" || campo.tagName === "INPUT") {
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLTextAreaElement.prototype,
      "value"
    )?.set;
    const novoValor = campo.value ? `${campo.value}\n\n${textoParaInserir}` : textoParaInserir;
    if (setter) setter.call(campo, novoValor);
    else campo.value = novoValor;
    campo.dispatchEvent(new Event("input", { bubbles: true }));
    campo.dispatchEvent(new Event("change", { bubbles: true }));
    return { ok: true };
  }

  // Para editores contenteditable (Gemini, Claude, ChatGPT ProseMirror)
  try {
    const selecao = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(campo);
    range.collapse(false);
    selecao.removeAllRanges();
    selecao.addRange(range);

    const inseriu = document.execCommand("insertText", false, textoParaInserir);
    if (!inseriu) {
      campo.innerText = campo.innerText
        ? `${campo.innerText}\n\n${textoParaInserir}`
        : textoParaInserir;
      campo.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText" }));
    }
    return { ok: true };
  } catch {
    return { ok: false, motivo: "Não foi possível escrever automaticamente neste editor." };
  }
}

/**
 * Função injetada na aba ativa para anexar o resultado como um ARQUIVO .md real
 * (e opcionalmente as imagens extraídas individualmente, nunca em .zip).
 */
async function anexarArquivoMdNaPagina(nomeArquivo, conteudoMd, imagensSerializadas = []) {
  const base64ParaU8 = (b64) => {
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return arr;
  };

  const criarDataTransfer = () => {
    const dt = new DataTransfer();
    // Usa text/plain com extensão .md para máxima compatibilidade no Gemini, Claude e ChatGPT
    const arquivoMd = new File([conteudoMd], nomeArquivo, {
      type: "text/plain",
      lastModified: Date.now(),
    });
    dt.items.add(arquivoMd);

    for (const img of imagensSerializadas) {
      const arqImg = new File([base64ParaU8(img.b64)], img.nome, {
        type: img.mime || "image/png",
        lastModified: Date.now(),
      });
      dt.items.add(arqImg);
    }
    return dt;
  };

  // Percorre o DOM (incluindo Shadow Roots abertos) buscando inputs de arquivo compatíveis
  const coletarInputsArquivo = (raiz) => {
    const encontrados = [];
    const visitar = (no) => {
      if (!no || !no.querySelectorAll) return;
      for (const inp of no.querySelectorAll('input[type="file"]')) {
        encontrados.push(inp);
      }
      for (const elem of no.querySelectorAll("*")) {
        if (elem.shadowRoot) visitar(elem.shadowRoot);
      }
    };
    visitar(raiz);
    return encontrados;
  };

  const aceitaMarkdown = (inp) => {
    if (inp.webkitdirectory || inp.hasAttribute("webkitdirectory") || inp.hasAttribute("directory")) {
      return false;
    }
    const acc = (inp.getAttribute("accept") || "").toLowerCase().trim();
    if (!acc || acc === "*" || acc === "*/*") return true;
    // Só aceita se declarar explicitamente texto/markdown (nunca inputs de .zip ou só imagem)
    return (
      acc.includes(".md") ||
      acc.includes(".txt") ||
      acc.includes("text/plain") ||
      acc.includes("text/markdown")
    );
  };

  const ehGemini = location.hostname.includes("gemini.google.com");

  const tentarDrop = async () => {
    const alvosDrop = [
      document.querySelector("xap-attachments-drop-zone"),
      document.querySelector("input-area-v2"),
      document.querySelector("chat-window"),
      document.querySelector('rich-textarea div.ql-editor[contenteditable="true"]'),
      document.querySelector('div.ProseMirror[contenteditable="true"]'),
      document.querySelector("#prompt-textarea"),
      document.querySelector("main"),
      document.body,
    ].filter(Boolean);

    const alvoDrop = alvosDrop[0];
    if (!alvoDrop) return null;
    try {
      const dtDrop = criarDataTransfer();
      for (const tipo of ["dragenter", "dragover", "drop"]) {
        const ev = new DragEvent(tipo, {
          bubbles: true,
          cancelable: true,
          composed: true,
          dataTransfer: dtDrop,
        });
        alvoDrop.dispatchEvent(ev);
      }
      await new Promise((r) => setTimeout(r, 180));
      return { ok: true, metodo: "drop" };
    } catch {
      return null;
    }
  };

  const tentarInput = () => {
    const inputs = coletarInputsArquivo(document).filter(aceitaMarkdown);
    if (inputs.length === 0) return null;
    const alvoInput = inputs[inputs.length - 1];
    try {
      const dt = criarDataTransfer();
      alvoInput.files = dt.files;
      alvoInput.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      alvoInput.dispatchEvent(new Event("change", { bubbles: true, composed: true }));
      return { ok: true, metodo: "input" };
    } catch {
      return null;
    }
  };

  // No Google Gemini, prioriza Drag & Drop (como arrastar o .md direto para o chat)
  if (ehGemini) {
    const resDrop = await tentarDrop();
    if (resDrop) return resDrop;
    const resInput = tentarInput();
    if (resInput) return resInput;
  } else {
    // Em ChatGPT e Claude, <input type="file"> é o caminho mais direto
    const resInput = tentarInput();
    if (resInput) return resInput;
    const resDrop = await tentarDrop();
    if (resDrop) return resDrop;
  }

  // 3) Fallback: simula colar arquivo (ClipboardEvent paste) no editor focado
  const editor =
    document.querySelector('rich-textarea div.ql-editor[contenteditable="true"]') ||
    document.querySelector('div.ProseMirror[contenteditable="true"]') ||
    document.querySelector("#prompt-textarea") ||
    document.activeElement;

  if (editor) {
    try {
      editor.focus?.();
      const dtPaste = criarDataTransfer();
      const evPaste = new ClipboardEvent("paste", {
        bubbles: true,
        cancelable: true,
        composed: true,
        clipboardData: dtPaste,
      });
      editor.dispatchEvent(evPaste);
      return { ok: true, metodo: "paste" };
    } catch {
      // Segue para erro amigável
    }
  }

  return { ok: false, motivo: "Este site não expôs uma área de anexo compatível." };
}

async function anexarArquivoNoChatAtivo() {
  if (!estado.resultadoAtual) return;
  try {
    const [aba] = await api.tabs.query({ active: true, currentWindow: true });
    if (!aba?.id) throw new Error("Aba ativa não encontrada.");

    const incluirImgs =
      estado.resultadoAtual.imagens?.length > 0 && el.chkAnexarImagens.checked;
    const imagensPayload = incluirImgs
      ? estado.resultadoAtual.imagens.map((img) => ({
          nome: img.nome,
          mime: img.mime,
          b64: u8ParaBase64(img.bytes),
        }))
      : [];

    const resultados = await api.scripting.executeScript({
      target: { tabId: aba.id },
      func: anexarArquivoMdNaPagina,
      args: [estado.resultadoAtual.nome_md, estado.resultadoAtual.markdown, imagensPayload],
    });

    const retorno = resultados?.[0]?.result;
    if (retorno?.ok) {
      const extra = imagensPayload.length > 0 ? ` + ${imagensPayload.length} imagem(ns)` : "";
      mostrarMensagem(
        `"${estado.resultadoAtual.nome_md}"${extra} anexado(s) ao chat!`,
        "sucesso"
      );
    } else {
      mostrarMensagem(
        retorno?.motivo || "Não foi possível anexar automaticamente. Tente 'Inserir como texto' ou 'Baixar .md'.",
        "info"
      );
    }
  } catch {
    mostrarMensagem(
      "Não foi possível anexar nesta aba. Verifique se está no Gemini, Claude ou ChatGPT e tente novamente.",
      "erro"
    );
  }
}

async function inserirNoChatAtivo() {
  if (!estado.resultadoAtual) return;
  const bloco = `<!-- Arquivo: ${estado.resultadoAtual.nome_md} -->\n\n${estado.resultadoAtual.markdown}`;

  try {
    const [aba] = await api.tabs.query({ active: true, currentWindow: true });
    if (!aba?.id) throw new Error("Aba ativa não encontrada.");

    const resultados = await api.scripting.executeScript({
      target: { tabId: aba.id },
      func: injetarTextoNoChatDaPagina,
      args: [bloco],
    });

    const retorno = resultados?.[0]?.result;
    if (retorno?.ok) {
      mostrarMensagem("Markdown inserido na caixa de chat!", "sucesso");
    } else {
      await navigator.clipboard.writeText(estado.resultadoAtual.markdown);
      mostrarMensagem(
        `${retorno?.motivo || "Página incompatível."} O Markdown foi copiado — basta colar (Ctrl+V).`,
        "info"
      );
    }
  } catch {
    try {
      await navigator.clipboard.writeText(estado.resultadoAtual.markdown);
      mostrarMensagem(
        "Não é possível injetar nesta aba (ex: página interna do navegador). Markdown copiado — use Ctrl+V!",
        "info"
      );
    } catch {
      mostrarMensagem("Abra o Gemini, Claude ou ChatGPT e tente novamente.", "erro");
    }
  }
}

// ---------------- Eventos da UI ----------------

el.zonaDrop.addEventListener("click", () => el.inputFile.click());
el.zonaDrop.addEventListener("keydown", (ev) => {
  if (ev.key === "Enter" || ev.key === " ") {
    ev.preventDefault();
    el.inputFile.click();
  }
});

el.inputFile.addEventListener("change", (ev) => {
  const arq = ev.target.files?.[0];
  ev.target.value = "";
  if (arq) processarArquivo(arq);
});

el.zonaDrop.addEventListener("dragover", (ev) => {
  ev.preventDefault();
  el.zonaDrop.classList.add("arrastando");
});

el.zonaDrop.addEventListener("dragleave", () => {
  el.zonaDrop.classList.remove("arrastando");
});

el.zonaDrop.addEventListener("drop", (ev) => {
  ev.preventDefault();
  el.zonaDrop.classList.remove("arrastando");
  const arq = ev.dataTransfer?.files?.[0];
  if (arq) processarArquivo(arq);
});

el.btnAnexarChat.addEventListener("click", anexarArquivoNoChatAtivo);
el.btnInserirChat.addEventListener("click", inserirNoChatAtivo);

el.btnCopiar.addEventListener("click", async () => {
  if (!estado.resultadoAtual) return;
  await navigator.clipboard.writeText(estado.resultadoAtual.markdown);
  mostrarMensagem("Markdown copiado para a área de transferência!", "sucesso");
});

el.btnBaixar.addEventListener("click", () => {
  if (!estado.resultadoAtual) return;
  const blob = new Blob([estado.resultadoAtual.markdown], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = estado.resultadoAtual.nome_md;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
});

el.btnBaixarImagens.addEventListener("click", () => {
  const imgs = estado.resultadoAtual?.imagens || [];
  if (!imgs.length) return;
  imgs.forEach((img, idx) => {
    setTimeout(() => {
      const blob = new Blob([img.bytes], { type: img.mime || "image/png" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = img.nome;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    }, idx * 180);
  });
});

el.btnNovo.addEventListener("click", () => {
  estado.resultadoAtual = null;
  el.boxImagens.classList.add("oculto");
  el.secaoResultado.classList.add("oculto");
  el.zonaDrop.classList.remove("oculto");
  esconderMensagem();
});

// Permite soltar o arquivo em qualquer ponto do painel lateral
window.addEventListener("dragover", (ev) => {
  ev.preventDefault();
});

window.addEventListener("drop", (ev) => {
  if (ev.target === el.zonaDrop || el.zonaDrop.contains(ev.target)) return;
  ev.preventDefault();
  const arq = ev.dataTransfer?.files?.[0];
  if (arq) processarArquivo(arq);
});
