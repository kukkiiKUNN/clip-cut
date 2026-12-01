// ===== モーションブラーのプレビュー用動画づくり =====
// ブラーはふつうの再生では見られないので、ブラー付きの小さい動画を裏で作っておく

const { app } = require('electron')
const { spawn } = require('child_process')
const crypto = require('crypto')
const fs = require('fs')
const path = require('path')
const { ffmpeg, blurFrames } = require('./exporter')

const line = [] // 作る順番待ち
let busy = false

function make(job) {
  return new Promise((resolve) => {
    line.push({ job, resolve })
    next()
  })
}

// 1個ずつ順番に作る（いっぺんに作るとMacが重くなるので）
function next() {
  if (busy || !line.length) return
  busy = true
  const { job, resolve } = line.shift()
  run(job).then((result) => {
    busy = false
    resolve(result)
    next()
  })
}

function run(job) {
  return new Promise((resolve) => {
    let stat
    try {
      stat = fs.statSync(job.path)
    } catch {
      return resolve(null)
    }
    const key = crypto
      .createHash('md5')
      .update([job.path, stat.mtimeMs, job.start, job.end, job.blur, job.all, job.fps].join('|'))
      .digest('hex')
    const dir = path.join(app.getPath('userData'), 'previews')
    fs.mkdirSync(dir, { recursive: true })
    const out = path.join(dir, key + '.mp4')
    if (fs.existsSync(out)) return resolve(out)

    let vf = `fps=${job.fps}`
    if (blurFrames(job.blur) > 1) vf += `,tmix=frames=${blurFrames(job.blur)}`
    if (blurFrames(job.all) > 1) vf += `,tmix=frames=${blurFrames(job.all)}`
    vf += `,scale=-2:'min(720,ih)',format=yuv420p`

    const tmp = out + '.tmp.mp4'
    const args = [
      '-y', '-hide_banner', '-loglevel', 'error',
      '-ss', job.start.toFixed(3), '-t', (job.end - job.start).toFixed(3), '-i', job.path,
      '-vf', vf,
      '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '23',
      '-c:a', 'aac', '-b:a', '128k',
      tmp
    ]
    const p = spawn(ffmpeg, args)
    p.on('error', () => resolve(null))
    p.on('close', (code) => {
      if (code !== 0) return resolve(null)
      fs.renameSync(tmp, out)
      resolve(out)
    })
  })
}

module.exports = { make }
