/**
 * Empório — Electron Entry Point.
 *
 * Em desenvolvimento: compila o main process (esbuild) e executa.
 * Em produção: requer dist-electron/main.cjs (gerado pelo build).
 *
 * CommonScript (`.cjs`): o `package.json` do projeto declara `"type": "module"`,
 * então arquivos `.js` seriam tratados como ESM — e `require` não existe lá.
 *
 * Segurança: contextIsolation, nodeIntegration=false, sandbox, webSecurity=true
 * (configurados em src/main/index.ts).
 */

const { app } = require('electron');
const path = require('path');

let mainProcess = null;

function iniciarMainProcess() {
  const isDev = process.env.NODE_ENV === 'development';
  const mainPath = path.join(__dirname, '..', 'dist-electron', 'main.cjs');

  // Em dev, tentar compilar se não existir
  if (isDev) {
    const fs = require('fs');
    if (!fs.existsSync(mainPath)) {
      const { execSync } = require('child_process');
      try {
        execSync('npm run electron:build-main', { stdio: 'inherit' });
      } catch (e) {
        console.error('Falha ao compilar main process:', e.message);
      }
    }
  }

  mainProcess = require(mainPath);
}

app.whenReady().then(() => {
  try {
    iniciarMainProcess();
  } catch (err) {
    console.error('Falha ao iniciar o processo main:', err);
    app.quit();
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
