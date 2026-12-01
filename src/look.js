// ===== 見た目の計算（変形・キーフレーム・エフェクト・比率・トランジション）=====
// プレビュー（画面）と書き出し（ffmpeg）の両方で、同じ式を使う

const RATIOS = {
  '16:9': { w: 16, h: 9, name: 'YouTube' },
  '9:16': { w: 9, h: 16, name: 'TikTok・ショート' },
  '1:1': { w: 1, h: 1, name: 'インスタ' },
  '4:5': { w: 4, h: 5, name: 'インスタ縦' }
}

const TRANSITIONS = {
  none: 'なし', fade: 'フェード', fadeblack: '黒フェード', fadewhite: '白フラッシュ',
  slideleft: 'スライド←', slideright: 'スライド→', slideup: 'スライド↑',
  wipeleft: 'ワイプ←', wiperight: 'ワイプ→', circleopen: '円', zoomin: 'ズーム'
}

const EFFECTS = {
  none: 'なし', shake: '揺れ', punch: 'ズームパンチ', pulse: 'ドクドク',
  glitch: 'グリッチ', flash: 'フラッシュ', vignette: 'ふち暗く'
}

// 書き出しの大きさ（size = 短いほうの辺）
function canvasSize(ratio, size) {
  const r = RATIOS[ratio] || RATIOS['16:9']
  const short = Number(size)
  const even = (n) => Math.round(n / 2) * 2
  if (r.w >= r.h) return { W: even((short * r.w) / r.h), H: short }
  return { W: short, H: even((short * r.h) / r.w) }
}

// 動画を枠にぴったり入れたときの大きさ（はみ出さない）
function fitSize(ratio, W, H) {
  const even = (n) => Math.max(2, Math.round(n / 2) * 2)
  if (ratio > W / H) return { w: W, h: even(W / ratio) }
  return { w: even(H * ratio), h: H }
}

// ===== 変形とキーフレーム =====
// 変形 = { x: 横(0〜1), y: たて(0〜1), s: 大きさ(1=ぴったり), r: 回転(度) }

const PROPS = ['x', 'y', 's', 'r']

function baseTf(c) {
  return c.tf || { x: 0.5, y: 0.5, s: 1, r: 0 }
}

// なめらかに動き出して、なめらかに止まる
function smooth(p) {
  return p * p * (3 - 2 * p)
}

// クリップの中の t 秒目の変形
function tfAt(c, t) {
  const keys = c.keys
  if (!keys || !keys.length) return { ...baseTf(c) }
  if (t <= keys[0].t) return pick(keys[0])
  for (let i = 1; i < keys.length; i++) {
    const a = keys[i - 1]
    const b = keys[i]
    if (t <= b.t) {
      const p = smooth((t - a.t) / (b.t - a.t || 1))
      const tf = {}
      for (const k of PROPS) tf[k] = a[k] + (b[k] - a[k]) * p
      return tf
    }
  }
  return pick(keys[keys.length - 1])
}

function pick(key) {
  return { x: key.x, y: key.y, s: key.s, r: key.r }
}

// ===== エフェクト =====
// 動き系（揺れ・ズーム）は変形に足す。power = 0〜100

function effectMove(c, t) {
  const e = c.effect
  const move = { dx: 0, dy: 0, zoom: 1 }
  if (!e || e.type === 'none') return move
  const k = (e.power === undefined ? 60 : e.power) / 100
  if (e.type === 'shake') {
    move.dx = Math.sin(t * 41) * 0.02 * k
    move.dy = Math.cos(t * 37) * 0.02 * k
  }
  if (e.type === 'punch') move.zoom = 1 + 0.35 * k * Math.pow(Math.max(0, 1 - t / 0.4), 2)
  if (e.type === 'pulse') move.zoom = 1 + 0.08 * k * Math.abs(Math.sin(t * 6))
  return move
}

// ===== ffmpeg 用の式（上の計算と同じものを文字にする）=====

function num(x) {
  return String(Number(Number(x).toFixed(6)))
}

// キーフレームの値の式（v = 時間の変数の名前）
function keyExpr(c, prop, v) {
  const keys = c.keys
  if (!keys || !keys.length) return num(baseTf(c)[prop])
  let expr = num(keys[keys.length - 1][prop])
  for (let i = keys.length - 1; i >= 1; i--) {
    const a = keys[i - 1]
    const b = keys[i]
    const len = b.t - a.t || 1
    const P = `clip((${v}-${num(a.t)})/${num(len)},0,1)`
    const one = `${num(a[prop])}+(${num(b[prop] - a[prop])})*${P}*${P}*(3-2*${P})`
    expr = `if(lt(${v},${num(b.t)}),${one},${expr})`
  }
  return `if(lt(${v},${num(keys[0].t)}),${num(keys[0][prop])},${expr})`
}

// エフェクトの動きの式
function effectExpr(c, v) {
  const e = c.effect
  const out = { dx: '0', dy: '0', zoom: '1' }
  if (!e || e.type === 'none') return out
  const k = (e.power === undefined ? 60 : e.power) / 100
  if (e.type === 'shake') {
    out.dx = `sin(${v}*41)*${num(0.02 * k)}`
    out.dy = `cos(${v}*37)*${num(0.02 * k)}`
  }
  if (e.type === 'punch') out.zoom = `(1+${num(0.35 * k)}*pow(max(0,1-${v}/0.4),2))`
  if (e.type === 'pulse') out.zoom = `(1+${num(0.08 * k)}*abs(sin(${v}*6)))`
  return out
}

if (typeof module !== 'undefined') {
  module.exports = { RATIOS, TRANSITIONS, EFFECTS, canvasSize, fitSize, tfAt, effectMove, keyExpr, effectExpr, num }
}
