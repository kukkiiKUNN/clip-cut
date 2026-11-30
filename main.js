// ===== アプリ本体（裏側）=====
// ウィンドウを作ったり、ファイルを選んだり、書き出し・アップデートを担当する

const { app, BrowserWindow, ipcMain, dialog, shell, Menu } = require('electron')
const path = require('path')
const exporter = require('./exporter')
const updater = require('./updater')

let win = null

function makeWindow() {
  win = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 960,
    minHeight: 640,
    backgroundColor: '#0b0c10',
    titleBarStyle: 'hiddenInset',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js')
    }
  })
  win.loadFile(path.join(__dirname, 'src', 'index.html'))
}

// メニューのボタン → 画面側に「これ押されたよ」と伝える
function tell(name) {
  if (win) win.webContents.send('menu', name)
}

function makeMenu() {
  const menu = Menu.buildFromTemplate([
    {
      label: 'ClipCut',
      submenu: [
        { role: 'about', label: 'ClipCutについて' },
        { label: 'アップデートを確認', click: () => tell('check-update') },
        { type: 'separator' },
        { role: 'hide', label: 'ClipCutを隠す' },
        { role: 'quit', label: 'ClipCutを終了' }
      ]
    },
    {
      label: 'ファイル',
      submenu: [
        { label: '動画を読み込む…', accelerator: 'CmdOrCtrl+O', click: () => tell('open') },
        { label: '書き出す…', accelerator: 'CmdOrCtrl+E', click: () => tell('export') }
      ]
    },
    {
      label: '編集',
      submenu: [
        { label: '元に戻す', accelerator: 'CmdOrCtrl+Z', click: () => tell('undo') },
        { label: 'やり直す', accelerator: 'Shift+CmdOrCtrl+Z', click: () => tell('redo') }
      ]
    },
    {
      label: '表示',
      submenu: [
        { role: 'togglefullscreen', label: 'フルスクリーン' },
        { role: 'reload', label: '再読み込み' },
        { role: 'toggleDevTools', label: '開発者ツール' }
      ]
    }
  ])
  Menu.setApplicationMenu(menu)
}

app.whenReady().then(() => {
  makeMenu()
  makeWindow()
})

app.on('window-all-closed', () => app.quit())

// ===== 画面側からのお願いを受け取る =====

ipcMain.handle('get-version', () => app.getVersion())

// 動画ファイルを選ぶ
ipcMain.handle('pick-videos', async () => {
  const result = await dialog.showOpenDialog(win, {
    title: '動画を選ぶ',
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: '動画', extensions: ['mp4', 'mov', 'm4v', 'mkv', 'webm'] }]
  })
  return result.canceled ? [] : result.filePaths
})

// 書き出し
ipcMain.handle('export', async (event, clips, options) => {
  const result = await dialog.showSaveDialog(win, {
    title: '書き出し先',
    defaultPath: 'clip.mp4',
    filters: [{ name: 'MP4動画', extensions: ['mp4'] }]
  })
  if (result.canceled) return { ok: false, canceled: true }

  return exporter.run(clips, options, result.filePath, (percent) => {
    win.webContents.send('export-progress', percent)
  })
})

ipcMain.handle('cancel-export', () => exporter.stop())

ipcMain.handle('show-file', (event, filePath) => shell.showItemInFolder(filePath))

// アップデート
ipcMain.handle('check-update', () => updater.check())

ipcMain.handle('do-update', () => {
  return updater.install((percent) => {
    win.webContents.send('update-progress', percent)
  })
})
