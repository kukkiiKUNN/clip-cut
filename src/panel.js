// ===== 右のパネル（速度・音量・エフェクト）=====
// timeline, picked などは app.js のものを使う

let tab = 'speed'                          // 今開いているタブ
let pickedPoint = { speed: 0, volume: 0 }  // カーブで選んでいる点の番号
let dragPoint = null                       // ドラッグ中の点
let allBlur = 0                            // 動画全体のモーションブラー

// 速度と音量の設定（ほとんど同じ作りなので、まとめて書く）
const KINDS = {
  speed: {
    name: '速度',
    key: 'speed',
    curveKey: 'speedCurve',
    min: 0.1,
    max: 10,
    log: true, // 0.1x〜10x は「倍」で増えるので、目盛りをlogにする
    chips: [0.25, 0.5, 1, 1.5, 2, 4],
    presets: {
      'ヒーロー': [{ x: 0, y: 1.5 }, { x: 0.35, y: 1.5 }, { x: 0.45, y: 0.3 }, { x: 0.6, y: 0.3 }, { x: 0.7, y: 1.5 }, { x: 1, y: 1.5 }],
      'モンタージュ': [{ x: 0, y: 1 }, { x: 0.25, y: 3 }, { x: 0.5, y: 0.5 }, { x: 0.75, y: 3 }, { x: 1, y: 1 }],
      '加速': [{ x: 0, y: 0.5 }, { x: 1, y: 3 }],
      '減速': [{ x: 0, y: 3 }, { x: 1, y: 0.5 }]
    }
  },
  volume: {
    name: '音量',
    key: 'volume',
    curveKey: 'volumeCurve',
    min: 0,
    max: 2,
    log: false,
    chips: [0, 0.5, 1, 1.5, 2],
    presets: {
      'フェードイン': [{ x: 0, y: 0 }, { x: 0.15, y: 1 }, { x: 1, y: 1 }],
      'フェードアウト': [{ x: 0, y: 1 }, { x: 0.85, y: 1 }, { x: 1, y: 0 }],
      'イン＆アウト': [{ x: 0, y: 0 }, { x: 0.15, y: 1 }, { x: 0.85, y: 1 }, { x: 1, y: 0 }]
    }
  }
}

// 値の見せ方（1.50x / 150%）
function showValue(kind, v) {
  return kind === 'speed' ? v.toFixed(2) + 'x' : Math.round(v * 100) + '%'
}

function constValue(c, kind) {
  const v = c[KINDS[kind].key]
  return v === undefined ? 1 : v
}

function pickedClip() {
  return timeline.find((c) => c.id === picked) || null
}

// 値 ⇄ 0〜1（スライダーやグラフの高さ用）
function toRate(kind, v) {
  const k = KINDS[kind]
  if (k.log) return Math.log(v / k.min) / Math.log(k.max / k.min)
  return (v - k.min) / (k.max - k.min)
}
function fromRate(kind, r) {
  const k = KINDS[kind]
  r = clamp(r, 0, 1)
  if (k.log) return Number((k.min * Math.pow(k.max / k.min, r)).toFixed(2))
  return Number((k.min + (k.max - k.min) * r).toFixed(2))
}

// ===== パネルの中身を作る =====

function buildKind(kind) {
  const k = KINDS[kind]
  const box = $('tab-' + kind)
  box.innerHTML = `
    <div class="seg">
      <button class="mode" data-mode="normal">標準</button>
      <button class="mode" data-mode="curve">カーブ</button>
    </div>
    <div class="normal">
      <div class="label-row"><span>${k.name}</span><b class="value"></b></div>
      <input type="range" class="slider" min="0" max="1000">
      <div class="chips">${k.chips.map((v) => `<button data-v="${v}">${showValue(kind, v)}</button>`).join('')}</div>
    </div>
    <div class="curve-box">
      <div class="chips">${Object.keys(k.presets).map((n) => `<button data-preset="${n}">${n}</button>`).join('')}</div>
      <svg class="curve" viewBox="0 0 260 150"></svg>
      <div class="label-row"><span class="dim">選んだ点</span><b class="point-value"></b></div>
      <div class="btns">
        <button class="add">＋ 点を追加</button>
        <button class="del">－ 点を削除</button>
        <button class="reset">リセット</button>
      </div>
    </div>
    <p class="dim small info"></p>`

  const q = (s) => box.querySelector(s)

  // 標準 ⇄ カーブ
  box.querySelectorAll('.mode').forEach((b) => {
    b.onclick = () => {
      const c = pickedClip()
      save()
      if (b.dataset.mode === 'curve') {
        const v = constValue(c, kind)
        c[k.curveKey] = c[k.curveKey] || [{ x: 0, y: v }, { x: 1, y: v }]
      } else {
        c[k.curveKey] = null
      }
      pickedPoint[kind] = 0
      changed()
    }
  })

  // スライダー
  q('.slider').addEventListener('pointerdown', () => save())
  q('.slider').oninput = () => {
    pickedClip()[k.key] = fromRate(kind, q('.slider').value / 1000)
    changed()
  }

  // よく使う値のボタン・プリセット
  box.querySelectorAll('[data-v]').forEach((b) => {
    b.onclick = () => {
      save()
      pickedClip()[k.key] = Number(b.dataset.v)
      changed()
    }
  })
  box.querySelectorAll('[data-preset]').forEach((b) => {
    b.onclick = () => {
      save()
      pickedClip()[k.curveKey] = k.presets[b.dataset.preset].map((p) => ({ ...p }))
      pickedPoint[kind] = 0
      changed()
    }
  })

  // 点を追加：再生ヘッドがこのクリップの中ならそこに、ちがうなら一番広いすき間のまん中に
  q('.add').onclick = () => {
    const c = pickedClip()
    const pts = c[k.curveKey]
    let x = null
    const i = timeline.indexOf(c)
    const inside = now - startOf(i)
    if (inside > 0 && inside < lenOf(c)) x = timeToU(c, inside)
    if (x === null || pts.some((p) => Math.abs(p.x - x) < 0.03)) {
      let best = 0
      for (let j = 1; j < pts.length; j++) if (pts[j].x - pts[j - 1].x > pts[best + 1].x - pts[best].x) best = j - 1
      x = (pts[best].x + pts[best + 1].x) / 2
    }
    save()
    const point = { x, y: Number(curveValue(pts, x).toFixed(2)) }
    pts.push(point)
    pts.sort((a, b) => a.x - b.x)
    pickedPoint[kind] = pts.indexOf(point)
    changed()
  }

  // 点を削除（はしっこの点は消せない）
  q('.del').onclick = () => {
    const pts = pickedClip()[k.curveKey]
    const j = pickedPoint[kind]
    if (j <= 0 || j >= pts.length - 1) return toast('はしっこの点は消せないよ')
    save()
    pts.splice(j, 1)
    pickedPoint[kind] = j - 1
    changed()
  }

  q('.reset').onclick = () => {
    save()
    pickedClip()[k.curveKey] = [{ x: 0, y: 1 }, { x: 1, y: 1 }]
    pickedPoint[kind] = 0
    changed()
  }

  // グラフの点をドラッグ
  const svg = q('.curve')
  svg.addEventListener('pointerdown', (e) => {
    const pts = pickedClip()[k.curveKey]
    const m = svgPos(svg, e)
    let near = -1
    let dist = 16
    pts.forEach((p, j) => {
      const d = Math.hypot(xToPx(p.x) - m.x, yToPx(kind, p.y) - m.y)
      if (d < dist) {
        dist = d
        near = j
      }
    })
    if (near < 0) return
    save()
    pickedPoint[kind] = near
    dragPoint = { kind, j: near }
    svg.setPointerCapture(e.pointerId)
    drawPanel()
  })
  svg.addEventListener('pointermove', (e) => {
    if (!dragPoint || dragPoint.kind !== kind) return
    const pts = pickedClip()[k.curveKey]
    const j = dragPoint.j
    const m = svgPos(svg, e)
    const p = pts[j]
    if (j > 0 && j < pts.length - 1) {
      // まん中の点は左右に動かせる（となりの点はこえない）
      p.x = clamp(pxToX(m.x), pts[j - 1].x + 0.01, pts[j + 1].x - 0.01)
    }
    p.y = fromRate(kind, (150 - 14 - m.y) / (150 - 28))
    changed()
  })
  svg.addEventListener('pointerup', () => (dragPoint = null))
}

// ===== グラフの座標 =====

function svgPos(svg, e) {
  const r = svg.getBoundingClientRect()
  return { x: ((e.clientX - r.left) / r.width) * 260, y: ((e.clientY - r.top) / r.height) * 150 }
}
function xToPx(x) {
  return 14 + x * (260 - 28)
}
function pxToX(px) {
  return clamp((px - 14) / (260 - 28), 0, 1)
}
function yToPx(kind, v) {
  return 150 - 14 - toRate(kind, v) * (150 - 28)
}

function drawCurve(kind, c) {
  const k = KINDS[kind]
  const svg = $('tab-' + kind).querySelector('.curve')
  const pts = c[k.curveKey]
  if (!pts) return

  const y1 = yToPx(kind, 1)
  let html = `<rect x="0" y="0" width="260" height="150" rx="10" class="bg"/>`
  html += `<line x1="14" x2="246" y1="${y1}" y2="${y1}" class="base"/>`
  html += `<text x="16" y="${y1 - 5}" class="lbl">${showValue(kind, 1)}</text>`
  html += `<text x="248" y="24" class="lbl" text-anchor="end">${showValue(kind, k.max)}</text>`
  html += `<text x="248" y="144" class="lbl" text-anchor="end">${showValue(kind, k.min)}</text>`

  // 再生ヘッドの位置
  const i = timeline.indexOf(c)
  const inside = now - startOf(i)
  if (inside >= 0 && inside <= lenOf(c)) {
    const px = xToPx(timeToU(c, inside))
    html += `<line x1="${px}" x2="${px}" y1="8" y2="142" class="head"/>`
  }

  html += `<polyline points="${pts.map((p) => xToPx(p.x) + ',' + yToPx(kind, p.y)).join(' ')}" class="line"/>`
  pts.forEach((p, j) => {
    const cls = j === pickedPoint[kind] ? 'dot on' : 'dot'
    html += `<circle cx="${xToPx(p.x)}" cy="${yToPx(kind, p.y)}" r="${j === pickedPoint[kind] ? 7 : 5.5}" class="${cls}"/>`
  })
  svg.innerHTML = html
}

// ===== パネルを今の状態に合わせる =====

function drawPanel() {
  const c = pickedClip()
  $('allBox').classList.toggle('hidden', !!c)
  $('clipBox').classList.toggle('hidden', !c)

  $('allBlur').value = allBlur
  $('allBlurText').textContent = allBlur
  if (!c) return

  $('clipTitle').textContent = c.name
  document.querySelectorAll('#panel .tabs button').forEach((b) => b.classList.toggle('on', b.dataset.tab === tab))
  for (const name of ['speed', 'volume', 'effect']) $('tab-' + name).classList.toggle('hidden', name !== tab)

  for (const kind of ['speed', 'volume']) {
    const k = KINDS[kind]
    const box = $('tab-' + kind)
    const isCurve = !!c[k.curveKey]
    box.querySelectorAll('.mode').forEach((b) => b.classList.toggle('on', (b.dataset.mode === 'curve') === isCurve))
    box.querySelector('.normal').classList.toggle('hidden', isCurve)
    box.querySelector('.curve-box').classList.toggle('hidden', !isCurve)

    const v = constValue(c, kind)
    box.querySelector('.value').textContent = showValue(kind, v)
    if (document.activeElement !== box.querySelector('.slider')) {
      box.querySelector('.slider').value = Math.round(toRate(kind, v) * 1000)
    }

    if (isCurve) {
      const pts = c[k.curveKey]
      pickedPoint[kind] = clamp(pickedPoint[kind], 0, pts.length - 1)
      box.querySelector('.point-value').textContent = showValue(kind, pts[pickedPoint[kind]].y)
      drawCurve(kind, c)
    }
  }

  $('tab-speed').querySelector('.info').textContent = `長さ ${fmt(lenOf(c))}（元の長さ ${fmt(c.end - c.start)}）`
  $('tab-volume').querySelector('.info').textContent = '※100%より大きい音はプレビューでは100%で鳴るよ（書き出しではちゃんと大きくなる）'

  $('clipBlur').value = c.blur || 0
  $('clipBlurText').textContent = c.blur || 0
}

// 再生中にグラフの赤い線だけ動かす
function drawPanelHead() {
  const c = pickedClip()
  if (!c || tab === 'effect') return
  if (c[KINDS[tab].curveKey] && !dragPoint) drawCurve(tab, c)
}

// ===== はじめに1回だけ =====

function setupPanel() {
  buildKind('speed')
  buildKind('volume')

  document.querySelectorAll('#panel .tabs button').forEach((b) => {
    b.onclick = () => {
      tab = b.dataset.tab
      drawPanel()
    }
  })

  $('clipBlur').addEventListener('pointerdown', () => save())
  $('clipBlur').oninput = () => {
    pickedClip().blur = Number($('clipBlur').value)
    drawTimeline()
    saveSoon()
  }

  $('allBlur').oninput = () => {
    allBlur = Number($('allBlur').value)
    drawPanel()
    saveSoon()
  }
}
