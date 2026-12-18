/**
 * Lógica do popup da extensão Conversor para Markdown.
 * Modo híbrido:
 * 1) Se o app ConversorMD local (127.0.0.1:8765) estiver ativo, usa-o para máxima fidelidade e todos os formatos.
 * 2) Caso contrário, converte diretamente no navegador com converterNoNavegador().
 * Permite copiar, baixar .md ou injetar o texto direto no chat ativo (Gemini, Claude, ChatGPT, etc.).
 */

const URL_LOCAL_PADRAO = "http://127.0.0.1:8765";

const estado = {
  motorLocalAtivo: false,
  resultadoAtual: null,
};

const el = {
  statusMotor: document.getElementById("status-motor"),
  btnRecarregarMotor: document.getElementById("btn-recarregar-motor"),
  btnAbrirApp: document.getElementById("btn-abrir-app"),
  zonaDrop: document.getElementById("zona-drop"),
  inputFile: document.getElementById("input-file"),
  optQuebra: document.getElementById("opt-quebra"),
  mensagem: document.getElementById("mensagem-status"),
  secaoResultado: document.getElementById("secao-resultado"),
  resNome: document.getElementById("res-nome"),
  resMeta: document.getElementById("res-meta"),
  resTexto: document.getElementById("res-texto"),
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

async function verificarMotorLocal() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 900);
  try {
    const resp = await fetch(`${URL_LOCAL_PADRAO}/api/saude`, { signal: controller.signal });
    clearTimeout(timer);
    if (resp.ok) {
      estado.motorLocalAtivo = true;
      el.statusMotor.textContent = "🟢 Motor local ativo (todos os formatos)";
      el.statusMotor.className = "status-motor local";
      el.btnAbrirApp.classList.remove("oculto");
      return;
    }
  } catch {
    clearTimeout(timer);
  }
  estado.motorLocalAtivo = false;
  el.statusMotor.textContent = "🔵 Modo navegador offline (DOCX, XLSX, PPTX, ODT, CSV, HTML...)";
  el.statusMotor.className = "status-motor navegador";
}

async function converterComMotorLocal(file) {
  const formData = new FormData();
  formData.append("file", file);
  formData.append("incluir_quebra_pagina", el.optQuebra.checked ? "true" : "false");
  formData.append("limpar_texto", "true");

  const resp = await fetch(`${URL_LOCAL_PADRAO}/api/converter-rapido`, {
    method: "POST",
    headers: { "X-Conversor-Req": "1" },
    body: formData,
  });
  const dados = await resp.json();
  if (!resp.ok) {
    throw new Error(dados.detail || "Falha na conversão local.");
  }
  return { ...dados, motor: "local" };
}

async function processarArquivo(file) {
  if (!file) return;
  esconderMensagem();
  mostrarMensagem(`Convertendo "${file.name}"...`, "info");

  try {
    let resultado;
    if (estado.motorLocalAtivo) {
      try {
        resultado = await converterComMotorLocal(file);
      } catch (errLocal) {
        // Se o app local foi fechado ou falhou na rede, tenta fallback nativo no navegador
        const ehErroRede = errLocal instanceof TypeError || /fetch|network/i.test(String(errLocal?.message || ""));
        if (ehErroRede) {
          await verificarMotorLocal();
          resultado = await converterNoNavegador(file, {
            incluirQuebraPagina: el.optQuebra.checked,
            limparTexto: true,
          });
        } else {
          throw errLocal;
        }
      }
    } else {
      resultado = await converterNoNavegador(file, {
        incluirQuebraPagina: el.optQuebra.checked,
        limparTexto: true,
      });
    }

    estado.resultadoAtual = resultado;
    el.resNome.textContent = resultado.nome_md;
    const unidade = resultado.num_paginas > 0 && resultado.rotulo_unidade
      ? `${resultado.num_paginas} ${resultado.rotulo_unidade} • `
      : "";
    el.resMeta.textContent = `${resultado.tipo_documento} • ${unidade}${resultado.num_palavras} palavras`;
    el.resTexto.value = resultado.markdown;

    el.zonaDrop.classList.add("oculto");
    el.secaoResultado.classList.remove("oculto");
    esconderMensagem();
  } catch (err) {
    mostrarMensagem(err.message || "Erro ao converter arquivo.", "erro");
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

async function inserirNoChatAtivo() {
  if (!estado.resultadoAtual) return;
  const bloco = `<!-- Arquivo: ${estado.resultadoAtual.nome_md} -->\n\n${estado.resultadoAtual.markdown}`;

  try {
    const [aba] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!aba?.id) throw new Error("Aba ativa não encontrada.");

    const resultados = await chrome.scripting.executeScript({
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

el.btnNovo.addEventListener("click", () => {
  estado.resultadoAtual = null;
  el.secaoResultado.classList.add("oculto");
  el.zonaDrop.classList.remove("oculto");
  esconderMensagem();
});

el.btnAbrirApp.addEventListener("click", () => {
  chrome.windows.create({ url: URL_LOCAL_PADRAO });
});

el.btnRecarregarMotor.addEventListener("click", async () => {
  el.statusMotor.textContent = "Verificando motor local...";
  await verificarMotorLocal();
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

verificarMotorLocal();
