// ===== 書き出し担当 =====
// タイムラインのクリップをffmpegでつなげて1本のmp4にする

const { spawn } = require('child_process')
const fs = require('fs')
const curve = require('./src/curve')
const look = require('./src/look')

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

// 動画を読む（速度・コマ数・クリップごとのブラー）。i = 何番目の入力か
function sourceChain(c, i, fps) {
  let src = `[${i}:v]setpts=PTS-STARTPTS`
  if (c.speedCurve || (c.speed || 1) !== 1) src += `,setpts='(${speedExpr(c)})/TB'`
  src += `,fps=${fps}`
  if (blurFrames(c.blur) > 1) src += `,tmix=frames=${blurFrames(c.blur)}`
  return src
}

// 色のフィルター（色の表・明るさ・コントラスト）とざらざら → 回転 → 大きさ
function lookChain(c, W, H, more = '') {
  const fit = look.fitSize(c.ratio || 16 / 9, W, H)
  const ex = look.effectExpr(c, 't')
  const r = look.keyExpr(c, 'r', 't')
  const s = `(${look.keyExpr(c, 's', 't')})*${ex.zoom}`
  let f = `scale=${fit.w}:${fit.h},setsar=1`
  const fl = look.filterLook(c)
  if (fl.on) {
    const n = ['rr', 'rg', 'rb', 'gr', 'gg', 'gb', 'br', 'bg', 'bb']
    f += ',colorchannelmixer=' + n.map((k, j) => `${k}=${num(fl.m[j])}`).join(':')
    if (fl.con !== 1 || fl.bri !== 1) {
      const e = `'clip((val*${num(fl.bri)}-128)*${num(fl.con)}+128,0,255)'`
      f += `,lutrgb=r=${e}:g=${e}:b=${e}`
    }
  }
  if (fl.grain > 0) f += `,noise=alls=${Math.round(fl.grain * 40)}:allf=t`
  f += more
  f += ',format=rgba'
  if (r !== '0') f += `,rotate=a='(${r})*PI/180':c=none:ow='hypot(iw,ih)':oh='hypot(iw,ih)'`
  f += `,scale=w='max(2,iw*${s})':h='max(2,ih*${s})':eval=frame`
  return f
}

// 動画をのせる場所の式
function placeAt(c) {
  const ex = look.effectExpr(c, 't')
  const x = `(${look.keyExpr(c, 'x', 't')}+${ex.dx})`
  const y = `(${look.keyExpr(c, 'y', 't')}+${ex.dy})`
  return `x='${x}*W-w/2':y='${y}*H-h/2'`
}

// ===== 1つのクリップの映像 =====
// 背景（黒・ぼかし・色）の上に、変形した動画をのせて、エフェクトをかける
function clipVideo(c, i, W, H, fps, bg, hide) {
  const len = num(curve.clipLength(c))
  let f = ''

  // 映像の段が「かくす」になってるときは、黒い画面だけ
  if (hide) return `color=c=black:s=${W}x${H}:r=${fps}:d=${len},format=yuv420p,settb=AVTB[v${i}];`

  const src = sourceChain(c, i, fps)

  // 背景
  if (bg.type === 'blur') {
    f += `${src},split[s${i}][g${i}];`
    f += `[g${i}]scale=${W}:${H}:force_original_aspect_ratio=increase,crop=${W}:${H},boxblur=${Math.round(Math.min(W, H) / 20)}:2,setsar=1[b${i}];`
  } else {
    f += `${src}[s${i}];`
    const color = bg.type === 'color' ? (bg.color || '#000000').replace('#', '0x') : '0x000000'
    f += `color=c=${color}:s=${W}x${H}:r=${fps}:d=${len}[b${i}];`
  }

  // 動画を枠にぴったりの大きさにして、色 → 回転 → 大きさ → 場所
  f += `[s${i}]${lookChain(c, W, H)}[f${i}];`
  f += `[b${i}][f${i}]overlay=${placeAt(c)}:eval=frame:shortest=1`

  // 見た目のエフェクト
  const e = c.effect || {}
  const k = (e.power === undefined ? 60 : e.power) / 100
  if (e.type === 'glitch') f += `,rgbashift=rh=${Math.round(W * 0.008 * k)}:bh=${-Math.round(W * 0.008 * k)}`
  if (e.type === 'vignette') f += `,vignette=angle=${num((Math.PI / 3) * k)}`
  if (e.type === 'flash') f += `,fade=t=in:st=0:d=${num(0.1 + 0.5 * k)}:color=white`

  // クリップのフェードイン／アウト（黒から・黒へ）
  if (c.fadeIn > 0) f += `,fade=t=in:st=0:d=${num(c.fadeIn)}`
  if (c.fadeOut > 0) f += `,fade=t=out:st=${num(Math.max(0, curve.clipLength(c) - c.fadeOut))}:d=${num(c.fadeOut)}`

  f += `,format=yuv420p,fps=${fps},settb=AVTB,trim=duration=${len}[v${i}];`
  return f
}

// ===== メイン以外の段の動画 =====
// すきとおった画面の上に動画をのせて、置いた時間までずらす（あとで上に重ねる）
function overVideo(c, n, j, W, H, fps) {
  const len = num(curve.clipLength(c))
  const e = c.effect || {}
  const k = (e.power === undefined ? 60 : e.power) / 100
  const vig = e.type === 'vignette' ? `,vignette=angle=${num((Math.PI / 3) * k)}` : '' // この動画だけ、ふちを暗く
  let f = `${sourceChain(c, n, fps)},${lookChain(c, W, H, vig)}[of${j}];`
  f += `color=c=black@0:s=${W}x${H}:r=${fps}:d=${len},format=rgba[ob${j}];`
  f += `[ob${j}][of${j}]overlay=${placeAt(c)}:eval=frame:shortest=1:format=rgb,format=rgba`
  if (e.type === 'glitch') f += `,rgbashift=rh=${Math.round(W * 0.008 * k)}:bh=${-Math.round(W * 0.008 * k)}`
  if (e.type === 'flash') f += `,fade=t=in:st=0:d=${num(0.1 + 0.5 * k)}:color=white`
  // フェードは、すけて出てくる・すけて消える
  if (c.fadeIn > 0) f += `,fade=t=in:st=0:d=${num(c.fadeIn)}:alpha=1`
  if (c.fadeOut > 0) f += `,fade=t=out:st=${num(Math.max(0, curve.clipLength(c) - c.fadeOut))}:d=${num(c.fadeOut)}:alpha=1`

  f += `,fps=${fps},trim=duration=${len},setpts=PTS-STARTPTS+${num(c.at)}/TB[o${j}];`
  return f
}

// ===== 1つのクリップの音 =====
function clipAudio(c, i, sound) {
  const len = num(curve.clipLength(c))
  if (!sound) return `anullsrc=r=48000:cl=stereo,atrim=0:${len}[a${i}];`
  let f = `[${i}:a]asetpts=PTS-STARTPTS,aformat=sample_rates=48000:channel_layouts=stereo`
  if (c.volumeCurve) f += `,volume='${volumeExpr(c)}':eval=frame`
  else if (c.volume !== undefined && c.volume !== 1) f += `,volume=${num(c.volume)}`
  f += `[x${i}];`
  f += audioSpeed(c, i)
  f += `[y${i}]apad,atrim=0:${len},asetpts=PTS-STARTPTS[a${i}];`
  return f
}

// ffmpegに渡す命令を作る
function makeArgs(clips, sounds, options, savePath, encoder) {
  const { W, H } = look.canvasSize(options.ratio || '16:9', options.size || '1080')
  const fps = options.fps || 60
  const bg = options.bg || { type: 'black' }
  const layers = options.layers || []
  const audios = options.audios || []
  const args = ['-y', '-hide_banner']

  // 入力：メインの動画（-ss で切り始め、-t で長さ）→ ほかの段（テキスト・動画）→ BGM・効果音
  const input = (c) => args.push('-ss', c.start.toFixed(3), '-t', (c.end - c.start).toFixed(3), '-i', c.path)
  for (const c of clips) input(c)
  const idx = [] // ほかの段のものが何番目の入力か
  let count0 = clips.length
  for (const L of layers) {
    idx.push(count0++)
    if (L.type === 'text') args.push('-f', 'concat', '-safe', '0', '-i', L.list)
    else input(L.clip)
  }
  for (const a of audios) args.push('-ss', a.from.toFixed(3), '-t', (a.to - a.from).toFixed(3), '-i', a.path)

  let filter = ''
  clips.forEach((c, i) => {
    filter += clipVideo(c, i, W, H, fps, bg, options.hideVideo)
    filter += clipAudio(c, i, sounds[i] && !options.muteVideo)
  })

  // メインの段がからっぽなら、黒い画面と無音
  const total = options.total || 0
  if (!clips.length) {
    filter += `color=c=black:s=${W}x${H}:r=${fps}:d=${num(total)},format=yuv420p,settb=AVTB[v0];`
    filter += `anullsrc=r=48000:cl=stereo,atrim=0:${num(total)}[a0];`
  }

  // クリップをつなぐ（トランジションがあれば重ねる、なければそのまま）
  let v = 'v0'
  let a = 'a0'
  let time = clips.length ? curve.clipLength(clips[0]) : total // ここまでの長さ
  for (let i = 1; i < clips.length; i++) {
    const c = clips[i]
    const d = c.td || 0
    if (d > 0) {
      const o = time - d // トランジションが始まる時間
      const win = `enable='between(t,${num(o)},${num(o + d)})'`
      if (c.ttype === 'blur') {
        // ぼかし：まざりながら、そのあいだだけぼかす
        filter += `[${v}][v${i}]xfade=transition=fade:duration=${num(d)}:offset=${num(o)},gblur=sigma=${num(W / 120)}:${win}[vj${i}];`
      } else if (c.ttype === 'whipleft' || c.ttype === 'whipright') {
        // ウィップ：スライドしながら、そのあいだだけ横にブレる
        const t = c.ttype === 'whipleft' ? 'slideleft' : 'slideright'
        filter += `[${v}][v${i}]xfade=transition=${t}:duration=${num(d)}:offset=${num(o)},avgblur=sizeX=${Math.round(W / 25)}:sizeY=1:${win}[vj${i}];`
      } else {
        filter += `[${v}][v${i}]xfade=transition=${c.ttype}:duration=${num(d)}:offset=${num(o)}[vj${i}];`
      }
      filter += `[${a}][a${i}]acrossfade=d=${num(d)}[aj${i}];`
    } else {
      filter += `[${v}][v${i}]concat=n=2:v=1:a=0[vj${i}];`
      filter += `[${a}][a${i}]concat=n=2:v=0:a=1[aj${i}];`
    }
    v = `vj${i}`
    a = `aj${i}`
    time += curve.clipLength(c) - d
  }

  // メインの段のほうが短いときは、うしろを黒と無音でのばす
  if (total > time + 0.01) {
    filter += `[${v}]tpad=stop_mode=add:stop_duration=${num(total - time)}[vpad];`
    filter += `[${a}]apad=whole_dur=${num(total)}[apad];`
    v = 'vpad'
    a = 'apad'
  }

  let now = v // 今の映像の名前（つなぐたびに m1, m2… と変わる）
  let count = 0
  const step = (text) => {
    count++
    filter += `[${now}]${text}[m${count}];`
    now = 'm' + count
  }

  // 動画全体のモーションブラー
  if (blurFrames(options.blur) > 1) step(`tmix=frames=${blurFrames(options.blur)}`)

  // ほかの段のものを、奥から順に上にのせる（出る時間までずらして重ねる）
  let mix = `[${a}]`
  let mixCount = 1
  layers.forEach((L, j) => {
    const n = idx[j]
    if (L.type === 'text') {
      filter += `[${n}:v]format=rgba,setpts=PTS-STARTPTS+${num(L.start)}/TB[t${j}];`
      step(`[t${j}]overlay=0:0:eof_action=pass`)
      return
    }
    filter += overVideo(L.clip, n, j, W, H, fps)
    step(`[o${j}]overlay=0:0:eof_action=pass`)
    // 動画の音も、置いた時間までずらしてまぜる
    if (L.sound && L.hasSound) {
      const delay = Math.round(L.clip.at * 1000)
      filter += clipAudio(L.clip, n, true)
      filter += `[a${n}]adelay=${delay}|${delay}[oa${j}];`
      mix += `[oa${j}]`
      mixCount++
    }
  })
  filter += `[${now}]format=yuv420p[outv];`

  // BGM・効果音をまぜる
  if (audios.length || mixCount > 1) {
    audios.forEach((au, j) => {
      const n = count0 + j
      const len = au.to - au.from
      const delay = Math.round(au.start * 1000)
      let one = `[${n}:a]asetpts=PTS-STARTPTS,aformat=sample_rates=48000:channel_layouts=stereo,volume=${num(au.volume === undefined ? 1 : au.volume)}`
      if (au.fadeIn > 0) one += `,afade=t=in:d=${num(au.fadeIn)}`
      if (au.fadeOut > 0) one += `,afade=t=out:st=${num(Math.max(0, len - au.fadeOut))}:d=${num(au.fadeOut)}`
      one += `,adelay=${delay}|${delay}[bgm${j}];`
      filter += one
      mix += `[bgm${j}]`
      mixCount++
    })
    filter += `${mix}amix=inputs=${mixCount}:duration=first:normalize=0[outa]`
  } else {
    filter += `[${a}]anull[outa]`
  }

  args.push('-filter_complex', filter, '-map', '[outv]', '-map', '[outa]')

  if (encoder === 'mac') {
    // Macのハードウェアで速くエンコード
    const rate = BITRATES[options.size] || 16
    const more = (W * H) / (Number(options.size) * Number(options.size) * (16 / 9)) // 縦長などで画素が多いぶん
    const r = Math.round(rate * Math.max(1, more))
    args.push('-c:v', 'h264_videotoolbox', '-b:v', r + 'M', '-maxrate', r * 1.5 + 'M')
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
  if (!clips.length && !(options.layers || []).length && !(options.audios || []).length) return { ok: false, message: 'タイムラインが空っぽだよ' }
  stopped = false
  for (const L of options.layers || []) if (L.type === 'video') L.hasSound = await hasSound(L.clip.path)

  const total = options.total || clips.reduce((sum, c) => sum + curve.clipLength(c), 0)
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

// 音だけを書き出す（自動字幕用：16kHz・モノラル・wav）
async function audioOnly(clips, savePath) {
  const sounds = []
  for (const c of clips) sounds.push(await hasSound(c.path))
  const args = ['-y', '-hide_banner']
  for (const c of clips) args.push('-ss', c.start.toFixed(3), '-t', (c.end - c.start).toFixed(3), '-i', c.path)
  let filter = ''
  clips.forEach((c, i) => (filter += clipAudio(c, i, sounds[i])))
  let a = 'a0'
  for (let i = 1; i < clips.length; i++) {
    const d = clips[i].td || 0
    filter += d > 0 ? `[${a}][a${i}]acrossfade=d=${num(d)}[aj${i}];` : `[${a}][a${i}]concat=n=2:v=0:a=1[aj${i}];`
    a = `aj${i}`
  }
  filter += `[${a}]anull[aout]`
  args.push('-filter_complex', filter, '-map', '[aout]', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', savePath)
  return runFfmpeg(args, 1e9, () => {})
}

function stop() {
  stopped = true
  if (job) job.kill('SIGKILL')
}

module.exports = { run, stop, makeArgs, audioOnly, ffmpeg, blurFrames }
