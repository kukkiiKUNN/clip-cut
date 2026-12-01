// ===== タイムライン用の静止画づくり =====
// 動画から数秒ごとに小さい静止画を作って、キャッシュに入れておく

const { app } = require('electron')
const { spawn } = require('child_process')
const crypto = require('crypto')
const fs = require('fs')
const path = require('path')
const { ffmpeg } = require('./exporter')

const working = {} // 作っている途中のもの（同じ動画を2回作らないように）

// 何秒ごとに作るか（長い動画は間をあける）
function stepFor(length) {
  if (length <= 600) return 1
  if (length <= 1800) return 2
  return Math.ceil(length / 900)
}

function make(file, length) {
  if (working[file]) return working[file]

  working[file] = new Promise((resolve) => {
    let stat
    try {
      stat = fs.statSync(file)
    } catch {
      return resolve(null)
    }
    // ファイルの場所＋更新日時でフォルダ名を決める（動画が変わったら作り直し）
    const key = crypto.createHash('md5').update(file + stat.mtimeMs).digest('hex')
    const dir = path.join(app.getPath('userData'), 'thumbs', key)
    const infoFile = path.join(dir, 'info.json')

    if (fs.existsSync(infoFile)) {
      return resolve({ dir, ...JSON.parse(fs.readFileSync(infoFile, 'utf8')) })
    }

    fs.rmSync(dir, { recursive: true, force: true })
    fs.mkdirSync(dir, { recursive: true })
    const step = stepFor(length)
    const args = [
      '-hide_banner', '-loglevel', 'error',
      '-hwaccel', 'auto',
      '-i', file,
      '-vf', `fps=1/${step},scale=-2:120`,
      '-q:v', '6',
      path.join(dir, '%05d.jpg')
    ]
    const p = spawn(ffmpeg, args)
    p.on('error', () => resolve(null))
    p.on('close', () => {
      const count = fs.readdirSync(dir).filter((n) => n.endsWith('.jpg')).length
      if (!count) return resolve(null)
      const info = { step, count }
      fs.writeFileSync(infoFile, JSON.stringify(info))
      resolve({ dir, ...info })
    })
  })

  working[file].finally(() => delete working[file])
  return working[file]
}

module.exports = { make }
