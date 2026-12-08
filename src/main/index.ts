/**
 * Empório — Main Process (Electron).
 * Entry point do processo principal: inicializa SQLite, registra IPC, cria janelas.
 * Compilado para dist-electron/main.js antes de rodar em produção.
 */

import { app, BrowserWindow, ipcMain, dialog } from 'electron';
import path from 'path';
import fs from 'fs';
import { openDb, closeDb, getDb } from './db/db';
import { initDb } from './db/init';
import { registerIpcHandlers } from './ipc';
import { IPC_EVENT_DATA_CHANGED } from '../ipc-contract';

const WINDOWS = {
  pdv: { title: 'Empório — Caixa', width: 1366, height: 900 },
  gestao: { title: 'Empório — Gestão', width: 1200, height: 800 },
} as const;

type WindowType = keyof typeof WINDOWS;

const windows: Record<string, BrowserWindow | null> = {
  pdv: null,
  gestao: null,
};

// Single instance lock
const gotTheLock = app.requestSingleInstanceLock();

function createWindow(type: WindowType = 'pdv'): BrowserWindow {
  const { title, width, height } = WINDOWS[type];
  const iconPath = path.join(__dirname, '../assets/icon.ico');
  const hasIcon = fs.existsSync(iconPath);

  const win = new BrowserWindow({
    width,
    height,
    minWidth: 1024,
    minHeight: 600,
    title,
    icon: hasIcon ? iconPath : undefined,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, '../../electron/preload.js'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
    },
    autoHideMenuBar: true,
  });

  const isDev = process.env.NODE_ENV === 'development';

  if (isDev) {
    win.loadURL(`http://localhost:3000?window=${type}`);
  } else {
    const indexPath = path.join(__dirname, '../../../dist/index.html');
    win.loadFile(indexPath, { query: { window: type } });
  }

  win.once('ready-to-show', () => {
    win.show();
  });

  win.on('closed', () => {
    windows[type] = null;
  });

  windows[type] = win;
  return win;
}

if (!gotTheLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const pdv = windows.pdv;
    if (pdv) {
      if (pdv.isMinimized()) pdv.restore();
      pdv.focus();
    }
  });

  app.whenReady().then(async () => {
    // Inicializa banco de dados
    openDb();
    initDb();

    // Registra handlers de IPC
    registerIpcHandlers();

    // Cria janela PDV (abre direto)
    createWindow('pdv');

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow('pdv');
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      closeDb();
      app.quit();
    }
  });

  app.on('before-quit', () => {
    closeDb();
  });
}

/**
 * Abrindo a janela Gestão a partir do PDV (mesmo .sqlite, mesma instância).
 */
ipcMain.handle('janela:abrirGestao', () => {
  const win = windows.gestao;
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();
    return { opened: false };
  }
  createWindow('gestao');
  return { opened: true };
});

/* ── IPC legado de backup/impressão (mantido temporariamente) ─── */

ipcMain.handle('export-db-file', async (event, dataString: string) => {
  const win = windows.pdv || windows.gestao;
  if (!win) return { success: false };
  const { filePath } = await dialog.showSaveDialog(win, {
    title: 'Exportar backup do Empório',
    defaultPath: `emporio_backup_${new Date().toISOString().split('T')[0]}.sqlite`,
    filters: [
      { name: 'SQLite Database', extensions: ['sqlite', 'db'] },
      { name: 'JSON Backup', extensions: ['json'] },
      { name: 'All Files', extensions: ['*'] }
    ]
  });

  if (filePath) {
    fs.writeFileSync(filePath, dataString, 'utf-8');
    return { success: true, filePath };
  }
  return { success: false };
});

ipcMain.handle('import-db-file', async () => {
  const win = windows.pdv || windows.gestao;
  if (!win) return { success: false };
  const { filePaths } = await dialog.showOpenDialog(win, {
    title: 'Importar backup do Empório',
    properties: ['openFile'],
    filters: [
      { name: 'Database & Backup', extensions: ['sqlite', 'db', 'json'] },
      { name: 'All Files', extensions: ['*'] }
    ]
  });

  if (filePaths && filePaths.length > 0) {
    const content = fs.readFileSync(filePaths[0], 'utf-8');
    return { success: true, content, filePath: filePaths[0] };
  }
  return { success: false };
});

ipcMain.handle('print-receipt', async (event, options = {}) => {
  const win = BrowserWindow.getFocusedWindow();
  if (!win) return { success: false };
  return new Promise((resolve) => {
    win.webContents.print(
      {
        silent: options.silent || false,
        printBackground: true,
        deviceName: options.deviceName || '',
      },
      (success, failureReason) => {
        resolve({ success, failureReason });
      }
    );
  });
});
