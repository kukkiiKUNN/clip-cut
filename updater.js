// ===== アップデート担当 =====
// GitHubのReleaseに新しいバージョンがあるか調べて、あったら入れ替える
//
// ふつうは「コードの部分（app.asar・1MBくらい）」だけダウンロードして入れ替える（速い）
// Electron や ffmpeg が変わったときだけ、アプリまるごと（zip・130MBくらい）

const { app, net } = require('electron')
const { spawn } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { REPO } = require('./settings')

let found = null // 見つけたアップデート { release, version, small, file }

// "0.2.0" が "0.1.5" より新しい？
function isNewer(a, b) {
  const x = a.split('.').map(Number)
  const y = b.split('.').map(Number)
  for (let i = 0; i < 3; i++) {
    if ((x[i] || 0) > (y[i] || 0)) return true
    if ((x[i] || 0) < (y[i] || 0)) return false
  }
  return false
}

// 今のアプリの「土台」（これが同じなら、コードだけ入れ替えればOK）
function myBase() {
  const ffmpegVersion = require('ffmpeg-static/package.json').version
  const pkg = require('./package.json')
  // updateFormat：アップデートの仕組みを直したら数字を上げる（古いアプリには、まるごとアップデートを使ってもらう）
  return `electron-${process.versions.electron}+ffmpeg-${ffmpegVersion}+whisper-${pkg.whisperVersion || 'none'}+u${pkg.updateFormat || 1}`
}

async function getJson(url) {
  const res = await net.fetch(url, { headers: { Accept: 'application/vnd.github+json' } })
  if (!res.ok) throw new Error(String(res.status))
  return res.json()
}

async function check() {
  try {
    let release
    try {
      release = await getJson(`https://api.github.com/repos/${REPO}/releases/latest`)
    } catch (err) {
      if (err.message === '404') return { hasNew: false, message: 'まだReleaseがないよ' }
      return { hasNew: false, message: 'GitHubにつながらなかった（' + err.message + '）' }
    }
    const version = release.tag_name.replace(/^v/, '')
    if (!isNewer(version, app.getVersion())) return { hasNew: false, message: '最新バージョンだよ' }

    const zip = release.assets.find((a) => a.name.endsWith(`-${process.arch}.zip`))
    const asar = release.assets.find((a) => a.name.endsWith('-app.asar'))
    const info = release.assets.find((a) => a.name === 'update.json')
    if (!zip) return { hasNew: false, message: '新しいバージョンを準備中みたい（少し待ってね）' }

    // 土台が同じなら、小さいほうでOK
    let small = false
    if (asar && info) {
      try {
        small = (await getJson(info.browser_download_url)).base === myBase()
      } catch {}
    }
    found = { release, version, small, file: small ? asar : zip }
    return { hasNew: true, version, small, size: found.file.size, notes: release.body || '' }
  } catch {
    return { hasNew: false, message: 'ネットにつながってないかも' }
  }
}

const messages = {} // 一回読んだコミットのメッセージはおぼえておく
async function commitMessage(tag) {
  if (messages[tag] === undefined) {
    try {
      messages[tag] = (await getJson(`https://api.github.com/repos/${REPO}/commits/${tag}`)).commit.message
    } catch {
      return ''
    }
  }
  return messages[tag]
}

// アップデート内容の一覧（バージョン情報の画面用）
async function list() {
  try {
    const releases = await getJson(`https://api.github.com/repos/${REPO}/releases?per_page=15`)
    const result = []
    for (const r of releases) {
      let notes = r.body || ''
      // 内容が空なら、そのバージョンのコミットのメッセージを使う（新しい8個まで）
      if (!notes && result.length < 8) notes = await commitMessage(r.tag_name)
      result.push({ version: r.tag_name.replace(/^v/, ''), date: r.published_at, notes })
    }
    return result
  } catch {
    return null
  }
}

// ファイルをダウンロード（進み具合つき）
async function download(url, savePath, onProgress) {
  const res = await net.fetch(url)
  if (!res.ok) throw new Error('ダウンロード失敗（' + res.status + '）')

  const total = Number(res.headers.get('content-length')) || found.file.size || 0
  let got = 0
  const file = fs.createWriteStream(savePath)
  let broken = null
  file.on('error', (err) => (broken = err)) // 保存に失敗しても、アプリが落ちないように
  const reader = res.body.getReader()
  while (true) {
    const { done, value } = await reader.read()
    if (done || broken) break
    file.write(Buffer.from(value))
    got += value.length
    onProgress({ got, total })
  }
  await new Promise((resolve) => file.end(resolve))
  if (broken) throw broken
}

// コマンドを実行して終わるのを待つ
function runCmd(cmd, args) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args)
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(cmd + ' 失敗'))))
    p.on('error', reject)
  })
}

// アプリが閉じたあとに動く、入れ替え用のスクリプト
const SMALL_SCRIPT = `
  while kill -0 "$OLD_PID" 2>/dev/null; do sleep 0.3; done
  RES="$NOW_APP/Contents/Resources"
  cp "$RES/app.asar" "$WORK/old.asar" || exit 1
  if ! cp "$NEW_FILE" "$RES/app.asar"; then
    cp "$WORK/old.asar" "$RES/app.asar"
  fi
  plutil -replace CFBundleShortVersionString -string "$VERSION" "$NOW_APP/Contents/Info.plist"
  plutil -replace CFBundleVersion -string "$VERSION" "$NOW_APP/Contents/Info.plist"
  codesign --force --deep --sign - "$NOW_APP" 2>/dev/null
  xattr -dr com.apple.quarantine "$NOW_APP" 2>/dev/null
  open "$NOW_APP"
  rm -rf "$WORK"
`

const FULL_SCRIPT = `
  while kill -0 "$OLD_PID" 2>/dev/null; do sleep 0.3; done
  mv "$NOW_APP" "$NOW_APP.old" || exit 1
  if mv "$NEW_FILE" "$NOW_APP"; then
    rm -rf "$NOW_APP.old"
  else
    mv "$NOW_APP.old" "$NOW_APP"
  fi
  xattr -dr com.apple.quarantine "$NOW_APP" 2>/dev/null
  open "$NOW_APP"
  rm -rf "$WORK"
`

async function install(onProgress) {
  if (!found) return { ok: false, message: '先にアップデートを確認してね' }
  if (!app.isPackaged) return { ok: false, message: '開発中（npm start）はアップデートできないよ' }

  // 今のアプリの場所：.../ClipCut.app/Contents/MacOS/ClipCut から3つ上
  const nowApp = path.resolve(process.execPath, '..', '..', '..')
  if (nowApp.startsWith('/Volumes/') || nowApp.includes('AppTranslocation')) {
    return { ok: false, message: 'ClipCutを「アプリケーション」フォルダに入れてから起動してね' }
  }
  try {
    fs.accessSync(path.dirname(nowApp), fs.constants.W_OK)
  } catch {
    return { ok: false, message: 'アプリの場所に書き込めないみたい' }
  }

  try {
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'clipcut-update-'))
    let newFile
    let script

    if (found.small) {
      // 小さいアップデート：app.asar だけ
      // ※ 名前を「.asar」にすると Electron が特別あつかいして保存できないので、別の名前で保存する
      newFile = path.join(work, 'app-new.bin')
      await download(found.file.browser_download_url, newFile, onProgress)
      if (fs.statSync(newFile).size !== found.file.size) throw new Error('ダウンロードが途中で切れたみたい')
      script = SMALL_SCRIPT
    } else {
      // まるごとアップデート：zip を開いて .app を取り出す
      const zipPath = path.join(work, 'update.zip')
      const unzipDir = path.join(work, 'new')
      await download(found.file.browser_download_url, zipPath, onProgress)
      await runCmd('/usr/bin/ditto', ['-x', '-k', zipPath, unzipDir])
      const appName = fs.readdirSync(unzipDir).find((n) => n.endsWith('.app'))
      if (!appName) throw new Error('zipの中にアプリがない')
      newFile = path.join(unzipDir, appName)
      script = FULL_SCRIPT
    }

    // アプリが閉じるのを待ってから入れ替えて、もう一回開く
    const helper = spawn('/bin/bash', ['-c', script], {
      detached: true,
      stdio: 'ignore',
      env: {
        ...process.env,
        OLD_PID: String(process.pid),
        NOW_APP: nowApp,
        NEW_FILE: newFile,
        VERSION: found.version,
        WORK: work
      }
    })
    helper.unref()

    setTimeout(() => app.quit(), 300)
    return { ok: true }
  } catch (err) {
    return { ok: false, message: 'アップデート失敗：' + err.message }
  }
}

module.exports = { check, install, list, isNewer, myBase }
