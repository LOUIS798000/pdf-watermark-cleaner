const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  getEngineUrl: () => ipcRenderer.invoke('engine:get-url'),
  openPdfDialog: () => ipcRenderer.invoke('dialog:open-pdf'),
  openMultiPdfDialog: () => ipcRenderer.invoke('dialog:open-multi-pdf'),
  savePdfDialog: (defaultPath) => ipcRenderer.invoke('dialog:save-pdf', defaultPath),
  showItemInFolder: (filePath) => ipcRenderer.invoke('shell:show-in-folder', filePath),
  openFileExternal: (filePath) => ipcRenderer.invoke('shell:open-file', filePath),
  loadPresets: () => ipcRenderer.invoke('presets:load'),
  savePresets: (presets) => ipcRenderer.invoke('presets:save', presets),
  getPathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file);
    } catch (_) {
      return file?.path || '';
    }
  },
});
