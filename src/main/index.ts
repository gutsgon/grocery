/**
 * Empório — Main Process (Electron).
 * Entry point do processo principal: inicializa SQLite, registra IPC, cria janelas.
 * Compilado para dist-electron/main.cjs antes de rodar em produção.
 */

import { app, BrowserWindow, ipcMain } from 'electron';
import path from 'path';
import fs from 'fs';
import { openDb, closeDb } from './db/db';
import { initDb } from './db/init';
import { backupAutomatico } from './db/backup';
import { registerIpcHandlers } from './ipc';
import { mobileBridgeEvents, stopMobileBridge, type MobileScanPreview } from './mobile/mobile-bridge';

const WINDOWS = {
  pdv: { title: 'Empório — Caixa', width: 1366, height: 900 },
  gestao: { title: 'Empório — Gestão', width: 1200, height: 800 },
} as const;

type WindowType = keyof typeof WINDOWS;

const windows: Record<string, BrowserWindow | null> = {
  pdv: null,
  gestao: null,
};

mobileBridgeEvents.on('scan', (preview: MobileScanPreview) => {
  const pdv = windows.pdv;
  if (pdv && !pdv.isDestroyed()) {
    pdv.webContents.send('event:mobile-scan', preview);
  }
});

// Single instance lock
const gotTheLock = app.requestSingleInstanceLock();

function createWindow(type: WindowType = 'pdv', rota = ''): BrowserWindow {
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
      preload: path.join(__dirname, '..', 'electron', 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
    },
    autoHideMenuBar: true,
  });

  const isDev = process.env.NODE_ENV === 'development';

  if (isDev) {
    const query = rota ? `&rota=${encodeURIComponent(rota)}` : '';
    win.loadURL(`http://localhost:3000?window=${type}${query}`);
  } else {
    // `__dirname` = <app>/dist-electron → renderer em <app>/dist (empacotado ou não)
    // A rota inicial vem na query (?window=gestao&rota=alertas) para que a
    // tela certain já esteja aberta quando o renderer carregar.
    const indexPath = path.join(__dirname, '..', 'dist', 'index.html');
    const query: Record<string, string> = { window: type };
    if (rota) query.rota = rota;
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

if (!gotTheLock) {
  app.quit();
} else {
  let finalizandoAplicativo = false;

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

    // Backup automático (um por dia; mantém os 14 mais recentes)
    void backupAutomatico();

    // Cria janela PDV (abre direto)
    createWindow('pdv');

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow('pdv');
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });

  app.on('before-quit', (event) => {
    if (finalizandoAplicativo) return;
    event.preventDefault();
    finalizandoAplicativo = true;
    void stopMobileBridge().finally(() => {
      closeDb();
      app.quit();
    });
  });
}

/**
 * Abrindo a janela Gestão a partir do PDV (mesmo .sqlite, mesma instância).
 *
 * Aceita `{ rota }` — quando a janela já existe, envia `event:navegar` para
 * que o renderer abra a tela pedida (ex.: "alertas").
 */
ipcMain.handle('janela:abrirGestao', (_event, payload: unknown) => {
  const rota =
    payload && typeof payload === 'object' && 'rota' in payload
      ? String((payload as { rota?: unknown }).rota ?? '')
      : '';

  const win = windows.gestao;
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();
    if (rota) {
      win.webContents.send('event:navegar', { rota });
    }
    return { opened: false };
  }

  const criada = createWindow('gestao', rota);
  if (rota) {
    criada.webContents.once('did-finish-load', () => {
      criada.webContents.send('event:navegar', { rota });
    });
  }
  return { opened: true };
});

/* ── Impressão de cupom ───────────────────────────────────────── */

ipcMain.handle('print-receipt', async (_event, options: unknown) => {
  const win = BrowserWindow.getFocusedWindow();
  if (!win) return { success: false };

  const opts =
    typeof options === 'object' && options !== null
      ? (options as Record<string, unknown>)
      : {};
  const silent = opts.silent === true;
  const printBackground = opts.printBackground !== false;
  const deviceName = typeof opts.deviceName === 'string' ? opts.deviceName : '';

  return new Promise((resolve) => {
    win.webContents.print(
      { silent, printBackground, deviceName },
      (success, failureReason) => {
        resolve({ success, failureReason });
      }
    );
  });
});
