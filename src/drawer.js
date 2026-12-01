// ===== 左のライブラリと、右のインスペクター（選んだものの設定）=====
// timeline, texts, picked などは app.js のものを使う

let tool = 'media'                         // 左で開いているタブ
let drawerOpen = true                      // （前のバージョンの名残：いつも true）
let itab = { clip: 'video', text: 'text', audio: 'audio', join: 'trans', none: 'detail' } // 右のタブ（選んでるものごと）
let pickedPoint = { speed: 0, volume: 0 }  // カーブで選んでいる点の番号
let dragPoint = null                       // ドラッグ中の点
let allBlur = 0                            // 動画全体のモーションブラー
let editingId = null                       // 今フォームに出しているテキストのid
let editingAudio = null                    // 今フォームに出している音のid

// 右のインスペクターのタブ
const ITABS = {
  clip: [['video', '動画'], ['speed', '速度'], ['volume', '音声'], ['filter', 'フィルター'], ['effect', 'エフェクト']],
  join: [['trans', 'トランジション']],
  text: [['text', 'テキスト'], ['anim', 'アニメーション']],
  audio: [['audio', '音声']],
  none: [['detail', '詳細']]
}

// 左のカテゴリ
const CATS = {
  media: ['メディア'], audio: ['自分の音'], text: ['テキスト', 'スタイル'], caption: ['自動字幕'],
  effect: ['動画エフェクト'], filter: ['フィルター'], trans: ['トランジション'], highlight: ['ハイライト']
}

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
  return allClips().find((c) => c.id === picked) || null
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
        <button class="add" data-icon="plus">点を追加</button>
        <button class="del" data-icon="minus">点を削除</button>
        <button class="reset">リセット</button>
      </div>
    </div>
    <p class="dim small info"></p>`
  fillIcons(box)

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
    const inside = now - clipAt(c)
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
  const inside = now - clipAt(c)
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

// 今、何を選んでる？
function pickedJoinClip() {
  return timeline.find((c) => c.id === pickedJoin) || null
}

function selMode() {
  if (pickedJoinClip()) return 'join'
  if (pickedClip()) return 'clip'
  if (pickedTextItem()) return 'text'
  if (pickedAudioItem()) return 'audio'
  return 'none'
}

function drawPanel() {
  // 左：ライブラリ
  $$('#tabs button[data-tool]').forEach((b) => b.classList.toggle('on', b.dataset.tool === tool))
  $$('.pane').forEach((p) => p.classList.toggle('hidden', p.dataset.pane !== tool))
  $('cats').innerHTML = (CATS[tool] || []).map((n, i) => `<button class="${i === 0 ? 'on' : ''}">${n}</button>`).join('')
  $('main').classList.toggle('closed', !!popups.tools) // 別ウィンドウに出てるときは、ここは閉じる
  if (tool === 'highlight') drawHlList()
  const c = pickedClip()
  $$('#fxList .fx').forEach((el) => el.classList.toggle('on', !!c && el.dataset.v === (c.effect ? c.effect.type : 'none')))
  const j = pickedJoinClip()
  $$('#transList .fx').forEach((el) => el.classList.toggle('on', !!j && el.dataset.v === (j.trans ? j.trans.type : 'none')))
  $$('#filterList .fx').forEach((el) => el.classList.toggle('on', !!c && el.dataset.v === (c.filter ? c.filter.type : 'none')))

  // 右：インスペクター
  const mode = selMode()
  const tabs = ITABS[mode]
  if (!tabs.some((t) => t[0] === itab[mode])) itab[mode] = tabs[0][0]
  const cur = itab[mode]
  $('itabs').innerHTML = tabs.map(([k, n]) => `<button data-itab="${k}" class="${k === cur ? 'on' : ''}">${n}</button>`).join('')
  $('itabs').querySelectorAll('button').forEach((b) => {
    b.onclick = () => {
      itab[mode] = b.dataset.itab
      drawPanel()
    }
  })
  const pane = cur === 'anim' ? 'text' : cur
  $$('.ipane').forEach((p) => p.classList.toggle('hidden', p.dataset.ipane !== pane))

  if (mode === 'clip') {
    if (cur === 'video') drawTfPane(c)
    if (cur === 'speed' || cur === 'volume') drawKind(cur, c)
    if (cur === 'effect') drawFxPane(c)
    if (cur === 'filter') drawFilterPane(c)
  }
  if (mode === 'join') drawTransPane(pickedJoinClip())
  if (mode === 'text') drawTextPane(cur)
  if (mode === 'audio') drawAudioPane()
  if (mode === 'none') drawDetail()
}

// 速度・音量のタブの中身
function drawKind(kind, c) {
  const k = KINDS[kind]
  const box = $('tab-' + kind)
  const isCurve = !!c[k.curveKey]
  box.querySelectorAll('.mode').forEach((b) => b.classList.toggle('on', (b.dataset.mode === 'curve') === isCurve))
  box.querySelector('.normal').classList.toggle('hidden', isCurve)
  box.querySelector('.curve-box').classList.toggle('hidden', !isCurve)

  const v = constValue(c, kind)
  box.querySelector('.value').textContent = showValue(kind, v)
  if (!isFocused(box.querySelector('.slider'))) box.querySelector('.slider').value = Math.round(toRate(kind, v) * 1000)
  if (isCurve) {
    const pts = c[k.curveKey]
    pickedPoint[kind] = clamp(pickedPoint[kind], 0, pts.length - 1)
    box.querySelector('.point-value').textContent = showValue(kind, pts[pickedPoint[kind]].y)
    drawCurve(kind, c)
  }
  box.querySelector('.info').textContent =
    kind === 'speed'
      ? `長さ ${fmt(lenOf(c))}（元の長さ ${fmt(c.end - c.start)}）`
      : '※100%より大きい音はプレビューでは100%で鳴るよ（書き出しではちゃんと大きくなる）'
}

// 何も選んでないとき：詳細
function drawDetail() {
  $('dName').textContent = project ? project.name : ''
  $('dPath').textContent = project ? `ムービー/ClipCut/${project.name}` : ''
  $('dLength').textContent = fmt(totalTime())
  $('dRatio').textContent = ratio
  $('dSize').textContent = $('sizeSel').selectedOptions[0].textContent.replace(/（.*/, '')
  $('dFps').textContent = Number($('fpsSel').value).toFixed(2) + 'fps'
  drawCanvasPane()
  if (!isFocused($('allBlur'))) $('allBlur').value = allBlur
  $('allBlurText').textContent = allBlur
}

// 再生中に、右のパネルの「時間で変わるところ」だけ描き直す
function drawPanelHead() {
  const c = pickedClip()
  if (!c) return
  if (itab.clip === 'video') drawTfPane(c) // キーフレームで値が変わる
  const kind = itab.clip
  if ((kind === 'speed' || kind === 'volume') && c[KINDS[kind].curveKey] && !dragPoint) drawCurve(kind, c)
}

// クリップを選んだとき
function focusClip() {
  pickedText = null
  pickedAudio = null
  pickedJoin = null
}

// 音を選んだとき
function focusAudio() {
  picked = null
  pickedText = null
  pickedJoin = null
}

// テキストを選んだとき
function focusText() {
  picked = null
  pickedAudio = null
  pickedJoin = null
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
  placeOn(item, null) // あいてる段に置く（なければ新しい段を作る）
  pickedText = item.id
  focusText()
}

const options = (list) => Object.entries(list).map(([v, name]) => `<option value="${v}">${name}</option>`).join('')

function drawTextPane(cur) {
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
      <div class="tx-basic">
      <textarea data-k="text" rows="2" placeholder="文字を入力"></textarea>
      <div class="sub">文字</div>
      <div class="row2"><span>フォント</span><select data-k="font">${Object.keys(FONTS).map((f) => `<option>${f}</option>`).join('')}</select></div>
      <div class="row2"><span>大きさ</span><input type="range" data-k="size" min="20" max="300"><b class="num" data-show="size"></b></div>
      <div class="row2"><span>色</span><input type="color" data-k="color"><label class="dim"><input type="checkbox" data-k="bold"> 太字</label><label class="dim"><input type="checkbox" data-k="italic"> ななめ</label></div>
      <div class="row2"><span>ふち</span><input type="range" data-k="stroke" min="0" max="20"><input type="color" data-k="strokeColor"></div>
      <div class="row2"><span>光る</span><input type="checkbox" data-on="glow"><input type="color" data-k="glow"></div>
      <div class="row2"><span>背景</span><input type="checkbox" data-on="bg"><input type="color" data-k="bg"></div>
      <div class="row2"><span>影</span><input type="checkbox" data-on="shadow"><input type="color" data-k="shadow"></div>
      <div class="sub">タイミング（秒）</div>
      <div class="row2"><span>出る時間</span><input type="number" data-k="start" min="0" step="0.1"></div>
      <div class="row2"><span>長さ</span><input type="number" data-k="length" min="0.2" step="0.1"></div>
      <button class="del-text">このテキストを削除</button>
      </div>
      <div class="tx-anim">
      <div class="row2"><span>出るとき</span><select data-k="inAnim">${options(IN_ANIMS)}</select></div>
      <div class="row2"><span>└ 秒数</span><input type="range" data-k="inDur" min="0.1" max="3" step="0.1"><b class="num" data-show="inDur"></b></div>
      <div class="row2"><span>消えるとき</span><select data-k="outAnim">${options(OUT_ANIMS)}</select></div>
      <div class="row2"><span>└ 秒数</span><input type="range" data-k="outDur" min="0.1" max="3" step="0.1"><b class="num" data-show="outDur"></b></div>
      <div class="row2"><span>ずっと</span><select data-k="loopAnim">${options(LOOP_ANIMS)}</select></div>
      </div>`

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
        if (k === 'glow' || k === 'bg' || k === 'shadow') box.querySelector(`[data-on="${k}"]`).checked = true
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
  box.querySelector('.tx-basic').classList.toggle('hidden', cur === 'anim')
  box.querySelector('.tx-anim').classList.toggle('hidden', cur !== 'anim')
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

// ===== 変形（位置・大きさ・回転・キーフレーム）=====

// 選んでるクリップの中で、今何秒目か
function insideOf(c) {
  return clamp(now - clipAt(c), 0, lenOf(c))
}

function keyHere(c) {
  const t = insideOf(c)
  return (c.keys || []).find((k) => Math.abs(k.t - t) < 0.02)
}

// 書き出したときのピクセルで、位置を表す（まん中が 0）
function pxSize() {
  return canvasSize(ratio, '1080')
}

function drawTfPane(c) {
  const tf = tfAt(c, insideOf(c))
  const { W, H } = pxSize()
  const show = { s: Math.round(tf.s * 100), x: Math.round((tf.x - 0.5) * W), y: Math.round((tf.y - 0.5) * H), r: Math.round(tf.r * 10) / 10 }
  $$('[data-tf]').forEach((el) => {
    if (!isFocused(el)) el.value = tf[el.dataset.tf]
  })
  $$('[data-tfn]').forEach((el) => {
    if (!isFocused(el)) el.value = show[el.dataset.tfn]
  })
  const here = !!keyHere(c)
  $$('#tfEdit .kf').forEach((b) => {
    b.classList.toggle('on', here)
    b.innerHTML = icon(here ? 'diamondOn' : 'diamond', 15)
  })
  const n = (c.keys || []).length
  $('keyInfo').textContent = n ? `キーフレーム ${n}個` : 'キーフレームなし'
}

function setupTfPane() {
  $('tfEdit').innerHTML = `
    <div class="prop"><span>スケール</span>
      <div class="inputs"><input type="range" data-tf="s" min="0.1" max="5" step="0.01"><input type="number" data-tfn="s" step="1" style="width:64px">%</div>
      <button class="kf" title="キーフレーム" data-icon="diamond"></button></div>
    <div class="prop"><span>位置</span>
      <div class="inputs"><label>X<input type="number" data-tfn="x" step="1"></label><label>Y<input type="number" data-tfn="y" step="1"></label></div>
      <button class="kf" title="キーフレーム" data-icon="diamond"></button></div>
    <div class="prop"><span>回転</span>
      <div class="inputs"><input type="range" data-tf="r" min="-180" max="180" step="1"><input type="number" data-tfn="r" step="1" style="width:64px">°</div>
      <button class="kf" title="キーフレーム" data-icon="diamond"></button></div>
    <div class="align">
      <button data-al="left" title="左にそろえる" data-icon="alignLeft"></button>
      <button data-al="hcenter" title="横のまん中" data-icon="alignHCenter"></button>
      <button data-al="right" title="右にそろえる" data-icon="alignRight"></button>
      <button data-al="top" title="上にそろえる" data-icon="alignTop"></button>
      <button data-al="vcenter" title="たてのまん中" data-icon="alignVCenter"></button>
      <button data-al="bottom" title="下にそろえる" data-icon="alignBottom"></button>
    </div>
    <p class="dim small">プレビューで動画をドラッグして動かしたり、四すみの丸で大きさを変えたりもできるよ。</p>
    <div class="sub">キーフレーム（時間で動かす）</div>
    <div class="keys">
      <button id="keyPrev" title="前のキーフレームへ" data-icon="prev"></button>
      <button id="keyNext" title="次のキーフレームへ" data-icon="next"></button>
      <span id="keyInfo" class="dim small"></span>
    </div>
    <p class="dim small">右はしのひし形を押すと、今の「位置・大きさ・回転」をおぼえるよ（ぬりつぶしになる）。2つ以上あると、そのあいだをなめらかに動く（ズームインとか）。</p>
    <button id="tfReset" class="small">変形を元に戻す</button>`
  fillIcons($('tfEdit'))

  // 変えた値を反映
  const apply = (change) => {
    const c = pickedClip()
    setTf(c, insideOf(c), change)
    drawLayers()
    drawOverlay()
    drawTfPane(c)
    drawTimeline()
    saveSoon()
  }
  $$('[data-tf], [data-tfn]').forEach((el) => {
    el.addEventListener('pointerdown', () => save())
    el.addEventListener('focus', () => save())
  })
  $$('[data-tf]').forEach((el) => {
    el.addEventListener('input', () => apply({ [el.dataset.tf]: Number(el.value) }))
  })
  $$('[data-tfn]').forEach((el) => {
    el.addEventListener('input', () => {
      const v = Number(el.value) || 0
      const { W, H } = pxSize()
      const k = el.dataset.tfn
      if (k === 's') apply({ s: clamp(v / 100, 0.1, 5) })
      if (k === 'x') apply({ x: 0.5 + v / W })
      if (k === 'y') apply({ y: 0.5 + v / H })
      if (k === 'r') apply({ r: v })
    })
  })

  // そろえる
  $$('[data-al]').forEach((b) => {
    b.onclick = () => {
      const c = pickedClip()
      const tf = tfAt(c, insideOf(c))
      const { W, H } = pxSize()
      const fit = fitSize(c.ratio || 16 / 9, W, H)
      const hw = (fit.w * tf.s) / 2 / W // 動画の横はばの半分（0〜1で）
      const hh = (fit.h * tf.s) / 2 / H
      save()
      const al = b.dataset.al
      if (al === 'left') apply({ x: hw })
      if (al === 'hcenter') apply({ x: 0.5 })
      if (al === 'right') apply({ x: 1 - hw })
      if (al === 'top') apply({ y: hh })
      if (al === 'vcenter') apply({ y: 0.5 })
      if (al === 'bottom') apply({ y: 1 - hh })
    }
  })

  // ◇（キーフレーム）
  $$('#tfEdit .kf').forEach((b) => {
    b.onclick = () => {
      const c = pickedClip()
      const t = insideOf(c)
      save()
      const here = keyHere(c)
      if (here) {
        c.tf = tfAt(c, t) // 消しても、今の見た目はそのまま
        c.keys = c.keys.filter((k) => k !== here)
      } else {
        c.keys = c.keys || []
        c.keys.push({ t, ...tfAt(c, t) })
        c.keys.sort((a, b) => a.t - b.t)
      }
      changed()
    }
  })

  const jump = (dir) => {
    const c = pickedClip()
    const t = insideOf(c)
    const keys = c.keys || []
    const key = dir > 0 ? keys.find((k) => k.t > t + 0.02) : [...keys].reverse().find((k) => k.t < t - 0.02)
    if (key) seek(clipAt(c) + key.t)
  }
  $('keyPrev').onclick = () => jump(-1)
  $('keyNext').onclick = () => jump(1)

  $('tfReset').onclick = () => {
    const c = pickedClip()
    save()
    c.tf = null
    c.keys = []
    changed()
  }
}

// ===== トランジション（つなぎ目）=====

// つなぎ目にトランジションを付ける（前のクリップをおぼえておく）
function setTrans(c, trans) {
  const i = timeline.indexOf(c)
  c.trans = trans && i > 0 ? { ...trans, prev: timeline[i - 1].id } : null
}

function removeJoin() {
  const c = pickedJoinClip()
  if (!c) return
  save()
  c.trans = null
  changed()
}

function drawTransPane(c) {
  const i = timeline.indexOf(c)
  $('transNote').textContent = `「${timeline[i - 1].name}」→「${c.name}」のつなぎ目`
  const type = c.trans ? c.trans.type : 'none'
  $('transName').textContent = 'いま：' + TRANSITIONS[type]
  const dur = c.trans ? c.trans.dur : 0.5
  if (!isFocused($('transDur'))) $('transDur').value = dur
  $('transDurText').textContent = dur.toFixed(1) + 's'
}

function setupTransPane() {
  $('transList').innerHTML = Object.entries(TRANSITIONS)
    .map(([v, name]) => `<button class="fx t" data-v="${v}"><div class="mini"><i></i><b></b></div>${name}</button>`)
    .join('')
  $$('#transList .fx').forEach((el) => {
    el.onclick = () => {
      const c = pickedJoinClip()
      if (!c) return toast('先にタイムラインのつなぎ目のボタンを押して選んでね')
      save()
      setTrans(c, el.dataset.v === 'none' ? null : { type: el.dataset.v, dur: c.trans ? c.trans.dur : 0.5 })
      changed()
    }
  })
  $('transDur').addEventListener('pointerdown', () => save())
  $('transDur').oninput = () => {
    const c = pickedJoinClip()
    if (!c.trans) setTrans(c, { type: 'fade', dur: 0.5 })
    c.trans.dur = Number($('transDur').value)
    changed()
  }
  $('transRemove').onclick = removeJoin
  $('transAllBtn').onclick = () => {
    const c = pickedJoinClip()
    save()
    timeline.forEach((x, i) => {
      if (i > 0) setTrans(x, c.trans ? { ...c.trans } : null)
    })
    changed()
    toast('全部のつなぎ目に付けたよ')
  }
}

// ===== エフェクト =====

function drawFxPane(c) {
  const type = c.effect ? c.effect.type : 'none'
  $('fxName').textContent = type === 'none' ? 'エフェクトなし' : 'いま：' + EFFECTS[type]
  const power = c.effect ? c.effect.power : 60
  if (!isFocused($('fxPower'))) $('fxPower').value = power
  $('fxPowerText').textContent = power
  if (!isFocused($('fadeIn'))) $('fadeIn').value = c.fadeIn || 0
  if (!isFocused($('fadeOut'))) $('fadeOut').value = c.fadeOut || 0
  $('fadeInText').textContent = (c.fadeIn || 0).toFixed(1) + 's'
  $('fadeOutText').textContent = (c.fadeOut || 0).toFixed(1) + 's'
  if (!isFocused($('clipBlur'))) $('clipBlur').value = c.blur || 0
  $('clipBlurText').textContent = c.blur || 0
}

function setupFxPane() {
  $('fxList').innerHTML = Object.entries(EFFECTS)
    .map(([v, name]) => `<button class="fx" data-v="${v}"><div class="mini"><i></i></div>${name}</button>`)
    .join('')
  $$('#fxList .fx').forEach((el) => {
    el.onclick = () => {
      const c = pickedClip()
      if (!c) return toast('先にタイムラインのクリップを選んでね')
      save()
      c.effect = el.dataset.v === 'none' ? null : { type: el.dataset.v, power: c.effect ? c.effect.power : 60 }
      itab.clip = 'effect'
      changed()
    }
  })
  $('fxPower').addEventListener('pointerdown', () => save())
  $('fxPower').oninput = () => {
    const c = pickedClip()
    if (!c.effect) return
    c.effect.power = Number($('fxPower').value)
    $('fxPowerText').textContent = c.effect.power
    drawLayers()
    saveSoon()
  }
  $('fxRemove').onclick = () => {
    save()
    pickedClip().effect = null
    changed()
  }
}

// ===== フィルター =====

function drawFilterPane(c) {
  const type = c.filter ? c.filter.type : 'none'
  $('filterName').textContent = type === 'none' ? 'フィルターなし' : 'いま：' + FILTERS[type]
  const power = c.filter ? c.filter.power : 80
  if (!isFocused($('filterPower'))) $('filterPower').value = power
  $('filterPowerText').textContent = power
  if (!isFocused($('grain'))) $('grain').value = c.grain || 0
  $('grainText').textContent = c.grain || 0
}

function setupFilterPane() {
  $('filterList').innerHTML = Object.entries(FILTERS)
    .map(([v, name]) => `<button class="fx f" data-v="${v}"><div class="mini"><i></i></div>${name}</button>`)
    .join('')
  $$('#filterList .fx').forEach((el) => {
    el.onclick = () => {
      const c = pickedClip()
      if (!c) return toast('先にタイムラインのクリップを選んでね')
      save()
      c.filter = el.dataset.v === 'none' ? null : { type: el.dataset.v, power: c.filter ? c.filter.power : 80 }
      itab.clip = 'filter'
      changed()
    }
  })
  // スライダー1本ぶんの作り（動かしたら見た目だけ更新して、あとで保存）
  const slider = (id, put) => {
    $(id).addEventListener('pointerdown', () => save())
    $(id).oninput = () => {
      const c = pickedClip()
      if (!c) return
      put(c, Number($(id).value))
      drawPanel()
      drawLayers()
      saveSoon()
    }
  }
  slider('filterPower', (c, v) => c.filter && (c.filter.power = v))
  slider('grain', (c, v) => (c.grain = v))
  slider('fadeIn', (c, v) => (c.fadeIn = v))
  slider('fadeOut', (c, v) => (c.fadeOut = v))
  $('filterRemove').onclick = () => {
    save()
    pickedClip().filter = null
    changed()
  }
}

// ===== 比率と背景 =====

function drawCanvasPane() {
  $$('#ratioList button').forEach((b) => b.classList.toggle('on', b.dataset.r === ratio))
  $$('#bgList button').forEach((b) => b.classList.toggle('on', b.dataset.bg === bg.type))
  if (!isFocused($('bgColor'))) $('bgColor').value = bg.color || '#000000'
}

function setupCanvasPane() {
  $('ratioList').innerHTML = Object.entries(RATIOS)
    .map(([k, r]) => {
      const w = r.w >= r.h ? 30 : Math.round((30 * r.w) / r.h)
      const h = r.h >= r.w ? 30 : Math.round((30 * r.h) / r.w)
      return `<button data-r="${k}"><i style="width:${w}px;height:${h}px"></i><b>${k}</b><span class="dim">${r.name}</span></button>`
    })
    .join('')
  $$('#ratioList button').forEach((b) => {
    b.onclick = () => {
      save()
      ratio = b.dataset.r
      applyRatio()
      changed()
    }
  })
  $('bgList').innerHTML = [['black', '黒'], ['blur', 'ぼかし'], ['color', '色']].map(([k, n]) => `<button data-bg="${k}">${n}</button>`).join('')
  $$('#bgList button').forEach((b) => {
    b.onclick = () => {
      save()
      bg = { ...bg, type: b.dataset.bg }
      changed()
    }
  })
  $('bgColor').addEventListener('pointerdown', () => save())
  $('bgColor').oninput = () => {
    bg = { type: 'color', color: $('bgColor').value }
    drawLayers()
    drawCanvasPane()
    saveSoon()
  }
}

// ===== オーディオ（BGM・効果音）=====

function drawAudioList() {
  const box = $('audioList')
  const list = library.filter((x) => x.audio)
  box.innerHTML = list.length ? '' : '<p class="dim small">まだ音のファイルがないよ</p>'
  for (const item of list) {
    const row = document.createElement('div')
    row.className = 'aitem'
    row.innerHTML = `<span class="nm"></span><span class="dim small">${fmt(item.length).slice(0, -3)}</span><button title="再生位置に入れる">${icon('plus', 14)}</button>`
    row.querySelector('.nm').textContent = item.name
    row.querySelector('.nm').insertAdjacentHTML('afterbegin', icon('music', 14))
    row.querySelector('button').onclick = () => addAudio(item)
    box.appendChild(row)
  }
}

function pickedAudioItem() {
  return audios.find((a) => a.id === pickedAudio) || null
}

function drawAudioPane() {
  const box = $('audioEdit')
  const a = pickedAudioItem()
  if (!a) {
    editingAudio = null
    box.innerHTML = '<p class="dim small">タイムラインの緑の音をクリックすると、音量やフェードを変えられるよ。</p>'
    return
  }
  if (a.id !== editingAudio) {
    editingAudio = a.id
    box.innerHTML = `
      <div class="sub">選んでる音</div>
      <div class="row2"><span>音量</span><input type="range" data-a="volume" min="0" max="2" step="0.01"><b class="num" data-ashow="volume"></b></div>
      <div class="row2"><span>フェードイン</span><input type="range" data-a="fadeIn" min="0" max="5" step="0.1"><b class="num" data-ashow="fadeIn"></b></div>
      <div class="row2"><span>フェードアウト</span><input type="range" data-a="fadeOut" min="0" max="5" step="0.1"><b class="num" data-ashow="fadeOut"></b></div>
      <button class="del-audio">この音を削除</button>`
    box.querySelectorAll('[data-a]').forEach((el) => {
      el.addEventListener('pointerdown', () => save())
      el.addEventListener('input', () => {
        pickedAudioItem()[el.dataset.a] = Number(el.value)
        drawAudioPane()
        saveSoon()
      })
    })
    box.querySelector('.del-audio').onclick = removeAudio
  }
  box.querySelectorAll('[data-a]').forEach((el) => {
    if (!isFocused(el)) el.value = a[el.dataset.a]
  })
  box.querySelectorAll('[data-ashow]').forEach((el) => {
    const k = el.dataset.ashow
    el.textContent = k === 'volume' ? Math.round(a.volume * 100) + '%' : a[k].toFixed(1) + 's'
  })
}

function removeAudio() {
  if (!pickedAudioItem()) return
  save()
  audios = audios.filter((a) => a.id !== pickedAudio)
  pickedAudio = null
  changed()
}

// ===== はじめに1回だけ =====

function setupPanel() {
  buildKind('speed')
  buildKind('volume')
  setupTfPane()
  setupTransPane()
  setupFxPane()
  setupFilterPane()
  setupCanvasPane()

  // 左はしのアイコン：押したら開く、もう一回押したら閉じる
  // 左のタブ
  $$('#tabs button[data-tool]').forEach((b) => {
    b.onclick = () => {
      tool = b.dataset.tool
      drawPanel()
    }
  })

  // プレーヤーの下の比率
  $('ratioSel').innerHTML = Object.entries(RATIOS).map(([k, r]) => `<option value="${k}">${k}</option>`).join('')
  $('ratioSel').onchange = () => {
    save()
    ratio = $('ratioSel').value
    applyRatio()
    changed()
  }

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
    if (st.shadow) b.style.textShadow = `2px 3px 3px ${st.shadow}`
    if (st.italic) b.style.fontStyle = 'italic'
    b.onclick = () => {
      save()
      const it = pickedTextItem()
      if (it) Object.assign(it, { shadow: '', italic: false }, st)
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
