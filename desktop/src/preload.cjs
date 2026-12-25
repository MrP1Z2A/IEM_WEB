'use strict';
// The small bridge between the setup pages and the app.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('iem', {
  linkSchool: (login) => ipcRenderer.invoke('setup:link', login),
  restore: (file, password) => ipcRenderer.invoke('setup:restore', { file, password }),
  listBackups: () => ipcRenderer.invoke('backups:list'),
  chooseBackup: () => ipcRenderer.invoke('backups:choose'),
  onBusyMessage: (fn) => ipcRenderer.on('busy-message', (_e, msg) => fn(msg)),
});
