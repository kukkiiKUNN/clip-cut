// ===== 速度・音量のカーブの計算 =====
// 画面（プレビュー）と書き出しの両方で使う
//
// カーブの点は { x: 0〜1（クリップのどのへんか）, y: 値 }
// 点と点のあいだはまっすぐ（直線）でつなぐ
//
// 「素材の位置 u」 = 元の動画のどこか（0 = クリップの頭, 1 = おしり）
// 「時間 t」      = 速度を変えたあと、タイムライン上で何秒目か

// カーブの x のところの値
function curveValue(points, x) {
  if (x <= points[0].x) return points[0].y
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]
    const b = points[i]
    if (x <= b.x) {
      const r = b.x > a.x ? (x - a.x) / (b.x - a.x) : 0
      return a.y + (b.y - a.y) * r
    }
  }
  return points[points.length - 1].y
}

// 速度の点（カーブじゃないときは、まっすぐな線にする）
function speedPoints(c) {
  const s = c.speed || 1
  return c.speedCurve || [{ x: 0, y: s }, { x: 1, y: s }]
}

function speedAt(c, u) {
  return curveValue(speedPoints(c), u)
}

function volumeAt(c, u) {
  if (c.volumeCurve) return curveValue(c.volumeCurve, u)
  return c.volume === undefined ? 1 : c.volume
}

// 点と点のあいだ（区間）ごとに、元の長さ・速度・タイムライン上の長さを計算
function partsOf(c) {
  const source = c.end - c.start // 元の動画での長さ（秒）
  const points = speedPoints(c)
  const parts = []
  let time = 0
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]
    const b = points[i]
    const len = (b.x - a.x) * source // この区間の元の長さ
    const k = len > 0 ? (b.y - a.y) / len : 0 // 速度の変わり具合
    // 速度がだんだん変わるときは log を使うと正確に計算できる
    const out = Math.abs(k) < 1e-9 ? len / a.y : Math.log(b.y / a.y) / k
    parts.push({ x0: a.x, x1: b.x, s0: a.y, k, time0: time, out })
    time += out
  }
  return parts
}

// タイムライン上の長さ
function clipLength(c) {
  const parts = partsOf(c)
  const last = parts[parts.length - 1]
  return last.time0 + last.out
}

// 素材の位置 u → タイムライン上の時間
function uToTime(c, u) {
  const source = c.end - c.start
  const parts = partsOf(c)
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]
    if (u <= p.x1 || i === parts.length - 1) {
      const T = (u - p.x0) * source
      if (Math.abs(p.k) < 1e-9) return p.time0 + T / p.s0
      return p.time0 + Math.log((p.s0 + p.k * T) / p.s0) / p.k
    }
  }
  return 0
}

// タイムライン上の時間 → 素材の位置 u
function timeToU(c, t) {
  const source = c.end - c.start
  const parts = partsOf(c)
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]
    if (t <= p.time0 + p.out || i === parts.length - 1) {
      const o = t - p.time0
      const T = Math.abs(p.k) < 1e-9 ? o * p.s0 : (p.s0 * (Math.exp(p.k * o) - 1)) / p.k
      return Math.min(1, Math.max(0, p.x0 + T / source))
    }
  }
  return 0
}

// カーブを u のところで2つに切る（クリップを分割するとき用）
function splitPoints(points, u) {
  const mid = { x: u, y: curveValue(points, u) }
  const left = points.filter((p) => p.x < u - 1e-6).concat([mid])
  const right = [mid].concat(points.filter((p) => p.x > u + 1e-6))
  return [
    left.map((p) => ({ x: p.x / u, y: p.y })),
    right.map((p) => ({ x: (p.x - u) / (1 - u), y: p.y }))
  ]
}

// 書き出し（Node.js）からも使えるように
if (typeof module !== 'undefined') {
  module.exports = { curveValue, speedPoints, speedAt, volumeAt, partsOf, clipLength, uToTime, timeToU, splitPoints }
}
