// ===== 左の引き出し（メディア・テキスト・速度・音量・エフェクト）=====
// timeline, texts, picked などは app.js のものを使う

let tool = 'media'                         // 今開いている道具
let drawerOpen = true                      // 引き出しが開いてる？
let pickedPoint = { speed: 0, volume: 0 }  // カーブで選んでいる点の番号
let dragPoint = null                       // ドラッグ中の点
let allBlur = 0                            // 動画全体のモーションブラー
let editingId = null                       // 今フォームに出しているテキストのid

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

// ===== 引き出しを今の状態に合わせる =====

function drawPanel() {
  $$('#rail button[data-tool]').forEach((b) => b.classList.toggle('on', drawerOpen && b.dataset.tool === tool))
  $('main').classList.toggle('closed', !drawerOpen || !!popups.tools) // 別ウィンドウに出てるときは、ここは閉じる

  const c = pickedClip()
  const needClip = (tool === 'speed' || tool === 'volume') && !c
  $$('.pane').forEach((p) => p.classList.toggle('hidden', p.dataset.pane !== tool || needClip))
  $('needClip').classList.toggle('hidden', !needClip)
  $$('.clip-name').forEach((el) => (el.textContent = c ? c.name : ''))

  // エフェクト
  $('clipBlurBox').classList.toggle('hidden', !c)
  $('allBlur').value = allBlur
  $('allBlurText').textContent = allBlur
  if (c) {
    $('clipBlur').value = c.blur || 0
    $('clipBlurText').textContent = c.blur || 0
  }

  if (tool === 'text') drawTextPane()
  if (!c) return

  for (const kind of ['speed', 'volume']) {
    const k = KINDS[kind]
    const box = $('tab-' + kind)
    const isCurve = !!c[k.curveKey]
    box.querySelectorAll('.mode').forEach((b) => b.classList.toggle('on', (b.dataset.mode === 'curve') === isCurve))
    box.querySelector('.normal').classList.toggle('hidden', isCurve)
    box.querySelector('.curve-box').classList.toggle('hidden', !isCurve)

    const v = constValue(c, kind)
    box.querySelector('.value').textContent = showValue(kind, v)
    if (!isFocused(box.querySelector('.slider'))) {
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
}

// 再生中にグラフの赤い線だけ動かす
function drawPanelHead() {
  const c = pickedClip()
  if (!c || !drawerOpen || (tool !== 'speed' && tool !== 'volume')) return
  if (c[KINDS[tool].curveKey] && !dragPoint) drawCurve(tool, c)
}

// クリップを選んだとき：引き出しをクリップの設定にする
function focusClip() {
  pickedText = null
  if (tool !== 'speed' && tool !== 'volume' && tool !== 'effect') tool = 'speed'
  drawerOpen = true
}

// テキストを選んだとき：引き出しをテキストにする
function focusText() {
  picked = null
  tool = 'text'
  drawerOpen = true
}

// ===== テキストの引き出し =====

function pickedTextItem() {
  return texts.find((t) => t.id === pickedText) || null
}

function addText(style) {
  const start = clamp(now, 0, Math.max(0, totalTime() - 0.5))
  const item = newText(nextId++, start)
  if (style) Object.assign(item, style)
  texts.push(item)
  pickedText = item.id
  focusText()
}

const options = (list) => Object.entries(list).map(([v, name]) => `<option value="${v}">${name}</option>`).join('')

function drawTextPane() {
  const box = $('textEdit')
  const it = pickedTextItem()
  if (!it) {
    editingId = null
    box.innerHTML = '<p class="dim small">タイムラインのテキスト（紫の段）をクリックすると、ここで編集できるよ。プレビューの文字はドラッグで動かせるよ。</p>'
    return
  }
  if (it.id !== editingId) {
    editingId = it.id
    box.innerHTML = `
      <textarea data-k="text" rows="2" placeholder="文字を入力"></textarea>
      <div class="sub">文字</div>
      <div class="row2"><span>フォント</span><select data-k="font">${Object.keys(FONTS).map((f) => `<option>${f}</option>`).join('')}</select></div>
      <div class="row2"><span>大きさ</span><input type="range" data-k="size" min="20" max="300"><b class="num" data-show="size"></b></div>
      <div class="row2"><span>色</span><input type="color" data-k="color"><label class="dim"><input type="checkbox" data-k="bold"> 太字</label></div>
      <div class="row2"><span>ふち</span><input type="range" data-k="stroke" min="0" max="20"><input type="color" data-k="strokeColor"></div>
      <div class="row2"><span>光る</span><input type="checkbox" data-on="glow"><input type="color" data-k="glow"></div>
      <div class="row2"><span>背景</span><input type="checkbox" data-on="bg"><input type="color" data-k="bg"></div>
      <div class="sub">タイミング（秒）</div>
      <div class="row2"><span>出る時間</span><input type="number" data-k="start" min="0" step="0.1"></div>
      <div class="row2"><span>長さ</span><input type="number" data-k="length" min="0.2" step="0.1"></div>
      <div class="sub">アニメーション</div>
      <div class="row2"><span>出るとき</span><select data-k="inAnim">${options(IN_ANIMS)}</select></div>
      <div class="row2"><span>└ 秒数</span><input type="range" data-k="inDur" min="0.1" max="3" step="0.1"><b class="num" data-show="inDur"></b></div>
      <div class="row2"><span>消えるとき</span><select data-k="outAnim">${options(OUT_ANIMS)}</select></div>
      <div class="row2"><span>└ 秒数</span><input type="range" data-k="outDur" min="0.1" max="3" step="0.1"><b class="num" data-show="outDur"></b></div>
      <div class="row2"><span>ずっと</span><select data-k="loopAnim">${options(LOOP_ANIMS)}</select></div>
      <button class="del-text">このテキストを削除</button>`

    // さわり始めたら「元に戻す」用に記録
    box.querySelectorAll('[data-k], [data-on]').forEach((el) => {
      el.addEventListener('focus', () => save())
      el.addEventListener('pointerdown', () => save())
    })

    // 値が変わったら反映
    box.querySelectorAll('[data-k]').forEach((el) => {
      el.addEventListener('input', () => {
        const item = pickedTextItem()
        const k = el.dataset.k
        let v = el.type === 'checkbox' ? el.checked : el.value
        if (el.type === 'range' || el.type === 'number') v = Number(v) || 0
        if (k === 'start') v = Math.max(0, v)
        if (k === 'length') v = Math.max(0.2, v)
        item[k] = v
        // 光る・背景は、色を選んだら自動でオンにする
        if (k === 'glow' || k === 'bg') box.querySelector(`[data-on="${k}"]`).checked = true
        changed()
      })
    })
    box.querySelectorAll('[data-on]').forEach((el) => {
      el.addEventListener('input', () => {
        const k = el.dataset.on
        pickedTextItem()[k] = el.checked ? box.querySelector(`[data-k="${k}"]`).value : ''
        changed()
      })
    })
    box.querySelector('.del-text').onclick = removeText
  }
  fillTextForm(it)
}

// フォームに今の値を入れる（さわってる最中のところはそのまま）
function fillTextForm(it) {
  const box = $('textEdit')
  box.querySelectorAll('[data-k]').forEach((el) => {
    if (isFocused(el)) return
    const k = el.dataset.k
    if (el.type === 'checkbox') el.checked = !!it[k]
    else if (el.type === 'color') el.value = it[k] || (k === 'glow' ? '#00e5ff' : '#000000')
    else if (el.type === 'number') el.value = Number(it[k]).toFixed(1)
    else el.value = it[k]
  })
  box.querySelectorAll('[data-on]').forEach((el) => (el.checked = !!it[el.dataset.on]))
  box.querySelectorAll('[data-show]').forEach((el) => {
    const v = it[el.dataset.show]
    el.textContent = el.dataset.show === 'size' ? v : Number(v).toFixed(1) + 's'
  })
}

function removeText() {
  if (!pickedTextItem()) return
  save()
  texts = texts.filter((t) => t.id !== pickedText)
  pickedText = null
  changed()
}

// ===== はじめに1回だけ =====

function setupPanel() {
  buildKind('speed')
  buildKind('volume')

  // 左はしのアイコン：押したら開く、もう一回押したら閉じる
  document.querySelectorAll('#rail button[data-tool]').forEach((b) => {
    b.onclick = () => {
      if (popups.tools) {
        // 道具が別ウィンドウのときは、そっちを切りかえて前に出す
        tool = b.dataset.tool
        drawerOpen = true
        popups.tools.focus()
      } else if (drawerOpen && tool === b.dataset.tool) {
        drawerOpen = false
      } else {
        tool = b.dataset.tool
        drawerOpen = true
      }
      drawPanel()
    }
  })

  // テキストのスタイル見本
  for (const [name, st] of Object.entries(TEXT_STYLES)) {
    const b = document.createElement('button')
    b.textContent = 'Aa'
    b.title = name
    b.style.color = st.color
    b.style.fontFamily = FONTS[st.font]
    if (st.stroke) b.style.webkitTextStroke = `1px ${st.strokeColor}`
    if (st.glow) b.style.textShadow = `0 0 8px ${st.glow}`
    if (st.bg) b.style.background = st.bg
    b.onclick = () => {
      save()
      const it = pickedTextItem()
      if (it) Object.assign(it, st)
      else addText(st)
      changed()
    }
    $('styleList').appendChild(b)
  }
  $('addTextBtn').onclick = () => {
    save()
    addText()
    changed()
  }

  // モーションブラー
  $('clipBlur').addEventListener('pointerdown', () => save())
  $('clipBlur').oninput = () => {
    pickedClip().blur = Number($('clipBlur').value)
    $('clipBlurText').textContent = $('clipBlur').value
    drawTimeline()
    blurChanged()
    saveSoon()
  }
  $('allBlur').oninput = () => {
    allBlur = Number($('allBlur').value)
    $('allBlurText').textContent = allBlur
    blurChanged()
    saveSoon()
  }
}
