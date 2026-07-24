const { contextBridge, ipcRenderer } = require('electron')

contextBridge.exposeInMainWorld('quietShelf', {
  windowAction: action => ipcRenderer.invoke('window:action', action),
  onWindowFocusChanged: listener => {
    const handler = (_event, focused) => listener(focused)
    ipcRenderer.on('window:focus-changed', handler)
    return () => ipcRenderer.removeListener('window:focus-changed', handler)
  },
  getLibrary: () => ipcRenderer.invoke('library:get'),
  refreshLibrary: () => ipcRenderer.invoke('library:refresh'),
  cancelLibraryRefresh: () => ipcRenderer.invoke('library:cancel-refresh'),
  onLibraryIndexProgress: listener => {
    const handler = (_event, progress) => listener(progress)
    ipcRenderer.on('library:index-progress', handler)
    return () => ipcRenderer.removeListener('library:index-progress', handler)
  },
  readBook: id => ipcRenderer.invoke('library:read', id),
  bookUrl: id => ipcRenderer.invoke('library:url', id),
  revealBook: id => ipcRenderer.invoke('library:reveal-book', id),
  copyText: value => ipcRenderer.invoke('clipboard:write', value),
  chooseRoot: () => ipcRenderer.invoke('library:choose-root'),
  removeRoot: target => ipcRenderer.invoke('library:remove-root', target),
  chooseStructuredCatalog: () => ipcRenderer.invoke('library:choose-structured-catalog'),
  removeStructuredCatalog: () => ipcRenderer.invoke('library:remove-structured-catalog'),
  getAiConfig: () => ipcRenderer.invoke('ai:get-config'),
  saveAiConfig: config => ipcRenderer.invoke('ai:save-config', config),
  approveAiEndpoint: config => ipcRenderer.invoke('ai:approve-endpoint', config),
  askAi: input => ipcRenderer.invoke('ai:ask', input),
  reportDiagnostic: input => ipcRenderer.invoke('diagnostic:record', input),
})
