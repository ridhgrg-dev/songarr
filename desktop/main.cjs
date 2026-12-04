const { app, BrowserWindow, Menu, globalShortcut, ipcMain, screen, session, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const setupPath = path.join(__dirname, 'setup.html');
const setupUrl = pathToFileURL(setupPath).href;
const preferences = { sandbox: true, contextIsolation: true, nodeIntegration: false };
let currentWindow;
let serverUrl = '';
let setupMessage = '';
let settingsPath;
let boundsPath;
let isQuitting = false;
let crashCount = 0;

function normalizeServer(value) {
  const url = new URL(value.trim());
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      url.pathname !== '/' || url.search || url.hash) {
    throw new Error('Enter the server address with its scheme and optional port.');
  }
  return url.origin;
}

function loadBounds() {
  try {
    const raw = JSON.parse(fs.readFileSync(boundsPath, 'utf8'));
    if (typeof raw.width === 'number' && typeof raw.height === 'number' &&
        raw.width >= 400 && raw.height >= 440) {
      const candidate = {
        width: Math.round(raw.width),
        height: Math.round(raw.height),
        ...(typeof raw.x === 'number' && typeof raw.y === 'number'
          ? { x: Math.round(raw.x), y: Math.round(raw.y) }
          : {})
      };
      if (candidate.x !== undefined && candidate.y !== undefined) {
        const area = screen.getDisplayMatching(candidate).workArea;
        const visible =
          candidate.x + candidate.width > area.x + 80 &&
          candidate.x < area.x + area.width - 80 &&
          candidate.y + candidate.height > area.y + 80 &&
          candidate.y < area.y + area.height - 80;
        if (!visible) return { width: candidate.width, height: candidate.height };
      }
      return candidate;
    }
  } catch {
    // Use default window size on first launch.
  }
  return { width: 1200, height: 800 };
}

function saveBounds(win) {
  if (!boundsPath || !win || win.isDestroyed() || win.isMinimized() || win.isFullScreen()) return;
  try {
    const tmp = boundsPath + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(win.getBounds()), { mode: 0o600 });
    fs.renameSync(tmp, boundsPath);
  } catch {
    // Non-critical persistence error.
  }
}

function showWindow(webPreferences, allowNavigation, openBrowser) {
  const previous = currentWindow;
  const savedBounds = loadBounds();
  const isMac = process.platform === 'darwin';
  const win = new BrowserWindow({
    title: 'SongArr',
    ...savedBounds,
    minWidth: 400,
    minHeight: 440,
    show: false,
    backgroundColor: '#11131e',
    icon: path.join(__dirname, 'icon.png'),
    webPreferences: { ...preferences, ...webPreferences }
  });
  currentWindow = win;

  const showFallback = setTimeout(() => {
    if (!win.isDestroyed() && !win.isVisible()) win.show();
  }, 4000);
  win.once('ready-to-show', () => {
    clearTimeout(showFallback);
    if (!win.isDestroyed()) win.show();
  });

  let saveTimer;
  const scheduleBoundsSave = () => {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => saveBounds(win), 400);
  };
  win.on('resize', scheduleBoundsSave);
  win.on('move', scheduleBoundsSave);

  win.on('close', (event) => {
    saveBounds(win);
    if (isMac && !isQuitting && allowNavigation !== null) {
      event.preventDefault();
      win.hide();
    }
  });

  win.on('closed', () => {
    clearTimeout(showFallback);
    clearTimeout(saveTimer);
    if (currentWindow === win) currentWindow = undefined;
  });

  const restrictNavigation = (event) => {
    if (openBrowser?.(event.url)) {
      event.preventDefault();
      void shell.openExternal(event.url).catch(() => {});
    } else if (!allowNavigation || !allowNavigation(event.url)) {
      event.preventDefault();
    }
  };
  win.webContents.on('will-navigate', restrictNavigation);
  win.webContents.on('will-redirect', restrictNavigation);
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (openBrowser?.(url)) void shell.openExternal(url).catch(() => {});
    return { action: 'deny' };
  });

  if (allowNavigation !== null) {
    win.webContents.on('did-fail-load', (_event, errorCode, _desc, _url, isMainFrame) => {
      if (!isMainFrame || errorCode === -3 || currentWindow !== win) return;
      showSetup('Could not reach your SongArr server. Check the address or your network and reconnect.');
    });
    win.webContents.on('render-process-gone', () => {
      if (currentWindow !== win) return;
      crashCount += 1;
      if (crashCount <= 1) {
        showSongArr();
      } else {
        crashCount = 0;
        showSetup('SongArr restarted after an unexpected renderer error. Reconnect to continue.');
      }
    });
  }

  previous?.destroy();
  return win;
}

function showSetup(message = '') {
  setupMessage = message;
  const win = showWindow({
    preload: path.join(__dirname, 'setup-preload.cjs')
  }, null);
  void win.loadFile(setupPath);
}

function showSongArr() {
  if (!serverUrl) {
    showSetup();
    return;
  }
  const origin = serverUrl;
  const win = showWindow(
    { partition: 'persist:songarr' },
    (url) => {
      try {
        return new URL(url).origin === origin;
      } catch {
        return false;
      }
    },
    (url) => {
      try {
        const link = new URL(url);
        return link.origin === origin && ['/auth/link', '/setup'].includes(link.pathname);
      } catch {
        return false;
      }
    }
  );
  void win.loadURL(origin + '/listen?client=embedded').catch(() => {
    if (currentWindow === win) {
      showSetup('Could not open SongArr. Check the address and your connection to the server.');
    }
  });
}

function triggerWebAction(js) {
  if (!currentWindow || currentWindow.isDestroyed()) return;
  void currentWindow.webContents.executeJavaScript(js).catch(() => {});
}

function registerMediaKeys() {
  try {
    globalShortcut.register('MediaPlayPause', () => {
      triggerWebAction(`
        (() => {
          const btn = document.querySelector('button[aria-label="Play"], button[aria-label="Pause"]');
          if (btn) { btn.click(); return; }
          const audio = document.querySelector('audio');
          if (audio) { audio.paused ? audio.play() : audio.pause(); }
        })()
      `);
    });
    globalShortcut.register('MediaNextTrack', () => {
      triggerWebAction(`document.querySelector('button[aria-label="Next track"]')?.click()`);
    });
    globalShortcut.register('MediaPreviousTrack', () => {
      triggerWebAction(`document.querySelector('button[aria-label="Previous track"]')?.click()`);
    });
  } catch {
    // Global media shortcuts may be unavailable on some Wayland/Linux sessions.
  }
}

function isSetupFrame(event) {
  const frame = event.senderFrame;
  return frame && event.sender === currentWindow?.webContents &&
    frame === event.sender.mainFrame && frame.url === setupUrl;
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!currentWindow) showSongArr();
    else {
      if (currentWindow.isMinimized()) currentWindow.restore();
      currentWindow.show();
      currentWindow.focus();
    }
  });
  app.on('before-quit', () => {
    isQuitting = true;
  });
  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
  });
  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
  app.on('activate', () => {
    if (!currentWindow) showSongArr();
    else {
      currentWindow.show();
      currentWindow.focus();
    }
  });

  app.whenReady().then(() => {
    settingsPath = path.join(app.getPath('userData'), 'server.json');
    boundsPath = path.join(app.getPath('userData'), 'window-bounds.json');
    try {
      serverUrl = normalizeServer(JSON.parse(fs.readFileSync(settingsPath, 'utf8')).url);
    } catch {
      // Start with the connection form if no valid address was saved.
    }

    const serverSession = session.fromPartition('persist:songarr');
    serverSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    serverSession.setPermissionCheckHandler(() => false);

    Menu.setApplicationMenu(Menu.buildFromTemplate([
      {
        label: 'SongArr',
        submenu: [
          { label: 'Change Server…', accelerator: 'CmdOrCtrl+,', click: () => showSetup() },
          {
            label: 'Clear Cache & Reload',
            accelerator: 'CmdOrCtrl+Shift+R',
            click: () => {
              if (!currentWindow || currentWindow.isDestroyed()) return;
              void currentWindow.webContents.session.clearCache().finally(() => {
                if (currentWindow && !currentWindow.isDestroyed()) {
                  currentWindow.webContents.reloadIgnoringCache();
                }
              });
            }
          },
          { type: 'separator' },
          { role: 'hide' },
          { role: 'hideOthers' },
          { role: 'unhide' },
          { type: 'separator' },
          { role: 'quit' }
        ]
      },
      { role: 'editMenu' },
      { role: 'viewMenu' },
      { role: 'windowMenu' }
    ]));

    registerMediaKeys();

    ipcMain.handle('setup:read', (event) => {
      if (!isSetupFrame(event)) throw new Error('Invalid setup window.');
      return { url: serverUrl, message: setupMessage };
    });
    ipcMain.handle('setup:connect', (event, value) => {
      if (!isSetupFrame(event)) throw new Error('Invalid setup window.');
      let url;
      try {
        url = normalizeServer(value);
      } catch {
        throw new Error('Enter an address such as https://songarr.example.com or http://elite-omv:8688.');
      }
      try {
        const temporaryPath = settingsPath + '.tmp';
        fs.writeFileSync(temporaryPath, JSON.stringify({ url }), { mode: 0o600 });
        fs.renameSync(temporaryPath, settingsPath);
      } catch {
        throw new Error('SongArr could not save the server address.');
      }
      crashCount = 0;
      serverUrl = url;
      showSongArr();
    });
    showSongArr();
  });
}
