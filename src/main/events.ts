/**
 * Emissor de eventos main → renderer.
 *
 * A comunicação entre as janelas (Caixa/PDV e Gestão) acontece apenas por
 * SQLite + o evento `event:data-changed`, conforme a arquitetura decidida.
 */

import { BrowserWindow } from 'electron';
import { IPC_EVENT_DATA_CHANGED, type EntidadeAlterada } from '../ipc-contract';

export type { EntidadeAlterada };

/**
 * Avisa todas as janelas abertas que houve mudança em uma ou mais entidades.
 * Silencioso quando não há janela (ex.: testes).
 */
export function notificarDataChanged(entidades: EntidadeAlterada[]): void {
  if (entidades.length === 0) return;
  const payload = { entities: entidades };
  for (const win of BrowserWindow.getAllWindows()) {
    if (win.isDestroyed()) continue;
    win.webContents.send(IPC_EVENT_DATA_CHANGED, payload);
  }
}
