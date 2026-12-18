/**
 * Script de segundo plano para Firefox (Manifest V3).
 * Abre/fecha a barra lateral fixa ao clicar no ícone da extensão,
 * evitando que a interface feche ao selecionar ou arrastar arquivos locais.
 */

const api = typeof browser !== "undefined" ? browser : chrome;

if (api.action && api.sidebarAction) {
  api.action.onClicked.addListener(() => {
    api.sidebarAction.toggle();
  });
}
