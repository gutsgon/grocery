/**
 * Electron Main Process — Empório (PT-BR / BRL).
 * Duas janelas a partir do mesmo código: PDV (abre direto) e Gestão.
 * Segurança: contextIsolation, nodeIntegration=false, sandbox, webSecurity=true.
 */

import { app, BrowserWindow, ipcMain, dialog } from 'electron';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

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

  function createWindow(type: WindowType = 'pdv') {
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
        preload: path.join(__dirname, 'preload.js'),
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        webSecurity: true,
      },
      autoHideMenuBar: true,
    });

    // Passa o tipo de janela via query para o renderer saber qual shell montar
    const query = `?window=${type}`;
    const isDev = process.env.NODE_ENV === 'development';

    if (isDev) {
      win.loadURL(`http://localhost:3000${query}`);
    } else {
      const indexPath = path.join(__dirname, '../dist/index.html');
      win.loadFile(indexPath, { query });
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

  app.whenReady().then(() => {
    createWindow('pdv');

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow('pdv');
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}

/**
 * Abre a janela Gestão a partir do PDV (mesmo arquivo .sqlite, mesma instância).
 */
ipcMain.handle('janela:abrirGestao', () => {
  if (windows.gestao) {
    if (windows.gestao.isMinimized()) windows.gestao.restore();
    windows.gestao.focus();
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
