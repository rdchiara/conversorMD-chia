/**
 * Service Worker da extensão (Chrome / Edge).
 * Configura o clique no ícone da barra para abrir o Painel Lateral fixo,
 * evitando que a extensão feche ao abrir o seletor de arquivos ou arrastar documentos.
 */

function configurarPainelLateral() {
  if (chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
    chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true }).catch(() => {});
  }
}

chrome.runtime.onInstalled.addListener(configurarPainelLateral);
chrome.runtime.onStartup.addListener(configurarPainelLateral);
configurarPainelLateral();
