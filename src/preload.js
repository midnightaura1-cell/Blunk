const { contextBridge, ipcRenderer, webUtils } = require('electron');
const on = (ch, fn) => ipcRenderer.on(ch, (_e, ...a) => fn(...a));
contextBridge.exposeInMainWorld('nova', {
  openFolder: () => ipcRenderer.invoke('openFolder'),
  newProject: (n) => ipcRenderer.invoke('newProject', n),
  readDir: (d) => ipcRenderer.invoke('readDir', d),
  readFile: (p) => ipcRenderer.invoke('readFile', p),
  exists: (p) => ipcRenderer.invoke('exists', p),
  reveal: (p) => ipcRenderer.invoke('reveal', p),
  watch: (d) => ipcRenderer.send('watch', d),
  run: (o) => ipcRenderer.send('agent:run', o),
  stop: () => ipcRenderer.send('agent:stop'),
  pickFiles: (r) => ipcRenderer.invoke('pickFiles', r),
  importPaths: (r, files) => ipcRenderer.invoke('importPaths', r, files.map(f => webUtils.getPathForFile(f)).filter(Boolean)),
  importBytes: (r, n, b) => ipcRenderer.invoke('importBytes', r, n, b),
  openSafari: (u) => ipcRenderer.invoke('openSafari', u),
  engineCheck: () => ipcRenderer.invoke('engineCheck'),
  figmaStatus: () => ipcRenderer.invoke('figma:status'),
  figmaConnect: (m) => ipcRenderer.invoke('figma:connect', m),
  figmaDisconnect: () => ipcRenderer.invoke('figma:disconnect'),
  on
});
