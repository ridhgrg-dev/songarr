const { app, BrowserWindow, Menu, ipcMain, screen, session, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const APP_VERSION = app.getVersion();
const setupPath = path.join(__dirname, 'setup.html');
const setupUrl = pathToFileURL(setupPath).href;
const preferences = { sandbox: true, contextIsolation: true, nodeIntegration: false };
let currentWindow;
let serverUrl = '';
let setupMessage = '';
let settingsPath;
let boundsPath;
let statePath;
let isQuitting = false;
let isSetupWindow = false;
let alwaysOnTop = false;
let miniPlayerMode = false;
let savedNormalBounds = null;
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
        raw.width >= 420 && raw.height >= 480) {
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
  return { width: 1320, height: 860 };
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

function shouldClearCacheForUpgrade() {
  if (!statePath) return false;
  try {
    const raw = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    if (raw.lastVersion === APP_VERSION) return false;
  } catch {
    // First launch or missing state file.
  }
  try {
    const tmp = statePath + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify({ lastVersion: APP_VERSION }), { mode: 0o600 });
    fs.renameSync(tmp, statePath);
  } catch {
    // Non-critical.
  }
  return true;
}

function showWindow(webPreferences, allowNavigation, openBrowser) {
  const previous = currentWindow;
  const savedBounds = loadBounds();
  const isMac = process.platform === 'darwin';
  const isWin = process.platform === 'win32';
  const win = new BrowserWindow({
    title: 'SongArr',
    ...savedBounds,
    minWidth: 420,
    minHeight: 480,
    show: false,
    backgroundColor: '#050810',
    alwaysOnTop,
    ...(isWin ? { backgroundMaterial: 'mica' } : {}),
    icon: path.join(__dirname, 'icon.png'),
    webPreferences: { ...preferences, ...webPreferences }
  });
  currentWindow = win;
  isSetupWindow = allowNavigation === null;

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
    if (event.isMainFrame === false) {
      if (!allowNavigation || !allowNavigation(event.url)) {
        event.preventDefault();
      }
      return;
    }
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
    win.webContents.on('did-finish-load', () => {
      if (win.isDestroyed()) return;
      crashCount = 0;
      // Clear any legacy embedded-mode flag left over from v0.6.0 so the full app shell renders.
      void win.webContents.executeJavaScript(`
        (() => {
          try {
            if (sessionStorage.getItem('songarr-player-mode')) {
              sessionStorage.removeItem('songarr-player-mode');
              if (location.pathname === '/listen') {
                location.replace('/');
              }
            }
          } catch {}
        })()
      `).catch(() => {});
    });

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
        // Open external links (YouTube, Last.fm, MusicBrainz, GitHub, etc.) in the default browser.
        return link.origin !== origin && ['http:', 'https:'].includes(link.protocol);
      } catch {
        return false;
      }
    }
  );
  // Load the full SongArr web application (Home, Discover, Library, Playlists, Requests, Settings, Profile).
  void win.loadURL(origin + '/').catch(() => {
    if (currentWindow === win) {
      showSetup('Could not open SongArr. Check the address and your connection to the server.');
    }
  });
}

function triggerWebAction(js) {
  if (!currentWindow || currentWindow.isDestroyed() || isSetupWindow) return;
  void currentWindow.webContents.executeJavaScript(js).catch(() => {});
}

function navigateInApp(routePath) {
  if (!currentWindow || currentWindow.isDestroyed() || isSetupWindow || !serverUrl) return;
  if (!currentWindow.isVisible()) currentWindow.show();
  currentWindow.focus();
  const safePath = JSON.stringify(routePath);
  triggerWebAction(`
    (() => {
      const target = ${safePath};
      const link = document.querySelector('a[href="' + target + '"]');
      if (link) { link.click(); return; }
      window.location.assign(target);
    })()
  `);
}

function playPause() {
  triggerWebAction(`
    (() => {
      const btn = document.querySelector('button[aria-label="Play"], button[aria-label="Pause"]');
      if (btn) { btn.click(); return; }
      const audio = document.querySelector('audio');
      if (audio) { audio.paused ? audio.play() : audio.pause(); }
    })()
  `);
}

function nextTrack() {
  triggerWebAction(`document.querySelector('button[aria-label="Next"], button[aria-label="Next track"]')?.click()`);
}

function previousTrack() {
  triggerWebAction(`document.querySelector('button[aria-label="Previous"], button[aria-label="Previous track"]')?.click()`);
}

function toggleNowPlayingStage() {
  triggerWebAction(`document.querySelector('button[aria-label="Expand Now Playing"], button[aria-label="Minimize Now Playing"]')?.click()`);
}

function toggleQueueDrawer() {
  triggerWebAction(`document.querySelector('button[aria-label="Toggle queue"], button[aria-label="Close queue"]')?.click()`);
}

function toggleEqualizerPanel() {
  triggerWebAction(`document.querySelector('button[aria-label="Toggle equalizer"], button[aria-label="Close equalizer"]')?.click()`);
}

function toggleLoveTrack() {
  triggerWebAction(`document.querySelector('button[aria-label="Add to Loved Tracks"], button[aria-label="Remove from Loved Tracks"]')?.click()`);
}

function cycleAbLoop() {
  triggerWebAction(`document.querySelector('button[aria-label="A-B section loop"]')?.click()`);
}

function toggleMiniPlayerMode() {
  if (!currentWindow || currentWindow.isDestroyed() || isSetupWindow) return;
  miniPlayerMode = !miniPlayerMode;
  if (miniPlayerMode) {
    savedNormalBounds = currentWindow.getBounds();
    currentWindow.setBounds({ width: 430, height: 680 }, true);
    currentWindow.setAlwaysOnTop(true);
    alwaysOnTop = true;
  } else {
    currentWindow.setAlwaysOnTop(false);
    alwaysOnTop = false;
    if (savedNormalBounds) {
      currentWindow.setBounds(savedNormalBounds, true);
      savedNormalBounds = null;
    } else {
      currentWindow.setBounds({ width: 1320, height: 860 }, true);
    }
  }
  buildMenus();
}

function clearCacheAndReload() {
  const targetSession = session.fromPartition('persist:songarr');
  void targetSession.clearCache().finally(() => {
    if (currentWindow && !currentWindow.isDestroyed() && !isSetupWindow) {
      currentWindow.webContents.reloadIgnoringCache();
    }
  });
}

function buildMenus() {
  const isMac = process.platform === 'darwin';
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {
      label: 'SongArr',
      submenu: [
        { label: `SongArr Desktop ${APP_VERSION}`, enabled: false },
        { type: 'separator' },
        { label: 'Change Server…', accelerator: 'CmdOrCtrl+Shift+,', click: () => showSetup() },
        { type: 'separator' },
        ...(isMac
          ? [{ role: 'hide' }, { role: 'hideOthers' }, { role: 'unhide' }, { type: 'separator' }]
          : []),
        { role: 'quit' }
      ]
    },
    { role: 'editMenu' },
    {
      label: 'Navigate',
      submenu: [
        { label: 'Home', accelerator: 'CmdOrCtrl+1', click: () => navigateInApp('/') },
        { label: 'Discover', accelerator: 'CmdOrCtrl+2', click: () => navigateInApp('/discover') },
        { label: 'Library', accelerator: 'CmdOrCtrl+3', click: () => navigateInApp('/library') },
        { label: 'Playlists', accelerator: 'CmdOrCtrl+4', click: () => navigateInApp('/playlists') },
        { label: 'Requests', accelerator: 'CmdOrCtrl+5', click: () => navigateInApp('/requests') },
        { label: 'Sonic Studio', accelerator: 'CmdOrCtrl+6', click: () => navigateInApp('/studio') },
        { label: 'Settings', accelerator: 'CmdOrCtrl+,', click: () => navigateInApp('/settings') },
        { label: 'Profile', accelerator: 'CmdOrCtrl+7', click: () => navigateInApp('/profile') },
        { type: 'separator' },
        {
          label: 'Back',
          accelerator: 'CmdOrCtrl+[',
          click: () => {
            if (currentWindow && !currentWindow.isDestroyed() && !isSetupWindow) {
              currentWindow.webContents.navigationHistory.goBack();
            }
          }
        },
        {
          label: 'Forward',
          accelerator: 'CmdOrCtrl+]',
          click: () => {
            if (currentWindow && !currentWindow.isDestroyed() && !isSetupWindow) {
              currentWindow.webContents.navigationHistory.goForward();
            }
          }
        }
      ]
    },
    {
      label: 'Playback',
      submenu: [
        { label: 'Play / Pause', click: playPause },
        { label: 'Next Track', accelerator: 'CmdOrCtrl+Alt+Right', click: nextTrack },
        { label: 'Previous Track', accelerator: 'CmdOrCtrl+Alt+Left', click: previousTrack },
        { type: 'separator' },
        { label: 'Expand / Minimize Now Playing', accelerator: 'CmdOrCtrl+Shift+N', click: toggleNowPlayingStage },
        { label: 'Love / Unlove Current Track', accelerator: 'CmdOrCtrl+Shift+L', click: toggleLoveTrack },
        { label: 'Set / Clear A–B Loop', accelerator: 'CmdOrCtrl+Shift+B', click: cycleAbLoop },
        { label: 'Toggle Up Next Queue', accelerator: 'CmdOrCtrl+Shift+Q', click: toggleQueueDrawer },
        { label: 'Equalizer & Audio FX', accelerator: 'CmdOrCtrl+Shift+E', click: toggleEqualizerPanel }
      ]
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { label: 'Clear Cache & Reload', accelerator: 'CmdOrCtrl+Shift+R', click: clearCacheAndReload },
        { type: 'separator' },
        {
          label: 'Mini Player Mode',
          type: 'checkbox',
          accelerator: 'CmdOrCtrl+Shift+M',
          checked: miniPlayerMode,
          click: toggleMiniPlayerMode
        },
        {
          label: 'Float on Top',
          type: 'checkbox',
          checked: alwaysOnTop,
          click: (menuItem) => {
            alwaysOnTop = menuItem.checked;
            if (currentWindow && !currentWindow.isDestroyed()) {
              currentWindow.setAlwaysOnTop(alwaysOnTop);
            }
          }
        },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' }
      ]
    },
    { role: 'windowMenu' }
  ]));

  if (isMac && app.dock) {
    app.dock.setMenu(Menu.buildFromTemplate([
      { label: 'Play / Pause', click: playPause },
      { label: 'Next Track', click: nextTrack },
      { label: 'Previous Track', click: previousTrack },
      { type: 'separator' },
      { label: 'Open Library', click: () => navigateInApp('/library') },
      { label: 'Open Requests', click: () => navigateInApp('/requests') }
    ]));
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

  app.whenReady().then(async () => {
    settingsPath = path.join(app.getPath('userData'), 'server.json');
    boundsPath = path.join(app.getPath('userData'), 'window-bounds.json');
    statePath = path.join(app.getPath('userData'), 'desktop-state.json');
    try {
      serverUrl = normalizeServer(JSON.parse(fs.readFileSync(settingsPath, 'utf8')).url);
    } catch {
      // Start with the connection form if no valid address was saved.
    }

    session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    session.defaultSession.setPermissionCheckHandler(() => false);

    const serverSession = session.fromPartition('persist:songarr');
    serverSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    serverSession.setPermissionCheckHandler(() => false);

    if (shouldClearCacheForUpgrade()) {
      try {
        await serverSession.clearCache();
      } catch {
        // Non-critical.
      }
    }

    buildMenus();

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
      setImmediate(() => showSongArr());
    });
    showSongArr();
  });
}
