'use strict';
// IEM School Management, offline edition: the desktop app.
const fs = require('fs');
const path = require('path');
const { app, BrowserWindow, Menu, dialog, ipcMain, shell, session } = require('electron');
const { startStack } = require('./stack.cjs');
const { paths } = require('./paths.cjs');
const { offlineUrl, URL_PATTERNS } = require('./offline-urls.cjs');
const backup = require('./backup.cjs');
const dongle = require('./dongle.cjs');
const { linkSchool, checkIn } = require('./online.cjs');
const { createLicence, isChange } = require('./licence.cjs');
const { send, readJson } = require('./http-util.cjs');

// For testing only: keep the data somewhere else.
if (process.env.IEM_USER_DATA) app.setPath('userData', process.env.IEM_USER_DATA);

const APP_ROOT = path.join(__dirname, '..');
const DATA_DIR = path.join(app.getPath('userData'), 'data');
const STATE_FILE = path.join(app.getPath('userData'), 'state.json');
const LOG_FILE = path.join(app.getPath('userData'), 'iem.log');
const REMIND_DAYS = 7;
const USB_POLL_MS = 4000;
const CHECK_IN_MS = 6 * 60 * 60 * 1000;
const READ_ONLY_MESSAGE = 'IEM is read-only because the licence has ended. Ask IEM to renew, then connect to the internet or enter the code from IEM.';

let stack = null;
let mainWindow = null;
let busyWindow = null;
let quitting = false;
let switching = true; // true while windows are being swapped (no window may be open for a moment)
let licence = null;    // the licence store (see licence.cjs); null until the database runs
let usbWindow = null;
let licenceWindow = null;

function log(msg) {
  const line = `${new Date().toISOString()} ${msg}\n`;
  try { fs.appendFileSync(LOG_FILE, line); } catch { /* ignore */ }
  if (!app.isPackaged) process.stdout.write(line);
}

const readState = () => { try { return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); } catch { return {}; } };
const writeState = (patch) => fs.writeFileSync(STATE_FILE, JSON.stringify({ ...readState(), ...patch }, null, 2));

function pageWindow(page, { width = 520, height = 560, query = {}, parent = null } = {}) {
  const win = new BrowserWindow({
    width, height, resizable: false, show: false, autoHideMenuBar: true, title: 'IEM School Management',
    ...(parent ? { parent, modal: true } : {}),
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
        const stick = await dongle.first();
        if (!stick) return { error: 'Plug in the IEM USB first.' };
        const school = await linkSchool(login || {}, { dongle: stick, version: app.getVersion() });
        school.dongle = stick;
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

// ---------------------------------------------------------------------------
// Licence
// ---------------------------------------------------------------------------
const licenceStatus = () => (licence ? licence.status() : { state: 'none', readOnly: true });

/** Picks up the latest licence from IEM (when there is internet). */
async function checkOnline() {
  const device = licence?.device();
  if (!device?.token) return { error: 'This PC is not registered with IEM yet.' };
  try {
    const usb = await dongle.check(device);
    const r = await checkIn(device.token, { dongle: usb.dongle, version: app.getVersion() });
    await licence.acceptOnline(r.licence, r.server_time);
    licence.noteCheck(true);
    log(`licence: checked online, paid until ${r.licence.paid_until || '(not set)'}`);
    return { ok: true, ...licence.status() };
  } catch (e) {
    licence?.noteCheck(false, e.message);
    log(`licence: check failed: ${e.message}`);
    return { error: e.message };
  }
}

async function applyCode(code) {
  try {
    const r = await licence.applyCode(code);
    log(`licence: code applied, paid until ${r.paidUntil}${r.changed ? '' : ' (no change)'}`);
    return r;
  } catch (e) {
    return { error: e.message };
  }
}

/** Local addresses for the notice bar inside the IEM window. */
async function licenceRoutes(req, res, p) {
  if (p === '/__iem/banner.js') {
    res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-cache' });
    res.end(fs.readFileSync(path.join(__dirname, 'pages', 'banner.js')));
    return true;
  }
  if (p === '/__iem/licence' && req.method === 'GET') {
    const st = licenceStatus();
    send(res, 200, { state: st.state, readOnly: st.readOnly, paidUntil: st.paidUntil, graceEnds: st.graceEnds, daysLeft: st.daysLeft });
    return true;
  }
  if (p === '/__iem/licence/code' && req.method === 'POST') {
    const body = await readJson(req).catch(() => ({}));
    send(res, 200, await applyCode(body.code));
    return true;
  }
  if (p === '/__iem/licence/check' && req.method === 'POST') {
    send(res, 200, await checkOnline());
    return true;
  }
  return false;
}

const guard = (method, area, subpath) => (licenceStatus().readOnly && isChange(method, area, subpath) ? READ_ONLY_MESSAGE : null);

async function start(school) {
  showBusy('Starting IEM...');
  stack = await startStack({
    ...paths(APP_ROOT), dataDir: DATA_DIR, school, version: app.getVersion(), log, guard, routes: licenceRoutes,
  });
  licence = createLicence({ db: stack.db, log });
  await licence.load();
  if (school?.link) await licence.link(school.link, school.dongle);
  await licence.tick();
  hideBusy();
}

// ---------------------------------------------------------------------------
// The IEM USB: IEM works only while the school's own stick is plugged in.
// ---------------------------------------------------------------------------
async function usbStatus() {
  if (!licence) {
    const found = dongle.pluggedIn().length > 0;
    return { ok: false, found, reason: found ? null : 'none' };
  }
  const device = licence.device();
  const r = await dongle.check(device);
  if (r.ok) return { ok: true, found: true, reason: null };
  if (r.reason === 'none') return { ok: false, found: false, reason: 'none' };
  return { ok: false, found: true, reason: device?.token ? 'other' : 'unlinked' };
}

function openUsbWindow(parent) {
  if (usbWindow && !usbWindow.isDestroyed()) return;
  usbWindow = pageWindow('usb.html', { width: 500, height: 520, parent });
  usbWindow.setClosable(false);
  usbWindow.on('closed', () => { usbWindow = null; });
}
function closeUsbWindow() {
  if (usbWindow && !usbWindow.isDestroyed()) { usbWindow.setClosable(true); usbWindow.destroy(); }
  usbWindow = null;
}

/** Before the main window opens: wait until the school's IEM USB is plugged in. */
async function waitForUsb() {
  if ((await usbStatus()).ok) return;
  log('waiting for the IEM USB');
  openUsbWindow(null);
  while (!(await usbStatus()).ok) await new Promise((r) => setTimeout(r, 2000));
  closeUsbWindow();
}

/** While IEM is open: lock the window when the IEM USB is taken out. */
function watchUsb() {
  let checking = false;
  setInterval(async () => {
    if (checking || switching || !stack || !mainWindow || mainWindow.isDestroyed()) return;
    checking = true;
    try {
      const st = await usbStatus();
      if (!st.ok && !usbWindow) {
        log(`IEM USB missing (${st.reason}): window locked`);
        mainWindow.setEnabled(false);
        openUsbWindow(mainWindow);
      } else if (st.ok && usbWindow) {
        closeUsbWindow();
        mainWindow.setEnabled(true);
        mainWindow.focus();
      }
    } finally { checking = false; }
  }, USB_POLL_MS);
}

ipcMain.handle('usb:status', () => usbStatus());
ipcMain.handle('usb:prepare', async (e) => {
  const win = BrowserWindow.fromWebContents(e.sender);
  const r = await dialog.showOpenDialog(win, { title: 'Choose the new IEM USB stick', properties: ['openDirectory'] });
  if (r.canceled) return null;
  try { backup.prepareDongle(r.filePaths[0]); } catch (err) { return { error: `Could not use this stick: ${err.message}` }; }
  dongle.forget();
  return usbStatus();
});
ipcMain.handle('usb:register', async (_e, password) => {
  try {
    if (!stack || !licence) return { error: 'IEM is still starting. Try again in a moment.' };
    const stick = await dongle.first();
    if (!stick) return { error: 'Plug in the IEM USB first.' };
    const row = (await stack.db.query('select id, name, slug from public.schools limit 1')).rows[0];
    if (!row) return { error: 'There is no school on this PC.' };
    const linked = await linkSchool({ name: row.name, slug: row.slug, password }, { dongle: stick, version: app.getVersion(), previousToken: licence.device()?.token });
    if (linked.id !== row.id) return { error: 'The school online is not the same school as on this PC. Please contact IEM.' };
    await licence.link(linked.link, stick);
    log(`IEM USB registered (${stick.id})`);
    return { ok: true };
  } catch (err) {
    return { error: err.message };
  }
});
ipcMain.handle('licence:status', () => licenceStatus());
ipcMain.handle('licence:code', (_e, code) => applyCode(code));
ipcMain.handle('licence:check', () => checkOnline());
ipcMain.handle('app:quit', () => { closeUsbWindow(); app.quit(); });

function showLicence() {
  if (licenceWindow && !licenceWindow.isDestroyed()) { licenceWindow.focus(); return; }
  licenceWindow = pageWindow('licence.html', { width: 480, height: 600, parent: mainWindow });
  licenceWindow.on('closed', () => { licenceWindow = null; });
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
        { label: 'Licence...', click: () => showLicence() },
        { type: 'separator' },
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
      await waitForUsb();
      openMain();
      switching = false;
      watchUsb();
      checkOnline();
      setInterval(() => { if (stack && licence) checkOnline(); }, CHECK_IN_MS);
      setInterval(() => { if (stack && licence) licence.tick().catch(() => {}); }, 10 * 60 * 1000);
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
