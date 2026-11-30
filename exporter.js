// ===== 書き出し担当 =====
// タイムラインのクリップをffmpegでつなげて1本のmp4にする

const { spawn } = require('child_process')
const fs = require('fs')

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

// ffmpegに渡す命令を作る
function makeArgs(clips, sounds, options, savePath, encoder) {
  const [w, h] = SIZES[options.size] || SIZES['1080']
  const fps = options.fps || 60
  const args = ['-y', '-hide_banner']

  // 入力：-ss で切り始め、-t で長さ（これで長い動画でも速い）
  for (const c of clips) {
    args.push('-ss', c.start.toFixed(3), '-t', (c.end - c.start).toFixed(3), '-i', c.path)
  }

  let filter = ''
  let join = ''
  clips.forEach((c, i) => {
    const len = (c.end - c.start).toFixed(3)
    // 映像：サイズをそろえて、余ったところは黒帯
    filter +=
      `[${i}:v]setpts=PTS-STARTPTS,` +
      `scale=${w}:${h}:force_original_aspect_ratio=decrease,` +
      `pad=${w}:${h}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps=${fps},format=yuv420p[v${i}];`
    // 音：なければ無音を作る
    if (sounds[i]) {
      filter += `[${i}:a]asetpts=PTS-STARTPTS,aformat=sample_rates=48000:channel_layouts=stereo,apad,atrim=0:${len}[a${i}];`
    } else {
      filter += `anullsrc=r=48000:cl=stereo,atrim=0:${len}[a${i}];`
    }
    join += `[v${i}][a${i}]`
  })
  filter += `${join}concat=n=${clips.length}:v=1:a=1[outv][outa]`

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

  const total = clips.reduce((sum, c) => sum + (c.end - c.start), 0)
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

module.exports = { run, stop, makeArgs }
