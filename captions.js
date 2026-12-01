// ===== 自動字幕とハイライト（音を調べる係）=====

const { app, net } = require('electron')
const { spawn } = require('child_process')
const crypto = require('crypto')
const fs = require('fs')
const os = require('os')
const path = require('path')
const exporter = require('./exporter')

// ===== ハイライト用：0.1秒ごとの音の大きさ（dB）=====

const STEP = 0.1

function loudness(file) {
  return new Promise((resolve) => {
    let stat
    try {
      stat = fs.statSync(file)
    } catch {
      return resolve(null)
    }
    const key = crypto.createHash('md5').update(file + stat.mtimeMs).digest('hex')
    const dir = path.join(app.getPath('userData'), 'loud')
    const cache = path.join(dir, key + '.json')
    if (fs.existsSync(cache)) return resolve(JSON.parse(fs.readFileSync(cache, 'utf8')))

    // 音だけを、1秒4000回の数字にして読む
    const rate = 4000
    const per = rate * STEP // 0.1秒ぶんの数
    const p = spawn(exporter.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-i', file, '-vn', '-ac', '1', '-ar', String(rate), '-f', 's16le', '-'])
    const db = []
    let sum = 0
    let count = 0
    let rest = Buffer.alloc(0)
    p.stdout.on('data', (chunk) => {
      const buf = Buffer.concat([rest, chunk])
      const n = Math.floor(buf.length / 2)
      for (let i = 0; i < n; i++) {
        const v = buf.readInt16LE(i * 2) / 32768
        sum += v * v
        count++
        if (count === per) {
          db.push(Math.round(20 * Math.log10(Math.sqrt(sum / count) + 1e-6) * 10) / 10)
          sum = 0
          count = 0
        }
      }
      rest = buf.subarray(n * 2)
    })
    p.on('error', () => resolve(null))
    p.on('close', () => {
      const result = { step: STEP, db }
      fs.mkdirSync(dir, { recursive: true })
      fs.writeFileSync(cache, JSON.stringify(result))
      resolve(result)
    })
  })
}

// ===== 自動字幕（whisper）=====

const MODELS = {
  base: 'ggml-base.bin',
  small: 'ggml-small.bin'
}

function whisperPath() {
  return process.env.CLIPCUT_WHISPER || path.join(process.resourcesPath, 'bin', 'whisper-cli')
}

// 聞き取り用のデータ（はじめてだけダウンロード）
async function getModel(name, onProgress) {
  const dir = path.join(app.getPath('userData'), 'models')
  fs.mkdirSync(dir, { recursive: true })
  const file = path.join(dir, MODELS[name] || MODELS.base)
  if (fs.existsSync(file)) return file

  const res = await net.fetch(`https://huggingface.co/ggerganov/whisper.cpp/resolve/main/${path.basename(file)}`)
  if (!res.ok) throw new Error('聞き取り用のデータをダウンロードできなかった（' + res.status + '）')
  const total = Number(res.headers.get('content-length')) || 0
  const part = file + '.part'
  const out = fs.createWriteStream(part)
  const reader = res.body.getReader()
  let got = 0
  while (true) {
    const { done, value } = await reader.read()
    if (done) break
    out.write(Buffer.from(value))
    got += value.length
    if (total) onProgress({ stage: 'download', percent: Math.round((got / total) * 100), got, total })
  }
  await new Promise((resolve) => out.end(resolve))
  fs.renameSync(part, file)
  return file
}

function run(cmd, args, onLine) {
  return new Promise((resolve) => {
    const p = spawn(cmd, args)
    let log = ''
    const read = (d) => {
      const text = d.toString()
      log = (log + text).slice(-3000)
      if (onLine) onLine(text)
    }
    p.stdout.on('data', read)
    p.stderr.on('data', read)
    p.on('error', (err) => resolve({ ok: false, log: String(err) }))
    p.on('close', (code) => resolve({ ok: code === 0, log }))
  })
}

async function make(job, onProgress) {
  if (!fs.existsSync(whisperPath())) {
    return { ok: false, message: '字幕を作る部品が入ってないみたい。新しいバージョンにアップデートしてね' }
  }
  try {
    const model = await getModel(job.model, onProgress)

    // 1) タイムラインの音を、聞き取り用の形（16kHz・モノラル）にする
    onProgress({ stage: 'audio', percent: 0 })
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'clipcut-caption-'))
    const wav = path.join(work, 'audio.wav')
    const audio = await exporter.audioOnly(job.clips, wav)
    if (!audio.ok) return { ok: false, message: '音を取り出せなかった', log: audio.log }

    // 2) whisper で聞き取る
    onProgress({ stage: 'listen', percent: 0 })
    const base = path.join(work, 'out')
    const threads = String(Math.max(2, os.cpus().length - 2))
    const result = await run(
      whisperPath(),
      ['-m', model, '-f', wav, '-l', job.lang || 'ja', '-oj', '-of', base, '-ml', '24', '-pp', '-t', threads],
      (text) => {
        const m = text.match(/progress\s*=\s*(\d+)%/)
        if (m) onProgress({ stage: 'listen', percent: Number(m[1]) })
      }
    )
    if (!result.ok) return { ok: false, message: '聞き取りに失敗しちゃった', log: result.log }

    const data = JSON.parse(fs.readFileSync(base + '.json', 'utf8'))
    const segments = (data.transcription || [])
      .map((s) => ({ from: s.offsets.from / 1000, to: s.offsets.to / 1000, text: s.text.trim() }))
      .filter((s) => s.text && !/^\[.*\]$|^\(.*\)$/.test(s.text)) // [音楽] みたいなのは消す
    fs.rmSync(work, { recursive: true, force: true })
    return { ok: true, segments }
  } catch (err) {
    return { ok: false, message: err.message }
  }
}

module.exports = { loudness, make }
