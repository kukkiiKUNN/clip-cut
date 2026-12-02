// ===== アプリ本体（裏側）=====
// ウィンドウを作ったり、ファイルを選んだり、書き出し・アップデートを担当する

const { app, BrowserWindow, ipcMain, dialog, shell, Menu } = require('electron')
const path = require('path')
const fs = require('fs')
const exporter = require('./exporter')
const projects = require('./projects')
const thumbs = require('./thumbs')
const preview = require('./preview')
const captions = require('./captions')
const os = require('os')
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
      preload: path.join(__dirname, 'preload.js'),
      backgroundThrottling: false // 別ウィンドウで見てるときも、再生を止めないように
    }
  })

  // 別ウィンドウ（プレビュー・道具）を開けるようにする
  win.webContents.setWindowOpenHandler(({ frameName }) => {
    const size = frameName === 'preview' ? { width: 960, height: 640 } : { width: 520, height: 760 }
    return {
      action: 'allow',
      overrideBrowserWindowOptions: {
        ...size,
        minWidth: 280,
        minHeight: 240,
        backgroundColor: '#0f0f11',
        title: frameName === 'preview' ? 'ClipCut プレビュー' : 'ClipCut 道具'
      }
    }
  })

  // メインのウィンドウを閉じたら、別ウィンドウもいっしょに終わる
  win.on('closed', () => app.quit())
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
        { label: '新しいプロジェクト', accelerator: 'CmdOrCtrl+N', click: () => tell('new-project') },
        { label: 'プロジェクト一覧に戻る', click: () => tell('home') },
        { label: '保存フォルダを開く', click: () => projects.openHome() },
        { type: 'separator' },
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

// ===== プロジェクト =====

ipcMain.handle('list-projects', () => projects.list())
ipcMain.handle('save-project', (event, data) => projects.save(data))
ipcMain.handle('delete-project', (event, id) => projects.remove(id))
ipcMain.handle('open-home', () => projects.openHome())

// アプリを閉じる直前用（すぐ保存）
ipcMain.on('save-project-now', (event, data) => {
  projects.save(data)
  event.returnValue = true
})

// タイムライン用の静止画
ipcMain.handle('make-thumbs', (event, file, length) => thumbs.make(file, length))

// ハイライト用の音の大きさ・自動字幕
ipcMain.handle('loudness', (event, file) => captions.loudness(file))
ipcMain.handle('make-captions', (event, job) => captions.make(job, (p) => win.webContents.send('caption-progress', p)))

// モーションブラーのプレビュー用動画
ipcMain.handle('make-blur-preview', (event, job) => preview.make(job))

// テキストの画像を保存して、ffmpeg用のリストを作る
// frames = [{ png: 画像データ, dur: 何秒出すか }]
const textFolder = path.join(os.tmpdir(), 'clipcut-text-' + process.pid)
ipcMain.handle('clear-text-layers', () => fs.rmSync(textFolder, { recursive: true, force: true }))
ipcMain.handle('save-text-layer', (event, index, frames) => {
  const dir = path.join(textFolder, String(index))
  fs.mkdirSync(dir, { recursive: true })
  let list = 'ffconcat version 1.0\n'
  frames.forEach((f, i) => {
    const name = String(i).padStart(5, '0') + '.png'
    fs.writeFileSync(path.join(dir, name), Buffer.from(f.png))
    list += `file '${name}'\nduration ${f.dur.toFixed(6)}\n`
  })
  // 最後の1枚はもう一回書かないと、時間が反映されない（ffmpegのくせ）
  list += `file '${String(frames.length - 1).padStart(5, '0')}.png'\n`
  const listFile = path.join(dir, 'list.txt')
  fs.writeFileSync(listFile, list)
  return listFile
})

// 見つからない動画ファイルを探す
ipcMain.handle('missing-files', (event, paths) => paths.filter((p) => !fs.existsSync(p)))

// 動画ファイルを選ぶ
ipcMain.handle('pick-videos', async () => {
  const result = await dialog.showOpenDialog(win, {
    title: '動画・音楽を選ぶ',
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: '動画・音楽', extensions: ['mp4', 'mov', 'm4v', 'mkv', 'webm', 'mp3', 'm4a', 'wav', 'aac', 'ogg', 'flac'] }]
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
ipcMain.handle('list-releases', () => updater.list())

ipcMain.handle('do-update', () => {
  return updater.install((percent) => {
    win.webContents.send('update-progress', percent)
  })
})
