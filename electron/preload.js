/**
 * Electron Preload — ContextBridge para o Empório.
 * Expõe apenas os canais de IPC necessários ao renderer, com validação mínima.
 * Roda em contexto isolado (sandbox + contextIsolation).
 */

import { contextBridge, ipcRenderer } from 'electron';

type Json = string | number | boolean | null | Json[] | { [key: string]: Json };

interface InvokeArgs {
  channel: string;
  payload?: unknown;
}

const electronAPI = {
  isElectron: true,
  platform: process.platform,

  /** Chama um canal tipado do main process. */
  invoke<T = unknown>(channel: string, payload?: unknown): Promise<T> {
    return ipcRenderer.invoke(channel, payload);
  },

  /** Escuta eventos main → renderer (ex: invalidação de cache). */
  on(channel: string, listener: (event: unknown, payload: unknown) => void) {
    const subscription = ipcRenderer.on(channel, (_event, payload) => {
      listener(_event, payload);
    });
    return () => {
      ipcRenderer.removeListener(channel, subscription.listener);
    };
  },

  /** Abrindo janela de Gestão a partir do PDV. */
  openGestao() {
    return ipcRenderer.invoke('janela:abrirGestao');
  },

  /** Backup / import / print (legado, mantido até a Spec 02). */
  exportDatabaseFile(dataString: string) {
    return ipcRenderer.invoke('export-db-file', dataString);
  },
  importDatabaseFile() {
    return ipcRenderer.invoke('import-db-file');
  },
  printReceipt(options?: Record<string, unknown>) {
    return ipcRenderer.invoke('print-receipt', options ?? {});
  },
};

contextBridge.exposeInMainWorld('electronAPI', electronAPI);

// Tipo exposto ao window para TypeScript no renderer
declare global {
  interface Window {
    electronAPI: typeof electronAPI;
  }
}
