'use strict';

const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, callback) {
  if (typeof callback !== 'function') return () => {};
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('clipshelf', {
  platform: process.platform,

  listItems: () => ipcRenderer.invoke('items:list'),
  copyItem: (id) => ipcRenderer.invoke('items:copy', id),
  deleteItem: (id) => ipcRenderer.invoke('items:delete', id),
  togglePin: (id) => ipcRenderer.invoke('items:toggle-pin', id),
  clearHistory: () => ipcRenderer.invoke('items:clear'),

  getSettings: () => ipcRenderer.invoke('settings:get'),
  updateSettings: (patch) => ipcRenderer.invoke('settings:update', patch),
  openDataFolder: () => ipcRenderer.invoke('app:open-data-folder'),
  clearAllData: () => ipcRenderer.invoke('app:clear-data'),

  hideWindow: () => ipcRenderer.send('window:hide'),
  setView: (view) => ipcRenderer.send('ui:view', view),
  // 窗口固定在最上层（区别于 togglePin：那个是收藏条目）
  toggleAlwaysOnTop: () => ipcRenderer.invoke('window:toggle-pin'),

  onShown: (callback) => subscribe('window:shown', callback),
  onItemsChanged: (callback) => subscribe('items:changed', callback),
  onSettingsChanged: (callback) => subscribe('settings:changed', callback),
  onOpenSettings: (callback) => subscribe('ui:open-settings', callback)
});
