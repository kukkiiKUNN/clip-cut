// ===== アップデート担当 =====
// GitHubのReleaseに新しいバージョンがあるか調べて、あったら入れ替える

const { app, net } = require('electron')
const { spawn } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { REPO } = require('./settings')

let latest = null // 見つけた最新のRelease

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

// Macに合ったzipを探す（例：ClipCut-0.2.0-arm64.zip）
function findZip(release) {
  return release.assets.find((a) => a.name.endsWith(`-${process.arch}.zip`))
}

async function check() {
  try {
    const res = await net.fetch(`https://api.github.com/repos/${REPO}/releases/latest`, {
      headers: { Accept: 'application/vnd.github+json' }
    })
    if (res.status === 404) return { hasNew: false, message: 'まだReleaseがないよ' }
    if (!res.ok) return { hasNew: false, message: 'GitHubにつながらなかった（' + res.status + '）' }

    const release = await res.json()
    const version = release.tag_name.replace(/^v/, '')
    const now = app.getVersion()

    if (isNewer(version, now) && findZip(release)) {
      latest = release
      return { hasNew: true, version, notes: release.body || '' }
    }
    return { hasNew: false, version: now, message: '最新バージョンだよ' }
  } catch (err) {
    return { hasNew: false, message: 'ネットにつながってないかも' }
  }
}

// ファイルをダウンロード（進み具合つき）
async function download(url, savePath, onProgress) {
  const res = await net.fetch(url)
  if (!res.ok) throw new Error('ダウンロード失敗（' + res.status + '）')

  const total = Number(res.headers.get('content-length')) || 0
  let got = 0
  const file = fs.createWriteStream(savePath)
  const reader = res.body.getReader()

  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    file.write(Buffer.from(value))
    got += value.length
    if (total) onProgress(Math.round((got / total) * 100))
  }
  await new Promise((resolve) => file.end(resolve))
}

// コマンドを実行して終わるのを待つ
function runCmd(cmd, args) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args)
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(cmd + ' 失敗'))))
    p.on('error', reject)
  })
}

async function install(onProgress) {
  if (!latest) return { ok: false, message: '先にアップデートを確認してね' }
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
    const zip = findZip(latest)
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'clipcut-update-'))
    const zipPath = path.join(work, 'update.zip')
    const unzipDir = path.join(work, 'new')

    await download(zip.browser_download_url, zipPath, onProgress)
    await runCmd('/usr/bin/ditto', ['-x', '-k', zipPath, unzipDir])

    const appName = fs.readdirSync(unzipDir).find((n) => n.endsWith('.app'))
    if (!appName) throw new Error('zipの中にアプリがない')

    // アプリが閉じるのを待ってから入れ替えて、もう一回開く
    const script = `
      while kill -0 "$OLD_PID" 2>/dev/null; do sleep 0.3; done
      mv "$NOW_APP" "$BACKUP" || exit 1
      if mv "$NEW_APP" "$NOW_APP"; then
        rm -rf "$BACKUP"
      else
        mv "$BACKUP" "$NOW_APP"
      fi
      xattr -dr com.apple.quarantine "$NOW_APP" 2>/dev/null
      open "$NOW_APP"
      rm -rf "$WORK"
    `
    const helper = spawn('/bin/bash', ['-c', script], {
      detached: true,
      stdio: 'ignore',
      env: {
        ...process.env,
        OLD_PID: String(process.pid),
        NOW_APP: nowApp,
        NEW_APP: path.join(unzipDir, appName),
        BACKUP: nowApp + '.old',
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

module.exports = { check, install, isNewer }
