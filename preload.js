// ===== 画面と裏側をつなぐ橋 =====
// 画面（src/app.js）からは window.api.〇〇 で使える

const { contextBridge, ipcRenderer, webUtils } = require('electron')

contextBridge.exposeInMainWorld('api', {
  getVersion: () => ipcRenderer.invoke('get-version'),
  pickVideos: () => ipcRenderer.invoke('pick-videos'),

  listProjects: () => ipcRenderer.invoke('list-projects'),
  saveProject: (data) => ipcRenderer.invoke('save-project', data),
  saveProjectNow: (data) => ipcRenderer.sendSync('save-project-now', data),
  deleteProject: (id) => ipcRenderer.invoke('delete-project', id),
  missingFiles: (paths) => ipcRenderer.invoke('missing-files', paths),
  openHome: () => ipcRenderer.invoke('open-home'),
  makeThumbs: (file, length) => ipcRenderer.invoke('make-thumbs', file, length),
  makeBlurPreview: (job) => ipcRenderer.invoke('make-blur-preview', job),
  loudness: (file) => ipcRenderer.invoke('loudness', file),
  makeCaptions: (job) => ipcRenderer.invoke('make-captions', job),
  onCaptionProgress: (fn) => ipcRenderer.on('caption-progress', (e, p) => fn(p)),
  clearTextLayers: () => ipcRenderer.invoke('clear-text-layers'),
  saveTextLayer: (index, frames) => ipcRenderer.invoke('save-text-layer', index, frames),

  // ファイルの場所 → <video>で読める形に
  // （日本語やスペース、# が入った名前でも大丈夫なように変換）
  toUrl: (filePath) => 'file://' + filePath.split('/').map(encodeURIComponent).join('/'),
  // ドラッグされたファイル → ファイルの場所
  pathOf: (file) => webUtils.getPathForFile(file),

  exportVideo: (clips, options) => ipcRenderer.invoke('export', clips, options),
  cancelExport: () => ipcRenderer.invoke('cancel-export'),
  showFile: (filePath) => ipcRenderer.invoke('show-file', filePath),

  checkUpdate: () => ipcRenderer.invoke('check-update'),
  listReleases: () => ipcRenderer.invoke('list-releases'),
  doUpdate: () => ipcRenderer.invoke('do-update'),

  onExportProgress: (fn) => ipcRenderer.on('export-progress', (e, p) => fn(p)),
  onUpdateProgress: (fn) => ipcRenderer.on('update-progress', (e, p) => fn(p)),
  onMenu: (fn) => ipcRenderer.on('menu', (e, name) => fn(name))
})
