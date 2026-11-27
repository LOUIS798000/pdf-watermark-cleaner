const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');

const APP_ROOT = path.resolve(__dirname, '..');
const DATA_DIR = path.join(APP_ROOT, 'data');
const PRESETS_FILE = path.join(DATA_DIR, 'presets.json');

let mainWindow = null;
let engineProc = null;
let engineUrl = null;
let engineReadyPromise = null;

function ensureDataDir() {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
}

function startPythonEngine() {
  if (engineReadyPromise) return engineReadyPromise;

  engineReadyPromise = new Promise((resolve, reject) => {
    const serverScript = path.join(APP_ROOT, 'engine', 'server.py');
    const args = [serverScript, '--parent-pid', String(process.pid)];

    // 在 Windows 下使用 windowsHide: true 静默启动 Python，完全不弹黑框且正常捕获 stdout
    const proc = spawn('python', args, {
      cwd: APP_ROOT,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
    });

    engineProc = proc;
    let settled = false;
    let stderrBuf = '';

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error(`PDF 引擎启动超时。\n${stderrBuf}`));
      }
    }, 20000);

    proc.stdout.on('data', (chunk) => {
      const text = chunk.toString('utf8');
      const match = text.match(/ENGINE_READY:(\d+)/);
      if (match && !settled) {
        settled = true;
        clearTimeout(timer);
        engineUrl = `http://127.0.0.1:${match[1]}`;
        resolve(engineUrl);
      }
    });

    proc.stderr.on('data', (chunk) => {
      stderrBuf += chunk.toString('utf8');
      if (stderrBuf.length > 4000) stderrBuf = stderrBuf.slice(-4000);
    });

    proc.on('error', (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(new Error(`无法启动 Python 引擎，请确认系统已安装 Python：${err.message}`));
      }
    });

    proc.on('exit', (code) => {
      engineProc = null;
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(new Error(`PDF 引擎意外退出 (code=${code})。\n${stderrBuf}`));
      }
    });
  });

  return engineReadyPromise;
}

function stopPythonEngine() {
  if (engineProc && !engineProc.killed) {
    try {
      engineProc.kill();
    } catch (_) {}
    engineProc = null;
  }
}

function createWindow() {
  const icoPathV2 = path.join(APP_ROOT, 'assets', 'app_icon_v2.ico');
  const icoPath = path.join(APP_ROOT, 'assets', 'icon.ico');
  const pngPath = path.join(APP_ROOT, 'assets', 'icon.png');
  const iconPath = fs.existsSync(icoPathV2)
    ? icoPathV2
    : fs.existsSync(icoPath)
    ? icoPath
    : fs.existsSync(pngPath)
    ? pngPath
    : undefined;
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 1060,
    minHeight: 680,
    title: 'PDF 水印清洗专家',
    backgroundColor: '#f5f5f7',
    icon: iconPath,
    titleBarStyle: 'hidden',
    titleBarOverlay: {
      color: '#fbfbfd',
      symbolColor: '#1d1d1f',
      height: 50,
    },
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });

  mainWindow.once('ready-to-show', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
      mainWindow.focus();
    }
  });

  // 兜底保障：即使 ready-to-show 延迟也确保窗口可见
  setTimeout(() => {
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) {
      mainWindow.show();
      mainWindow.focus();
    }
  }, 2000);

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    mainWindow.loadURL(devUrl);
  } else {
    mainWindow.loadFile(path.join(APP_ROOT, 'dist', 'index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// ---------- IPC 通道 ----------

ipcMain.handle('engine:get-url', async () => {
  if (engineUrl) return { ok: true, url: engineUrl };
  try {
    const url = await startPythonEngine();
    return { ok: true, url };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

ipcMain.handle('dialog:open-pdf', async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: '选择要清洗的 PDF 文件',
    properties: ['openFile'],
    filters: [{ name: 'PDF 文档', extensions: ['pdf'] }],
  });
  if (res.canceled || !res.filePaths.length) return null;
  return res.filePaths[0];
});

ipcMain.handle('dialog:open-multi-pdf', async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: '选择要批量清洗的多份 PDF 文件',
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'PDF 文档', extensions: ['pdf'] }],
  });
  if (res.canceled || !res.filePaths.length) return [];
  return res.filePaths;
});

ipcMain.handle('dialog:save-pdf', async (_evt, defaultPath) => {
  const res = await dialog.showSaveDialog(mainWindow, {
    title: '另存清洗后的 PDF',
    defaultPath: defaultPath || '已清洗.pdf',
    filters: [{ name: 'PDF 文档', extensions: ['pdf'] }],
  });
  if (res.canceled || !res.filePath) return null;
  return res.filePath;
});

ipcMain.handle('shell:show-in-folder', async (_evt, filePath) => {
  if (filePath && fs.existsSync(filePath)) {
    shell.showItemInFolder(filePath);
    return true;
  }
  return false;
});

ipcMain.handle('shell:open-file', async (_evt, filePath) => {
  if (filePath && fs.existsSync(filePath)) {
    await shell.openPath(filePath);
    return true;
  }
  return false;
});

ipcMain.handle('presets:load', async () => {
  try {
    ensureDataDir();
    if (!fs.existsSync(PRESETS_FILE)) return [];
    const raw = fs.readFileSync(PRESETS_FILE, 'utf8');
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (_) {
    return [];
  }
});

ipcMain.handle('presets:save', async (_evt, presets) => {
  try {
    ensureDataDir();
    fs.writeFileSync(PRESETS_FILE, JSON.stringify(presets || [], null, 2), 'utf8');
    return true;
  } catch (_) {
    return false;
  }
});

// 单实例锁：重复双击直接唤醒已有窗口
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    // 并行拉起引擎与窗口，缩短体感启动时间
    startPythonEngine().catch(() => {});
    createWindow();
  });

  app.on('before-quit', () => {
    stopPythonEngine();
  });

  app.on('window-all-closed', () => {
    stopPythonEngine();
    app.quit();
  });
}
