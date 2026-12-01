// ===== テキスト（文字入れ）=====
// プレビューと書き出しの両方でこの drawText を使うので、見た目がぴったり同じになる

const FONTS = {
  'ゴシック': '"Hiragino Sans", "Hiragino Kaku Gothic ProN", sans-serif',
  '丸ゴシック': '"Hiragino Maru Gothic ProN", "Hiragino Sans", sans-serif',
  '明朝': '"Hiragino Mincho ProN", serif',
  'Impact': 'Impact, "Arial Black", sans-serif',
  'Avenir': '"Avenir Next", Avenir, sans-serif',
  'マーカー': '"Marker Felt", "Chalkboard SE", cursive',
  '等幅': 'Menlo, monospace'
}

const IN_ANIMS = {
  none: 'なし', fade: 'フェード', pop: 'ポップ', up: '下から', down: '上から',
  left: '右から', right: '左から', zoom: 'ズーム', type: 'タイピング',
  blurzoom: 'ぼかしズーム', glitch: 'グリッチ'
}
const OUT_ANIMS = {
  none: 'なし', fade: 'フェード', pop: 'しぼむ', up: '上へ', down: '下へ',
  left: '左へ', right: '右へ', zoom: 'ズームアウト',
  blurzoom: 'ぼかしズーム', glitch: 'グリッチ'
}
const LOOP_ANIMS = {
  none: 'なし', sway: 'ゆらゆら', blink: '点滅', bounce: 'ぴょんぴょん', shake: 'ぶるぶる', pulse: 'ドクドク', glitch: 'グリッチ'
}

// 見た目のお手本
const TEXT_STYLES = {
  'ふつう': { color: '#ffffff', stroke: 0, strokeColor: '#000000', glow: '', bg: '', bold: true, font: 'ゴシック' },
  '白ふち': { color: '#ffffff', stroke: 7, strokeColor: '#000000', glow: '', bg: '', bold: true, font: 'ゴシック' },
  'ゲーム': { color: '#ffd400', stroke: 9, strokeColor: '#1a1a1a', glow: '', bg: '', bold: true, font: 'Impact' },
  'ネオン': { color: '#ffffff', stroke: 0, strokeColor: '#000000', glow: '#00e5ff', bg: '', bold: true, font: 'Avenir' },
  '帯': { color: '#ffffff', stroke: 0, strokeColor: '#000000', glow: '', bg: '#000000', bold: true, font: 'ゴシック' },
  'ピンク': { color: '#ff2d7a', stroke: 7, strokeColor: '#ffffff', glow: '', bg: '', bold: true, font: '丸ゴシック' },
  'モンタージュ': { color: '#ffffff', stroke: 0, strokeColor: '#000000', glow: '', bg: '', shadow: '#000000', bold: true, italic: true, font: 'Impact' }
}

function newText(id, start) {
  return {
    id,
    text: 'テキスト',
    start,
    length: 3,
    x: 0.5, // 画面の横の位置（0〜1）
    y: 0.8, // 画面のたての位置（0〜1）
    size: 90, // 1080pのときの文字の大きさ
    ...TEXT_STYLES['白ふち'],
    inAnim: 'pop',
    inDur: 0.4,
    outAnim: 'fade',
    outDur: 0.3,
    loopAnim: 'none'
  }
}

function limit01(p) {
  return Math.min(1, Math.max(0, p))
}

// 最初は速く、だんだんゆっくり止まる動き
function ease(p) {
  return 1 - Math.pow(1 - p, 3)
}

// t秒目（テキストが出てから）の動き
function textLook(item, t) {
  const look = { alpha: 1, dx: 0, dy: 0, scale: 1, rot: 0, chars: Infinity, blur: 0, glitch: 0 }

  // 出るとき
  if (item.inAnim !== 'none' && t < item.inDur) {
    const raw = limit01(t / item.inDur)
    const p = ease(raw)
    const a = item.inAnim
    if (a === 'fade') look.alpha = p
    if (a === 'pop') {
      look.scale = 0.3 + 0.7 * p + Math.sin(raw * Math.PI) * 0.2
      look.alpha = limit01(raw * 3)
    }
    if (a === 'up') { look.dy = (1 - p) * 0.12; look.alpha = p }
    if (a === 'down') { look.dy = -(1 - p) * 0.12; look.alpha = p }
    if (a === 'left') { look.dx = (1 - p) * 0.2; look.alpha = p }
    if (a === 'right') { look.dx = -(1 - p) * 0.2; look.alpha = p }
    if (a === 'zoom') { look.scale = 2 - p; look.alpha = p }
    if (a === 'type') look.chars = Math.floor(raw * [...item.text].length)
    if (a === 'blurzoom') { look.scale = 1.8 - 0.8 * p; look.blur = 1 - p; look.alpha = limit01(raw * 2) }
    if (a === 'glitch') { look.glitch = 1 - raw; look.alpha = flicker(t) ? 0.3 : 1 }
  }

  // 消えるとき
  const left = item.length - t
  if (item.outAnim !== 'none' && left < item.outDur) {
    const p = ease(limit01(1 - left / item.outDur)) // 0 → 1 で消えていく
    const a = item.outAnim
    if (a === 'fade') look.alpha *= 1 - p
    if (a === 'pop') { look.scale *= 1 - p * 0.9; look.alpha *= 1 - p }
    if (a === 'up') { look.dy -= p * 0.12; look.alpha *= 1 - p }
    if (a === 'down') { look.dy += p * 0.12; look.alpha *= 1 - p }
    if (a === 'left') { look.dx -= p * 0.2; look.alpha *= 1 - p }
    if (a === 'right') { look.dx += p * 0.2; look.alpha *= 1 - p }
    if (a === 'zoom') { look.scale *= 1 + p; look.alpha *= 1 - p }
    if (a === 'blurzoom') { look.scale *= 1 + p * 0.8; look.blur = Math.max(look.blur, p); look.alpha *= 1 - p }
    if (a === 'glitch') { look.glitch = Math.max(look.glitch, p); look.alpha *= (1 - p) * (flicker(t) ? 0.3 : 1) }
  }

  // ずっと動く
  const l = item.loopAnim
  if (l === 'sway') look.rot = Math.sin(t * 3) * 0.08
  if (l === 'blink') look.alpha *= 0.6 + 0.4 * Math.cos(t * 7)
  if (l === 'bounce') look.dy -= Math.abs(Math.sin(t * 5)) * 0.03
  if (l === 'shake') { look.dx += Math.sin(t * 47) * 0.004; look.dy += Math.cos(t * 53) * 0.004 }
  if (l === 'pulse') look.scale *= 1 + Math.sin(t * 6) * 0.06
  if (l === 'glitch' && rand(Math.floor(t * 12)) < 0.25) look.glitch = Math.max(look.glitch, 0.6)

  return look
}

// いつ見ても同じになる「ランダム」（プレビューと書き出しでそろえるため）
function rand(n) {
  const x = Math.sin(n * 12.9898) * 43758.5453
  return x - Math.floor(x)
}

// グリッチ中にチカチカする？
function flicker(t) {
  return rand(Math.floor(t * 30) + 7) < 0.3
}

// このしゅんかん、動いてる？（書き出しのとき、止まってるところは1枚にまとめるため）
function textMoving(item, t, step) {
  if (item.loopAnim !== 'none') return true
  if (item.inAnim !== 'none' && t < item.inDur) return true
  if (item.outAnim !== 'none' && item.length - t < item.outDur + step) return true
  return false
}

// 文字を描く（W×H の画面に、テキストが出てから t 秒目のすがた）
// 戻り値：文字のある四角（クリックで選ぶ用）
function drawText(ctx, item, t, W, H) {
  if (t < 0 || t >= item.length) return null
  const look = textLook(item, t)
  const k = Math.min(W, H) / 1080 // 短いほうの辺で大きさを決める（縦型でも同じ見え方）
  const size = item.size * k

  ctx.save()
  ctx.font = `${item.italic ? 'italic ' : ''}${item.bold ? 'bold ' : ''}${size}px ${FONTS[item.font] || FONTS['ゴシック']}`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'

  // 四角の大きさは「全部の文字」で決める（タイピング中もずれないように）
  const all = item.text.split('\n')
  const lineH = size * 1.25
  const boxW = Math.max(...all.map((s) => ctx.measureText(s).width), size * 0.5)
  const boxH = lineH * all.length
  const cx = (item.x + look.dx) * W
  const cy = (item.y + look.dy) * H

  let shown = item.text
  if (look.chars !== Infinity) shown = [...item.text].slice(0, look.chars).join('')
  const lines = shown.split('\n')

  ctx.globalAlpha = limit01(look.alpha)
  // グリッチ：横にガタッとずれる
  const g = look.glitch
  const gx = g > 0 ? (rand(Math.floor(t * 30)) - 0.5) * size * 0.4 * g : 0
  ctx.translate(cx + gx, cy)
  ctx.rotate(look.rot)
  ctx.scale(look.scale, look.scale)
  if (look.blur > 0) ctx.filter = `blur(${(look.blur * size * 0.25).toFixed(1)}px)`

  // 背景の帯
  if (item.bg) {
    const pad = size * 0.3
    ctx.fillStyle = item.bg
    ctx.globalAlpha = limit01(look.alpha) * 0.75
    ctx.beginPath()
    ctx.roundRect(-boxW / 2 - pad, -boxH / 2 - pad * 0.6, boxW + pad * 2, boxH + pad * 1.2, size * 0.25)
    ctx.fill()
    ctx.globalAlpha = limit01(look.alpha)
  }

  lines.forEach((line, i) => {
    const y = -boxH / 2 + lineH * (i + 0.5)
    // ふち
    if (item.stroke > 0) {
      ctx.lineWidth = item.stroke * k * 2
      ctx.lineJoin = 'round'
      ctx.strokeStyle = item.strokeColor
      ctx.strokeText(line, 0, y)
    }
    // 光る
    if (item.glow) {
      ctx.shadowColor = item.glow
      ctx.shadowBlur = size * 0.5
    }
    // 影
    if (item.shadow && !item.glow) {
      ctx.shadowColor = item.shadow
      ctx.shadowBlur = size * 0.15
      ctx.shadowOffsetX = size * 0.06
      ctx.shadowOffsetY = size * 0.08
    }
    // グリッチ：赤と水色がずれて見える
    if (g > 0) {
      const a = ctx.globalAlpha
      ctx.globalAlpha = a * 0.85
      ctx.fillStyle = '#ff2d55'
      ctx.fillText(line, -size * 0.08 * g, y)
      ctx.fillStyle = '#00e5ff'
      ctx.fillText(line, size * 0.08 * g, y)
      ctx.globalAlpha = a
    }
    ctx.fillStyle = item.color
    ctx.fillText(line, 0, y)
    if (item.glow) ctx.fillText(line, 0, y) // 2回描くと光が強くなる
    ctx.shadowBlur = 0
    ctx.shadowOffsetX = 0
    ctx.shadowOffsetY = 0
  })

  // グリッチ：赤い線がちらっと出る
  if (g > 0) {
    ctx.fillStyle = '#ff2d55'
    for (let i = 0; i < 3; i++) {
      const n = Math.floor(t * 30) * 3 + i
      if (rand(n + 1) > g) continue
      const ly = (rand(n + 2) - 0.5) * boxH * 1.4
      const lw = boxW * (0.3 + rand(n + 3) * 0.9)
      ctx.fillRect(-lw / 2 + (rand(n + 4) - 0.5) * boxW * 0.6, ly, lw, Math.max(2, size * 0.03))
    }
  }
  ctx.restore()

  return { x: cx - boxW / 2, y: cy - boxH / 2, w: boxW, h: boxH }
}
