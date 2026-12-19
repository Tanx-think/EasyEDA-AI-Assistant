const { app, BrowserWindow, ipcMain, screen, dialog, safeStorage } = require('electron');
const { exec, execSync, spawn } = require('child_process');
const path = require('path');
const fs = require('fs');

const DEFAULT_BASE_URL = 'https://dashscope.aliyuncs.com/compatible-mode/v1';
const DEFAULT_MODEL = 'qwen-plus';

// 单实例：双击第二次时聚焦已有窗口；带 --quit 时让正在运行的实例优雅退出。
const gotTheLock = app.requestSingleInstanceLock();
if (!gotTheLock) {
  app.quit();
}

let mainWindow = null;
let isExpanded = false;
let backendProcess = null;
let edaWasRunning = false;
let dragging = false, dragInterval = null, lastCursor = { x: 0, y: 0 };
let sessionApiKey = null;

const devRoot = path.join(__dirname, '..');
const devAiTestDir = path.join(devRoot, 'ai-test');

function getConfigPath() {
  return app.isPackaged
    ? path.join(app.getPath('userData'), 'config.json')
    : path.join(devAiTestDir, 'config.json');
}

function readConfig() {
  try {
    return JSON.parse(fs.readFileSync(getConfigPath(), 'utf-8'));
  } catch (e) {
    return null;
  }
}

function writeConfig(cfg) {
  const target = getConfigPath();
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, JSON.stringify(cfg, null, 2), 'utf-8');
}

function normalizeKey(key) {
  return String(key || '').replace(/[\s"'`]/g, '');
}

function decryptStoredKey(cfg) {
  if (!cfg) return '';
  if (cfg.apiKey) return normalizeKey(cfg.apiKey);
  if (cfg.apiKeyEnc && safeStorage.isEncryptionAvailable()) {
    try {
      return normalizeKey(safeStorage.decryptString(Buffer.from(cfg.apiKeyEnc, 'base64')));
    } catch (e) {
      return '';
    }
  }
  return '';
}

function getEffectiveApiKey() {
  if (sessionApiKey) return sessionApiKey;
  return decryptStoredKey(readConfig());
}

function migrateConfigOnStartup() {
  const cfg = readConfig();
  if (!cfg || !cfg.apiKey) return;
  const key = normalizeKey(cfg.apiKey);
  if (!key) return;
  // remember=false 表示不落盘：本次会话保留，磁盘上的明文立即移除。
  if (cfg.remember === false) {
    sessionApiKey = key;
    delete cfg.apiKey;
    delete cfg.apiKeyEnc;
    try { writeConfig(cfg); } catch (e) {}
    return;
  }
  // remember=true：Windows 上用 DPAPI 加密，失败则保留兼容的明文格式。
  if (safeStorage.isEncryptionAvailable()) {
    try {
      cfg.apiKeyEnc = safeStorage.encryptString(key).toString('base64');
      delete cfg.apiKey;
      writeConfig(cfg);
    } catch (e) {}
  }
}

function resolveAiTestDir() {
  const candidates = app.isPackaged
    ? [
      path.join(process.resourcesPath, 'ai-test'),
      path.join(path.dirname(app.getPath('exe')), 'ai-test'),
      path.join(path.dirname(app.getPath('exe')), '..', 'ai-test'),
    ]
    : [devAiTestDir];
  return candidates.find((dir) => (
    fs.existsSync(path.join(dir, 'bridge-server.exe'))
    || fs.existsSync(path.join(dir, 'bridge-server.js'))
  )) || null;
}

function createWindow() {
  const { width: sw, height: sh } = screen.getPrimaryDisplay().workAreaSize;
  mainWindow = new BrowserWindow({
    width: 400, height: 600,
    x: Math.round(sw / 2 - 200), y: Math.round(sh / 2 - 300),
    frame: false, transparent: true, resizable: false,
    alwaysOnTop: true, skipTaskbar: false, hasShadow: false, show: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  mainWindow.loadFile(path.join(__dirname, 'app.html'));

  // 生产包不自动打开 DevTools；开发模式仍保留调试入口。
  if (!app.isPackaged) {
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  }

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
    mainWindow.focus();
  });

  mainWindow.on('close', (e) => {
    if (!app.isQuitting) {
      e.preventDefault();
      mainWindow.hide();
    }
  });
}

function checkEdaRunning() {
  return new Promise((resolve) => {
    exec('tasklist /FI "IMAGENAME eq lceda-pro.exe"', (err, stdout) => {
      if (err) return resolve(false);
      resolve(stdout.toLowerCase().includes('lceda-pro.exe'));
    });
  });
}

function startPolling() {
  setInterval(async () => {
    const isRunning = await checkEdaRunning();
    if (isRunning && !edaWasRunning) {
      edaWasRunning = true;
      if (mainWindow && !isExpanded) mainWindow.show();
    } else if (!isRunning && edaWasRunning) {
      edaWasRunning = false;
      if (mainWindow) {
        const choice = dialog.showMessageBoxSync(mainWindow, {
          type: 'question', buttons: ['是，退出软件', '否，后台运行'],
          title: 'EDA 已关闭', message: '检测到嘉立创 EDA 已关闭，是否需要退出 NLCE 并清理后台进程？',
        });
        if (choice === 0) {
          app.isQuitting = true;
          app.quit();
        }
      }
    }
  }, 3000);
}

function killBackend() {
  if (!backendProcess) return;
  const pid = backendProcess.pid;
  backendProcess = null;
  try { execSync(`taskkill /pid ${pid} /T /F`, { windowsHide: true, stdio: 'ignore' }); } catch (e) {}
}

function startBackend() {
  killBackend();
  const aiTestDir = resolveAiTestDir();
  if (!aiTestDir) {
    return { ok: false, error: '找不到 ai-test 目录（发布包需要包含 resources/ai-test）' };
  }
  const key = getEffectiveApiKey();
  if (!key) {
    return { ok: false, error: '没有可用的 API Key，请先完成配置' };
  }

  // 开发模式用当前 Electron 可执行文件设置 ELECTRON_RUN_AS_NODE 运行桥接，
  // 避免额外要求系统 PATH 中存在 node。
  const command = app.isPackaged ? path.join(aiTestDir, 'bridge-server.exe') : process.execPath;
  const args = app.isPackaged ? [] : [path.join(aiTestDir, 'bridge-server.js')];
  if (app.isPackaged && !fs.existsSync(command)) {
    return { ok: false, error: '找不到 bridge-server.exe' };
  }
  if (!app.isPackaged && !fs.existsSync(args[0])) {
    return { ok: false, error: '找不到 bridge-server.js' };
  }

  const cfg = readConfig() || {};
  const logPath = app.isPackaged
    ? path.join(app.getPath('userData'), 'server.log')
    : path.join(aiTestDir, 'server.log');
  const logStream = fs.createWriteStream(logPath, { flags: 'a' });
  logStream.write(`\n--- 启动 AI 引擎: ${new Date().toLocaleString()} ---\n`);

  const env = {
    ...process.env,
    NLCE_API_KEY: key,
    NLCE_BASE_URL: cfg.baseURL || DEFAULT_BASE_URL,
    NLCE_MODEL: cfg.model || DEFAULT_MODEL,
  };
  if (!app.isPackaged) env.ELECTRON_RUN_AS_NODE = '1';

  const child = spawn(command, args, { cwd: aiTestDir, windowsHide: true, env });

  backendProcess = child;
  child.stdout.on('data', (data) => logStream.write(`[Log] ${data.toString()}`));
  child.stderr.on('data', (data) => logStream.write(`[Err] ${data.toString()}`));
  child.on('error', (err) => {
    logStream.write(`[Spawn Error] ${err.message}\n`);
  });
  child.on('close', (code) => {
    logStream.write(`[Exit] 进程退出，代码: ${code}\n`);
    logStream.end();
    if (backendProcess === child) backendProcess = null;
  });

  return { ok: true };
}

ipcMain.handle('check-config', async () => {
  const cfg = readConfig();
  const key = getEffectiveApiKey();
  if (!key || !key.startsWith('sk-')) return { ready: false, reason: cfg ? 'empty' : 'missing' };
  // 不把 API Key 返回给渲染进程。
  return {
    ready: true,
    config: {
      baseURL: cfg?.baseURL || DEFAULT_BASE_URL,
      model: cfg?.model || DEFAULT_MODEL,
      remember: cfg?.remember !== false,
    },
  };
});

ipcMain.handle('check-eda', async () => await checkEdaRunning());

ipcMain.handle('save-and-test-config', async (event, configData) => {
  const apiKey = normalizeKey(configData?.apiKey);
  if (!apiKey || !apiKey.startsWith('sk-')) return { success: false, error: 'API Key 格式不正确' };
  const baseURL = String(configData?.baseURL || DEFAULT_BASE_URL).replace(/[^\x20-\x7E]/g, '').trim();
  const model = String(configData?.model || DEFAULT_MODEL).replace(/[^\x20-\x7E]/g, '').trim();

  // 先验证，验证通过后才写入，避免错误 Key 覆盖原有可用配置。
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(`${baseURL}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${apiKey}` },
      body: JSON.stringify({ model, messages: [{ role: 'user', content: 'Hi' }], max_tokens: 5 }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      return { success: false, error: err.error?.message || `API 返回 HTTP ${res.status}` };
    }
  } catch (e) {
    return { success: false, error: e.name === 'AbortError' ? 'API 连接超时' : e.message };
  } finally {
    clearTimeout(timer);
  }

  const remember = configData?.remember !== false;
  sessionApiKey = apiKey;
  const next = { baseURL, model, remember };
  if (remember) {
    if (safeStorage.isEncryptionAvailable()) {
      try {
        next.apiKeyEnc = safeStorage.encryptString(apiKey).toString('base64');
      } catch (e) {
        next.apiKey = apiKey;
      }
    } else {
      next.apiKey = apiKey;
    }
  }
  try {
    writeConfig(next);
  } catch (e) {
    return { success: false, error: '配置写入失败: ' + e.message };
  }
  return { success: true };
});

ipcMain.handle('start-backend', () => startBackend());

ipcMain.handle('resize-window', (event, mode) => {
  if (!mainWindow) return;
  if (mode === 'setup') {
    const { width: sw, height: sh } = screen.getPrimaryDisplay().workAreaSize;
    mainWindow.setBounds({ x: Math.round(sw / 2 - 200), y: Math.round(sh / 2 - 300), width: 400, height: 600 });
    mainWindow.show();
  } else if (mode === 'ball') {
    const [x, y] = mainWindow.getPosition();
    mainWindow.setBounds({ x: x + 336, y: y + 536, width: 64, height: 64 });
  }
});

ipcMain.handle('toggle-expand', async (event, expand) => {
  if (!mainWindow) return;
  isExpanded = expand;
  const [x, y] = mainWindow.getPosition();
  if (expand) {
    mainWindow.setBounds({ x: x - 336, y, width: 400, height: 600 });
    mainWindow.webContents.send('view-change', 'chat');
  } else {
    mainWindow.setBounds({ x: x + 336, y, width: 64, height: 64 });
    mainWindow.webContents.send('view-change', 'ball');
  }
});

ipcMain.handle('drag-start', () => {
  if (!mainWindow) return;
  dragging = true;
  lastCursor = screen.getCursorScreenPoint();
  if (dragInterval) clearInterval(dragInterval);
  dragInterval = setInterval(() => {
    if (!dragging || !mainWindow) return;
    const cursor = screen.getCursorScreenPoint();
    const dx = cursor.x - lastCursor.x, dy = cursor.y - lastCursor.y;
    if (dx !== 0 || dy !== 0) {
      const [x, y] = mainWindow.getPosition();
      mainWindow.setPosition(x + dx, y + dy);
      lastCursor = cursor;
    }
  }, 10);
});

ipcMain.handle('drag-end', () => {
  dragging = false;
  if (dragInterval) { clearInterval(dragInterval); dragInterval = null; }
});

ipcMain.handle('quit-app', () => {
  app.isQuitting = true;
  app.quit();
});

if (gotTheLock) {
  app.on('second-instance', (event, argv) => {
    if (Array.isArray(argv) && argv.includes('--quit')) {
      app.isQuitting = true;
      app.quit();
      return;
    }
    if (mainWindow) {
      mainWindow.show();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    migrateConfigOnStartup();
    createWindow();
    startPolling();
    checkEdaRunning().then((running) => {
      if (running) {
        edaWasRunning = true;
        if (mainWindow && !isExpanded) mainWindow.show();
      }
    });
  });

  app.on('window-all-closed', () => {
    // 悬浮球窗口关闭时隐藏，应用留在后台；真正退出通过 quit-app / before-quit 完成。
  });

  app.on('before-quit', () => {
    app.isQuitting = true;
    killBackend();
  });
}
