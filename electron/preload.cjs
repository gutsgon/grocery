/**
 * Electron Preload — ContextBridge para o Empório.
 * Exõe apenas os canais de IPC necessários ao renderer, com validação mínima.
 * Roda em contexto isolado (sandbox + contextIsolation).
 *
 * CommonScript (`.cjs`): preload com `sandbox: true` é sempre executado como
 * CommonJS pelo Electron — imports ESM não são suportados nesse modo.
 */

const { contextBridge, ipcRenderer } = require('electron');

const electronAPI = {
  isElectron: true,
  platform: process.platform,

  /** Chama um canal tipado do main process. */
  invoke(channel, payload) {
    return ipcRenderer.invoke(channel, payload);
  },

  /** Escuta eventos main → renderer (ex: invalidação de cache). */
  on(channel, listener) {
    const wrappedListener = (_event, payload) => {
      listener(_event, payload);
    };
    ipcRenderer.on(channel, wrappedListener);
    return () => {
      ipcRenderer.removeListener(channel, wrappedListener);
    };
  },

  /**
   * Abrindo janela de Gestão a partir do PDV.
   * `rota` opcional (ex.: "alertas") — o main envia `event:navegar`.
   */
  openGestao(rota) {
    return ipcRenderer.invoke('janela:abrirGestao', rota ? { rota } : {});
  },

  /** Impressão de cupom (usa a janela focada). */
  printReceipt(options) {
    return ipcRenderer.invoke('print-receipt', options || {});
  },
};

contextBridge.exposeInMainWorld('electronAPI', electronAPI);
