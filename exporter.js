// ===== 書き出し担当 =====
// タイムラインのクリップをffmpegでつなげて1本のmp4にする

const { spawn } = require('child_process')
const fs = require('fs')
const curve = require('./src/curve')

// ffmpegの場所（アプリにしたときは app.asar.unpacked の中にある）
let ffmpeg = process.env.CLIPCUT_FFMPEG || require('ffmpeg-static')
ffmpeg = ffmpeg.replace('app.asar', 'app.asar.unpacked')

const SIZES = {
  '720': [1280, 720],
  '1080': [1920, 1080],
  '1440': [2560, 1440],
  '2160': [3840, 2160]
}

// 画質（ビットレート）
const BITRATES = {
  '720': 8,
  '1080': 16,
  '1440': 28,
  '2160': 50
}

let job = null       // 今動いているffmpeg
let stopped = false  // キャンセルされた？

// その動画に音が入ってるか調べる
function hasSound(file) {
  return new Promise((resolve) => {
    const p = spawn(ffmpeg, ['-hide_banner', '-i', file])
    let text = ''
    p.stderr.on('data', (d) => (text += d))
    p.on('close', () => resolve(/Stream #.*Audio:/.test(text)))
    p.on('error', () => resolve(false))
  })
}

// 数字を短い文字にする
function num(x) {
  return String(Number(x.toFixed(6)))
}

// モーションブラーの強さ(0〜100) → 何コマ混ぜるか
function blurFrames(strength) {
  return 1 + Math.round(((strength || 0) / 100) * 7)
}

// 速度：映像の時間をずらす式（T = 元の動画で何秒目か）
function speedExpr(c) {
  const source = c.end - c.start
  const parts = curve.partsOf(c)
  let expr = ''
  for (let i = parts.length - 1; i >= 0; i--) {
    const p = parts[i]
    const a = num(p.x0 * source)
    const one =
      Math.abs(p.k) < 1e-9
        ? `${num(p.time0)}+(T-${a})/${num(p.s0)}`
        : `${num(p.time0)}+log((${num(p.s0)}+(${num(p.k)})*(T-${a}))/${num(p.s0)})/(${num(p.k)})`
    expr = expr === '' ? one : `if(lt(T,${num(p.x1 * source)}),${one},${expr})`
  }
  return expr
}

// 音量カーブの式（t = 元の動画で何秒目か）
function volumeExpr(c) {
  const source = c.end - c.start
  const pts = c.volumeCurve
  let expr = num(pts[pts.length - 1].y)
  for (let i = pts.length - 2; i >= 0; i--) {
    const a = pts[i]
    const b = pts[i + 1]
    const ta = a.x * source
    const tb = b.x * source
    const one = tb > ta ? `${num(a.y)}+(${num(b.y - a.y)})*(t-${num(ta)})/${num(tb - ta)}` : num(b.y)
    expr = `if(lt(t,${num(tb)}),${one},${expr})`
  }
  return expr
}

// 音の速度を変える（atempo は 0.5〜100 倍までなので、つなげて使う）
function tempo(s) {
  const list = []
  while (s < 0.5) {
    list.push('atempo=0.5')
    s = s / 0.5
  }
  list.push('atempo=' + num(s))
  return list.join(',')
}

// 音の速度の命令（カーブのときは細かく切って、それぞれの速さで再生）
function audioSpeed(c, i) {
  const source = c.end - c.start
  if (!c.speedCurve) {
    return `[x${i}]${tempo(c.speed || 1)}[y${i}];`
  }
  const count = Math.min(60, Math.max(2, Math.ceil(source / 0.25)))
  let text = `[x${i}]asplit=${count}`
  for (let j = 0; j < count; j++) text += `[p${i}_${j}]`
  text += ';'
  let join = ''
  for (let j = 0; j < count; j++) {
    const a = (j / count) * source
    const b = ((j + 1) / count) * source
    const out = curve.uToTime(c, (j + 1) / count) - curve.uToTime(c, j / count)
    text += `[p${i}_${j}]atrim=${num(a)}:${num(b)},asetpts=PTS-STARTPTS,${tempo((b - a) / out)}[q${i}_${j}];`
    join += `[q${i}_${j}]`
  }
  text += `${join}concat=n=${count}:v=0:a=1[y${i}];`
  return text
}

// ffmpegに渡す命令を作る
function makeArgs(clips, sounds, options, savePath, encoder) {
  const [w, h] = SIZES[options.size] || SIZES['1080']
  const fps = options.fps || 60
  const args = ['-y', '-hide_banner']

  // 入力：-ss で切り始め、-t で長さ（これで長い動画でも速い）
  for (const c of clips) {
    args.push('-ss', c.start.toFixed(3), '-t', (c.end - c.start).toFixed(3), '-i', c.path)
  }
  // テキスト（画面で作った透明な画像の連番）
  const texts = options.texts || []
  for (const t of texts) {
    args.push('-f', 'concat', '-safe', '0', '-i', t.list)
  }

  let filter = ''
  let join = ''
  clips.forEach((c, i) => {
    const len = num(curve.clipLength(c)) // 速度を変えたあとの長さ

    // 映像
    let video = `[${i}:v]setpts=PTS-STARTPTS`
    if (c.speedCurve || (c.speed || 1) !== 1) video += `,setpts='(${speedExpr(c)})/TB'`
    video += `,fps=${fps}`
    if (blurFrames(c.blur) > 1) video += `,tmix=frames=${blurFrames(c.blur)}`
    video += `,scale=${w}:${h}:force_original_aspect_ratio=decrease,pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2,setsar=1,format=yuv420p[v${i}];`
    filter += video

    // 音
    if (sounds[i]) {
      let sound = `[${i}:a]asetpts=PTS-STARTPTS,aformat=sample_rates=48000:channel_layouts=stereo`
      if (c.volumeCurve) sound += `,volume='${volumeExpr(c)}':eval=frame`
      else if (c.volume !== undefined && c.volume !== 1) sound += `,volume=${num(c.volume)}`
      filter += sound + `[x${i}];`
      filter += audioSpeed(c, i)
      filter += `[y${i}]apad,atrim=0:${len}[a${i}];`
    } else {
      filter += `anullsrc=r=48000:cl=stereo,atrim=0:${len}[a${i}];`
    }
    join += `[v${i}][a${i}]`
  })

  filter += `${join}concat=n=${clips.length}:v=1:a=1[m0][outa]`
  let now = 'm0' // 今の映像の名前（つなぐたびに m1, m2… と変わる）
  let count = 0
  const step = (text) => {
    count++
    filter += `;[${now}]${text}[m${count}]`
    now = 'm' + count
  }

  // 動画全体のモーションブラー
  if (blurFrames(options.blur) > 1) step(`tmix=frames=${blurFrames(options.blur)}`)

  // テキストを上にのせる（出る時間までずらして重ねる）
  texts.forEach((t, j) => {
    const n = clips.length + j
    filter += `;[${n}:v]format=rgba,setpts=PTS-STARTPTS+${num(t.start)}/TB[t${j}]`
    step(`[t${j}]overlay=0:0:eof_action=pass`)
  })
  filter += `;[${now}]format=yuv420p[outv]`

  args.push('-filter_complex', filter, '-map', '[outv]', '-map', '[outa]')

  if (encoder === 'mac') {
    // Macのハードウェアで速くエンコード
    const rate = BITRATES[options.size] || 16
    args.push('-c:v', 'h264_videotoolbox', '-b:v', rate + 'M', '-maxrate', rate * 1.5 + 'M')
  } else {
    // 予備：ソフトウェアでエンコード（遅いけど確実）
    args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20')
  }

  args.push('-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', savePath)
  return args
}

// ffmpegを動かす（進み具合を onProgress で知らせる）
function runFfmpeg(args, total, onProgress) {
  return new Promise((resolve) => {
    job = spawn(ffmpeg, args)
    let log = ''
    job.stderr.on('data', (d) => {
      const text = d.toString()
      log = (log + text).slice(-4000)
      const m = text.match(/time=(\d+):(\d+):(\d+\.?\d*)/)
      if (m) {
        const sec = Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])
        onProgress(Math.min(99, Math.round((sec / total) * 100)))
      }
    })
    job.on('close', (code) => {
      job = null
      resolve({ ok: code === 0, log })
    })
    job.on('error', (err) => {
      job = null
      resolve({ ok: false, log: String(err) })
    })
  })
}

async function run(clips, options, savePath, onProgress) {
  if (!clips.length) return { ok: false, message: 'タイムラインが空っぽだよ' }
  stopped = false

  const total = clips.reduce((sum, c) => sum + curve.clipLength(c), 0)
  const sounds = []
  for (const c of clips) sounds.push(await hasSound(c.path))

  onProgress(0)
  // まずMacのハードウェアで、ダメならソフトウェアで
  let result = await runFfmpeg(makeArgs(clips, sounds, options, savePath, 'mac'), total, onProgress)
  if (!result.ok && !stopped) {
    onProgress(0)
    result = await runFfmpeg(makeArgs(clips, sounds, options, savePath, 'soft'), total, onProgress)
  }

  if (stopped) {
    fs.rmSync(savePath, { force: true })
    return { ok: false, canceled: true }
  }
  if (!result.ok) {
    return { ok: false, message: '書き出しに失敗しちゃった', log: result.log }
  }
  onProgress(100)
  return { ok: true, path: savePath }
}

function stop() {
  stopped = true
  if (job) job.kill('SIGKILL')
}

module.exports = { run, stop, makeArgs, ffmpeg, blurFrames }
