// AttendSure Desktop - Minimal Sandboxed Preload Bridge
// File: D:\AttendSure\web\electron\preload.cjs

'use strict';

const { contextBridge, ipcRenderer } = require('electron');

function readAppVersion() {
  const prefix = '--attendsure-app-version=';
  const match = process.argv.find((arg) => typeof arg === 'string' && arg.startsWith(prefix));
  return match ? match.slice(prefix.length) : '1.0.0';
}

const attendSureDesktop = Object.freeze({
  isDesktopApp: true,
  platform: process.platform,
  appVersion: readAppVersion(),
  printPage: () => ipcRenderer.invoke('attendsure:print-page'),
  printHtml: (html) => ipcRenderer.invoke('attendsure:print-html', html),
});

contextBridge.exposeInMainWorld('attendSureDesktop', attendSureDesktop);
