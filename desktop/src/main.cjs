'use strict';
// IEM School Management, offline edition: the desktop app.
const fs = require('fs');
const path = require('path');
const { app, BrowserWindow, Menu, dialog, ipcMain, shell, session } = require('electron');
const { startStack } = require('./stack.cjs');
const { paths } = require('./paths.cjs');
const { offlineUrl, URL_PATTERNS } = require('./offline-urls.cjs');
const backup = require('./backup.cjs');
const { linkSchool } = require('./online.cjs');

// For testing only: keep the data somewhere else.
if (process.env.IEM_USER_DATA) app.setPath('userData', process.env.IEM_USER_DATA);

const APP_ROOT = path.join(__dirname, '..');
const DATA_DIR = path.join(app.getPath('userData'), 'data');
const STATE_FILE = path.join(app.getPath('userData'), 'state.json');
const LOG_FILE = path.join(app.getPath('userData'), 'iem.log');
const REMIND_DAYS = 7;

let stack = null;
let mainWindow = null;
let busyWindow = null;
let quitting = false;
let switching = true; // true while windows are being swapped (no window may be open for a moment)

function log(msg) {
  const line = `${new Date().toISOString()} ${msg}\n`;
  try { fs.appendFileSync(LOG_FILE, line); } catch { /* ignore */ }
  if (!app.isPackaged) process.stdout.write(line);
}

const readState = () => { try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch { return {}; } };
const writeState = (patch) => fs.writeFileSync(STATE_FILE, JSON.stringify({ ...readState(), ...patch }, null, 2));

function pageWindow(page, { width = 520, height = 560, query = {} } = {}) {
  const win = new BrowserWindow({
    width, height, resizable: false, show: false, autoHideMenuBar: true, title: 'IEM School Management',
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true },
  });
  win.loadFile(path.join(__dirname, 'pages', page), { query });
  win.once('ready-to-show', () => win.show());
  return win;
}

function showBusy(message) {
  if (busyWindow && !busyWindow.isDestroyed()) {
    busyWindow.webContents.send('busy-message', message);
    return;
  }
  busyWindow = pageWindow('busy.html', { width: 420, height: 220, query: { message } });
  busyWindow.setClosable(false);
}
function hideBusy() {
  if (busyWindow && !busyWindow.isDestroyed()) { busyWindow.setClosable(true); busyWindow.destroy(); }
  busyWindow = null;
}

/** First start: ask for the school (or restore a backup). Resolves with the school, or null after a restore. */
function runSetup() {
  return new Promise((resolve, reject) => {
    const win = pageWindow('setup.html', { width: 560, height: 720 });
    const done = (value) => { ipcMain.removeHandler('setup:link'); ipcMain.removeHandler('setup:restore'); resolve(value); setImmediate(() => win.destroy()); };
    ipcMain.handle('setup:link', async (_e, login) => {
      try {
        const school = await linkSchool(login || {});
        done(school);
        return { ok: true };
      } catch (e) {
        return { error: e.message };
      }
    });
    ipcMain.handle('setup:restore', async (_e, { file, password }) => {
      try {
        await backup.restoreBackup({ file, password, dataDir: DATA_DIR });
        done(null);
        return { ok: true };
      } catch (e) {
        return { error: e.message };
      }
    });
    win.on('closed', () => { if (!quitting) reject(new Error('setup-cancelled')); });
  });
}

ipcMain.handle('backups:list', () => backup.listBackups().map((b) => ({ file: b.file, school: b.school, createdAt: b.createdAt })));
ipcMain.handle('backups:choose', async () => {
  const r = await dialog.showOpenDialog({ title: 'Choose an IEM backup', filters: [{ name: 'IEM backup', extensions: ['iembak'] }], properties: ['openFile'] });
  return r.canceled ? null : r.filePaths[0];
});

async function start(school) {
  showBusy('Starting IEM...');
  stack = await startStack({ ...paths(APP_ROOT), dataDir: DATA_DIR, school, version: app.getVersion(), log });
  hideBusy();
}

function openMain() {
  mainWindow = new BrowserWindow({
    width: 1366, height: 860, show: false, title: 'IEM School Management',
    webPreferences: { contextIsolation: true, sandbox: true },
  });
  mainWindow.maximize();
  mainWindow.loadURL(stack.url);
  mainWindow.once('ready-to-show', () => mainWindow.show());
  // Links to other websites open in the normal browser (when there is internet).
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith(stack.url)) return { action: 'allow' };
    if (/^https?:/.test(url)) shell.openExternal(url).catch(() => {});
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith(stack.url)) { e.preventDefault(); if (/^https?:/.test(url)) shell.openExternal(url).catch(() => {}); }
  });
}

/** Stops the database and writes a backup to the dongle (when it is plugged in). */
async function stopAndBackup(reason) {
  if (!stack) return { skipped: 'not running' };
  let hash = null;
  let school = '';
  try {
    const r = await stack.db.query('select name, password_hash from public.schools limit 1');
    hash = r.rows[0]?.password_hash || null;
    school = r.rows[0]?.name || '';
  } catch (e) { log(`backup: ${e.message}`); }
  await stack.stop();
  stack = null;
  const dongle = backup.findDongles()[0];
  if (!dongle) { log(`backup skipped (${reason}): IEM USB not plugged in`); return { skipped: 'no-dongle' }; }
  if (!hash) return { skipped: 'no-password' };
  showBusy('Saving a backup to the IEM USB... Do not unplug it.');
  try {
    const file = await backup.createBackup({ dataDir: DATA_DIR, dongleRoot: dongle, schoolPasswordHash: hash, school });
    writeState({ lastBackupAt: new Date().toISOString(), lastBackupFile: file });
    log(`backup saved: ${file}`);
    return { file };
  } catch (e) {
    log(`backup failed: ${e.message}`);
    return { error: e.message };
  } finally {
    hideBusy();
  }
}

async function backupNow() {
  if (!backup.findDongles().length) {
    dialog.showMessageBox(mainWindow, { type: 'warning', message: 'Plug in the IEM USB first.', detail: 'The backup is saved on the IEM USB stick.' });
    return;
  }
  switching = true;
  const r = await stopAndBackup('menu');
  await start();
  mainWindow.loadURL(stack.url);
  switching = false;
  if (r.file) dialog.showMessageBox(mainWindow, { type: 'info', message: 'Backup saved on the IEM USB.' });
  else if (r.skipped === 'no-password') dialog.showMessageBox(mainWindow, { type: 'warning', message: 'Log in once and set the school password first.' });
  else dialog.showMessageBox(mainWindow, { type: 'error', message: 'The backup could not be saved.', detail: r.error || '' });
}

async function prepareUsb() {
  const r = await dialog.showOpenDialog(mainWindow, { title: 'Choose the IEM USB stick', properties: ['openDirectory'] });
  if (r.canceled) return;
  backup.prepareDongle(r.filePaths[0]);
  dialog.showMessageBox(mainWindow, { type: 'info', message: 'This USB is now the IEM USB.', detail: 'Backups are saved on it each time IEM closes.' });
}

async function restoreFromMenu() {
  const ok = await dialog.showMessageBox(mainWindow, {
    type: 'warning', buttons: ['Cancel', 'Restore'], defaultId: 0, cancelId: 0,
    message: 'Replace the data on this PC with a backup?',
    detail: 'IEM will close, restore the backup you choose, and open again. The current data is kept in a folder next to it, just in case.',
  });
  if (ok.response !== 1) return;
  switching = true;
  await stopAndBackup('before restore');
  mainWindow.hide();
  const win = pageWindow('setup.html', { width: 560, height: 720, query: { mode: 'restore' } });
  await new Promise((resolve) => {
    ipcMain.handle('setup:restore', async (_e, { file, password }) => {
      try { await backup.restoreBackup({ file, password, dataDir: DATA_DIR }); ipcMain.removeHandler('setup:restore'); resolve(); setImmediate(() => win.destroy()); return { ok: true }; } catch (e) { return { error: e.message }; }
    });
    win.on('closed', () => { ipcMain.removeHandler('setup:restore'); resolve(); });
  });
  await start();
  mainWindow.loadURL(stack.url);
  mainWindow.show();
  switching = false;
}

function buildMenu() {
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(process.platform === 'darwin' ? [{ role: 'appMenu' }] : []),
    {
      label: 'IEM',
      submenu: [
        { label: 'Back up now', click: () => backupNow().catch((e) => log(e.message)) },
        { label: 'Restore from a backup...', click: () => restoreFromMenu().catch((e) => log(e.message)) },
        { type: 'separator' },
        { label: 'Prepare a USB stick as the IEM USB...', click: () => prepareUsb().catch((e) => log(e.message)) },
        { label: 'Open the data folder', click: () => shell.openPath(app.getPath('userData')) },
        { type: 'separator' },
        { role: 'quit', label: 'Quit IEM' },
      ],
    },
    { role: 'editMenu' },
    { label: 'View', submenu: [{ role: 'reload' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }] },
    { label: 'Help', submenu: [{ label: `IEM School Management ${app.getVersion()}`, enabled: false }, { label: 'Show the log file', click: () => shell.showItemInFolder(LOG_FILE) }] },
  ]));
}

function remindBackup() {
  const last = readState().lastBackupAt;
  const days = last ? (Date.now() - new Date(last).getTime()) / 86400000 : Infinity;
  if (days < REMIND_DAYS) return;
  dialog.showMessageBox(mainWindow, {
    type: 'info',
    message: last ? `The last backup was ${Math.floor(days)} days ago.` : 'No backup has been saved yet.',
    detail: 'Plug in the IEM USB. A backup is saved on it each time IEM closes, or choose IEM > Back up now.',
  });
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => { if (mainWindow) { if (mainWindow.isMinimized()) mainWindow.restore(); mainWindow.focus(); } });

  app.whenReady().then(async () => {
    buildMenu();
    session.defaultSession.webRequest.onBeforeRequest({ urls: URL_PATTERNS }, (details, cb) => {
      cb(stack ? { redirectURL: offlineUrl(details.url, stack.url) } : { cancel: true });
    });
    try {
      const firstRun = !fs.existsSync(path.join(DATA_DIR, 'pg', 'PG_VERSION'));
      const school = firstRun ? await runSetup() : undefined;
      await start(school || undefined);
      openMain();
      switching = false;
      setTimeout(remindBackup, 4000);
    } catch (e) {
      hideBusy();
      if (e.message === 'setup-cancelled') { app.exit(0); return; }
      log(`start failed: ${e.stack || e.message}`);
      dialog.showErrorBox('IEM could not start', `${e.message}\n\nThe log file is at:\n${LOG_FILE}`);
      app.exit(1);
    }
  });

  app.on('before-quit', (e) => {
    if (quitting) return;
    quitting = true;
    e.preventDefault();
    if (mainWindow && !mainWindow.isDestroyed()) mainWindow.hide();
    stopAndBackup('closing').catch((err) => log(`closing: ${err.message}`)).finally(() => app.exit(0));
  });
  app.on('window-all-closed', () => { if (!switching) app.quit(); });
}
