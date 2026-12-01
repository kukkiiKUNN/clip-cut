// ===== 画面の動き =====

const player = $('player')

let library = []    // 読み込んだ素材 { id, path, name, url, length, height }
let timeline = []   // タイムラインのクリップ { id, path, name, url, length, start, end, speed, volume, blur など }
let picked = null   // 選んでいるクリップのid
let zoom = 40       // 1秒あたり何ピクセル
let now = 0         // 再生位置（タイムライン全体で何秒目か）
let playing = false
let current = -1    // プレイヤーに入っているクリップの番号
let past = []       // 「元に戻す」用
let future = []     // 「やり直す」用
let nextId = 1
let drag = null     // マウスでドラッグ中のもの
let exporting = false
let project = null   // 開いているプロジェクト
let saveTimer = null
let thumbs = {}      // 動画ごとの静止画 { dir, step, count }
let texts = []       // テキスト { id, text, start, length, x, y, size, color… }
let pickedText = null // 選んでいるテキストのid
let proxies = {}     // ブラー付きプレビュー動画 { 'making' か ファイルの場所 }
let waiting = {}     // これから作るブラー付きプレビュー
let proxyTimer = null
let media = { url: '', offset: 0 } // 今プレイヤーに入っている動画

const FRAME = 1 / 60 // 1コマ

// ===== 便利な関数 =====

// 秒 → 「1:23.45」
function fmt(t) {
  t = Math.max(0, t)
  const m = Math.floor(t / 60)
  const s = Math.floor(t % 60)
  const cs = Math.floor((t * 100) % 100)
  return `${m}:${String(s).padStart(2, '0')}.${String(cs).padStart(2, '0')}`
}

// タイムライン上の長さ（速度を変えたぶんも入れて）
function lenOf(c) {
  return clipLength(c)
}

// クリップの中の時間 → 元の動画で何秒目か
function sourceTime(c, inside) {
  return c.start + timeToU(c, inside) * (c.end - c.start)
}

function totalTime() {
  return timeline.reduce((sum, c) => sum + lenOf(c), 0)
}

// i番目のクリップが始まる時間
function startOf(i) {
  let sum = 0
  for (let k = 0; k < i; k++) sum += lenOf(timeline[k])
  return sum
}

// タイムラインのt秒目は、何番目のクリップの何秒目？
function spotAt(t) {
  let sum = 0
  for (let i = 0; i < timeline.length; i++) {
    const len = lenOf(timeline[i])
    if (t < sum + len) return { index: i, inside: t - sum }
    sum += len
  }
  const last = timeline.length - 1
  return { index: last, inside: last >= 0 ? lenOf(timeline[last]) : 0 }
}

// ファイルごとに色を決める
function colorOf(path) {
  let h = 0
  for (const ch of path) h = (h * 31 + ch.charCodeAt(0)) % 360
  return h
}

function clamp(x, min, max) {
  return Math.min(max, Math.max(min, x))
}

let toastTimer = null
function toast(msg) {
  $('toast').textContent = msg
  $('toast').classList.remove('hidden')
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => $('toast').classList.add('hidden'), 2500)
}

// ===== 素材の読み込み =====

// 動画の長さと高さを調べる
function readInfo(url) {
  return new Promise((resolve) => {
    const v = document.createElement('video')
    v.preload = 'metadata'
    v.onloadedmetadata = () => resolve({ length: v.duration, width: v.videoWidth, height: v.videoHeight })
    v.onerror = () => resolve({ length: 0, height: 0 })
    v.src = url
  })
}

async function openFiles() {
  const paths = await window.api.pickVideos()
  addFiles(paths)
}

// ファイルを素材に追加（toTimeline なら、タイムラインの at 番目にも入れる）
async function addFiles(paths, toTimeline = false, at = null) {
  for (const p of paths) {
    let item = library.find((x) => x.path === p)
    if (!item) {
      const url = window.api.toUrl(p)
      const info = await readInfo(url)
      const name = p.split('/').pop()
      if (!info.length || !isFinite(info.length)) {
        toast(`「${name}」は読み込めない形式みたい`)
        continue
      }
      item = { id: nextId++, path: p, name, url, length: info.length, width: info.width, height: info.height }
      library.push(item)
    }
    if (toTimeline) {
      addToTimeline(item, at)
      if (at !== null) at++
    }
  }
  drawLibrary()
  saveSoon()
}

function drawLibrary() {
  const list = $('libList')
  list.innerHTML = ''
  for (const item of library) {
    const card = document.createElement('div')
    card.className = 'card'
    card.draggable = true
    card.title = item.name + '\nダブルクリックでタイムラインに追加'
    card.innerHTML = `
      <div class="thumb"><video muted preload="metadata"></video><span class="len"></span></div>
      <div class="name"></div>
      <button class="add" title="タイムラインに追加">＋</button>`
    card.querySelector('video').src = item.url + '#t=1'
    card.querySelector('.len').textContent = fmt(item.length)
    card.querySelector('.name').textContent = item.name
    card.querySelector('.add').onclick = () => addToTimeline(item)
    card.ondblclick = () => addToTimeline(item)
    card.ondragstart = (e) => e.dataTransfer.setData('clipcut/item', String(item.id))
    list.appendChild(card)
  }
  $('libEmpty').classList.toggle('hidden', library.length > 0)
}

function addToTimeline(item, at = null) {
  save()
  const clip = {
    id: nextId++,
    path: item.path,
    name: item.name,
    url: item.url,
    length: item.length,
    ratio: item.width && item.height ? item.width / item.height : 16 / 9,
    start: 0,
    end: item.length
  }
  if (at === null) timeline.push(clip)
  else timeline.splice(at, 0, clip)
  picked = clip.id
  if (timeline.length === 1) {
    fitZoom()
    pickSize(item.height)
  }
  changed()
}

// ===== 元に戻す / やり直す =====

// 今の状態をまるごと文字にする（クリップとテキスト）
function snapshot() {
  return JSON.stringify({ timeline, texts })
}

function restore(text) {
  const data = JSON.parse(text)
  timeline = data.timeline
  texts = data.texts
}

function save() {
  const state = snapshot()
  if (past[past.length - 1] === state) return // 同じなら記録しない
  past.push(state)
  if (past.length > 100) past.shift()
  future = []
}

function undo() {
  if (!past.length) return
  future.push(snapshot())
  restore(past.pop())
  changed()
}

function redo() {
  if (!future.length) return
  past.push(snapshot())
  restore(future.pop())
  changed()
}

// タイムラインが変わったら呼ぶ
function changed() {
  drawTimeline()
  drawPanel()
  drawBusy()
  seek(Math.min(now, totalTime()))
  saveSoon()
}

// ===== 編集 =====

// 再生位置で2つに分ける
function split() {
  if (!timeline.length) return
  const spot = spotAt(now)
  const c = timeline[spot.index]
  if (spot.inside < 0.05 || spot.inside > lenOf(c) - 0.05) {
    toast('クリップの端っこすぎて分割できないよ')
    return
  }
  save()
  const u = timeToU(c, spot.inside)
  const cut = sourceTime(c, spot.inside)
  const a = { ...c, id: nextId++, end: cut }
  const b = { ...c, id: nextId++, start: cut }
  // カーブも2つに分ける
  for (const key of ['speedCurve', 'volumeCurve']) {
    if (c[key]) [a[key], b[key]] = splitPoints(c[key], u)
  }
  timeline.splice(spot.index, 1, a, b)
  picked = b.id
  changed()
}

// 選んでるクリップを消す（後ろのクリップは前につめる）
function remove() {
  if (pickedText !== null) return removeText()
  const i = timeline.findIndex((c) => c.id === picked)
  if (i < 0) {
    toast('消したいクリップをクリックで選んでね')
    return
  }
  save()
  now = startOf(i)
  timeline.splice(i, 1)
  const next = timeline[i] || timeline[i - 1]
  picked = next ? next.id : null
  changed()
}

// ===== プレビュー再生 =====

// ===== モーションブラーのプレビュー =====
// ブラーをかけたクリップは、裏でブラー付きの動画を作って、できたらそっちを再生する

function blurKey(c) {
  return [c.path, c.start, c.end, c.blur || 0, allBlur, $('fpsSel').value].join('|')
}

// このクリップを再生するときに使う動画（offset = 動画の0秒が、元の動画の何秒目か）
function mediaOf(c) {
  if (!c.blur && !allBlur) return { url: c.url, offset: 0 }
  const key = blurKey(c)
  const p = proxies[key]
  if (p && p !== 'making') return { url: window.api.toUrl(p), offset: c.start }
  if (p === undefined) wantProxy(key, c)
  return { url: c.url, offset: 0 } // できるまではふつうの動画
}

// ちょっと待ってから作る（スライダーを動かしてる最中に何個も作らないように）
function wantProxy(key, c) {
  waiting[key] = { path: c.path, start: c.start, end: c.end, blur: c.blur || 0, all: allBlur, fps: Number($('fpsSel').value) }
  clearTimeout(proxyTimer)
  proxyTimer = setTimeout(makeProxies, 700)
  drawBusy()
}

function makeProxies() {
  // もう使ってない注文はすてる
  const used = new Set(timeline.filter((c) => c.blur || allBlur).map(blurKey))
  for (const key of Object.keys(waiting)) {
    if (!used.has(key)) {
      delete waiting[key]
      continue
    }
    const job = waiting[key]
    delete waiting[key]
    proxies[key] = 'making'
    window.api.makeBlurPreview(job).then((file) => {
      proxies[key] = file || null
      drawBusy()
      if (!playing) showFrame() // できたらプレビューを入れかえる
    })
  }
  drawBusy()
}

// 左下のくるくる
function drawBusy() {
  const used = new Set(timeline.filter((c) => c.blur || allBlur).map(blurKey))
  const working = [...used].some((key) => waiting[key] || proxies[key] === 'making')
  $('busy').classList.toggle('hidden', !working)
}

function blurChanged() {
  if (!playing) showFrame()
  drawBusy()
}

// プレイヤーに動画を入れる
function loadInto(m) {
  media = m
  return new Promise((resolve) => {
    if (player.dataset.path === m.url) {
      if (player.readyState >= 1) return resolve()
      player.addEventListener('loadedmetadata', () => resolve(), { once: true })
      return
    }
    player.dataset.path = m.url
    player.addEventListener('loadedmetadata', () => resolve(), { once: true })
    player.src = m.url
  })
}

// 今の再生位置の映像を出す
async function showFrame() {
  if (!timeline.length) {
    player.pause()
    player.removeAttribute('src')
    player.dataset.path = ''
    player.load()
    media = { url: '', offset: 0 }
    current = -1
    $('noClip').classList.remove('hidden')
    return
  }
  $('noClip').classList.add('hidden')
  const spot = spotAt(now)
  const clip = timeline[spot.index]
  current = spot.index
  await loadInto(mediaOf(clip))
  player.currentTime = sourceTime(clip, spot.inside) - media.offset
  setSound(clip, timeToU(clip, spot.inside))
}

// プレビューの速さと音量（u = クリップのどのへんか）
function setSound(c, u) {
  player.playbackRate = clamp(speedAt(c, u), 0.0625, 16)
  player.volume = clamp(volumeAt(c, u), 0, 1)
}

async function seek(t) {
  now = clamp(t, 0, totalTime())
  drawPlayhead()
  await showFrame()
  if (playing) player.play()
}

async function play() {
  if (!timeline.length) return
  if (now >= totalTime() - 0.02) now = 0
  playing = true
  $('playBtn').textContent = '❚❚'
  await showFrame()
  player.play()
  requestAnimationFrame(tick)
}

function pause() {
  playing = false
  player.pause()
  $('playBtn').textContent = '▶'
}

// 再生中ずっと動く：クリップの終わりに来たら次へ
async function tick() {
  if (!playing) return
  const clip = timeline[current]
  if (!clip) return pause()

  const source = player.currentTime + media.offset // 元の動画で何秒目か
  const u = (source - clip.start) / (clip.end - clip.start)
  if (u >= 0.999 || source >= clip.end - 0.005 || player.ended) {
    if (current >= timeline.length - 1) {
      now = totalTime()
      pause()
      drawPlayhead()
      return
    }
    current++
    const next = timeline[current]
    now = startOf(current)
    await loadInto(mediaOf(next))
    player.currentTime = next.start - media.offset
    setSound(next, 0)
    if (playing) player.play()
  } else {
    now = startOf(current) + uToTime(clip, clamp(u, 0, 1))
    setSound(clip, clamp(u, 0, 1))
  }
  drawPlayhead()
  followPlayhead()
  requestAnimationFrame(tick)
}

// 再生ヘッドが画面の外に出たらスクロール
function followPlayhead() {
  const box = $('scroll')
  const x = now * zoom
  if (x > box.scrollLeft + box.clientWidth - 40) box.scrollLeft = x - 80
  if (x < box.scrollLeft) box.scrollLeft = Math.max(0, x - 80)
}

// ===== タイムラインを描く =====

function drawTimeline() {
  const width = Math.max(totalTime() * zoom + 300, $('scroll').clientWidth)
  $('inner').style.width = width + 'px'
  drawRuler(width)

  const track = $('track')
  track.innerHTML = ''
  let x = 0
  timeline.forEach((c, i) => {
    const w = lenOf(c) * zoom
    const el = document.createElement('div')
    el.className = 'clip' + (c.id === picked ? ' picked' : '')
    el.style.left = x + 'px'
    el.style.width = w + 'px'
    el.style.setProperty('--hue', colorOf(c.path))
    el.dataset.index = i
    el.innerHTML = `
      <div class="strip"></div>
      <div class="hand left" data-side="left"></div>
      <div class="label"><b></b><span></span></div>
      <div class="hand right" data-side="right"></div>`
    el.querySelector('b').textContent = c.name
    el.querySelector('span').innerHTML = fmt(lenOf(c)) + badges(c)
    drawStrip(el.querySelector('.strip'), c, w)
    track.appendChild(el)
    x += w
  })

  drawTextTrack()

  $('splitBtn').disabled = !timeline.length
  $('deleteBtn').disabled = picked === null && pickedText === null
  $('undoBtn').disabled = !past.length
  $('redoBtn').disabled = !future.length
  drawPlayhead()
}

// テキストの段（重なったら段をふやす）
function drawTextTrack() {
  const box = $('ttrack')
  box.innerHTML = ''
  const ends = [] // 段ごとに、最後のテキストが終わる時間
  const sorted = [...texts].sort((a, b) => a.start - b.start)
  for (const t of sorted) {
    let lane = ends.findIndex((end) => end <= t.start + 0.001)
    if (lane < 0) lane = ends.length
    ends[lane] = t.start + t.length
    const el = document.createElement('div')
    el.className = 'tclip' + (t.id === pickedText ? ' picked' : '')
    el.style.left = t.start * zoom + 'px'
    el.style.width = Math.max(t.length * zoom, 8) + 'px'
    el.style.top = lane * 28 + 'px'
    el.dataset.id = t.id
    el.innerHTML = '<div class="hand left" data-side="left"></div><div class="hand right" data-side="right"></div>'
    el.append(t.text.split('\n')[0] || ' ')
    box.appendChild(el)
  }
  box.style.height = Math.max(1, ends.length) * 28 + 'px'
}

// クリップについている設定の小さいラベル
function badges(c) {
  let html = ''
  if (c.speedCurve) html += '<i class="badge">速度カーブ</i>'
  else if ((c.speed || 1) !== 1) html += `<i class="badge">${c.speed}x</i>`
  if (c.volumeCurve) html += '<i class="badge">音量カーブ</i>'
  else if (c.volume === 0) html += '<i class="badge">🔇</i>'
  else if (c.volume !== undefined && c.volume !== 1) html += `<i class="badge">🔊${Math.round(c.volume * 100)}%</i>`
  if (c.blur) html += '<i class="badge">ブラー</i>'
  return html
}

// クリップの中に静止画を並べる
function drawStrip(strip, c, width) {
  const info = thumbs[c.path]
  if (info === undefined) {
    // まだ作ってない → 作ってもらう（できたら描き直す）
    thumbs[c.path] = 'making'
    window.api.makeThumbs(c.path, c.length).then((result) => {
      thumbs[c.path] = result
      drawTimeline()
    })
    return
  }
  if (!info || info === 'making') return

  const tileW = 92 * (c.ratio || 16 / 9) // 1枚の幅
  const count = Math.min(300, Math.ceil(width / tileW))
  let html = ''
  for (let k = 0; k < count; k++) {
    const inside = Math.min(((k + 0.5) * tileW) / zoom, lenOf(c))
    const n = clamp(Math.floor(sourceTime(c, inside) / info.step) + 1, 1, info.count)
    const file = info.dir + '/' + String(n).padStart(5, '0') + '.jpg'
    html += `<img src="${window.api.toUrl(file)}" style="width:${tileW}px">`
  }
  strip.innerHTML = html
}

// 目盛り
function drawRuler(width) {
  const steps = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600]
  const step = steps.find((s) => s * zoom >= 80) || 600
  let html = ''
  for (let t = 0; t * zoom < width; t += step) {
    const label = step < 1 ? t.toFixed(1) + 's' : fmt(t).slice(0, -3)
    html += `<div class="tick" style="left:${t * zoom}px">${label}</div>`
  }
  $('ruler').innerHTML = html
}

function drawPlayhead() {
  $('playhead').style.left = now * zoom + 'px'
  $('timeText').textContent = `${fmt(now)} / ${fmt(totalTime())}`
  drawPanelHead()
  drawOverlay()
}

// ===== プレビューの上にテキストを描く =====

function drawOverlay() {
  const canvas = $('overlay')
  const r = canvas.getBoundingClientRect()
  if (!r.width) return
  const scale = canvas.ownerDocument.defaultView.devicePixelRatio || 1
  const W = Math.round(r.width * scale)
  const H = Math.round(r.height * scale)
  if (canvas.width !== W || canvas.height !== H) {
    canvas.width = W
    canvas.height = H
  }
  const ctx = canvas.getContext('2d')
  ctx.clearRect(0, 0, W, H)
  for (const item of texts) {
    item.box = drawText(ctx, item, now - item.start, W, H)
    // 選んでるテキストは点線で囲む
    if (item.box && item.id === pickedText) {
      const b = item.box
      ctx.save()
      ctx.strokeStyle = '#fff'
      ctx.lineWidth = 1.5 * scale
      ctx.setLineDash([6 * scale, 4 * scale])
      ctx.strokeRect(b.x - 8 * scale, b.y - 6 * scale, b.w + 16 * scale, b.h + 12 * scale)
      ctx.restore()
    }
  }
}

// プレビューの文字をドラッグで動かす
let textDrag = null
$('overlay').addEventListener('pointerdown', (e) => {
  const canvas = $('overlay')
  const r = canvas.getBoundingClientRect()
  const scale = canvas.width / r.width
  const x = (e.clientX - r.left) * scale
  const y = (e.clientY - r.top) * scale
  // 上にあるものから順にさがす
  const hit = [...texts].reverse().find((t) => t.box && x > t.box.x - 10 && x < t.box.x + t.box.w + 10 && y > t.box.y - 10 && y < t.box.y + t.box.h + 10)
  if (!hit) {
    if (pickedText !== null) {
      pickedText = null
      drawTimeline()
      drawPanel()
      drawOverlay()
    }
    return
  }
  pause()
  save()
  pickedText = hit.id
  focusText()
  textDrag = { item: hit, x0: e.clientX, y0: e.clientY, x: hit.x, y: hit.y, w: r.width, h: r.height }
  canvas.setPointerCapture(e.pointerId)
  drawTimeline()
  drawPanel()
  drawOverlay()
})
$('overlay').addEventListener('pointermove', (e) => {
  if (!textDrag) return
  const d = textDrag
  d.item.x = clamp(d.x + (e.clientX - d.x0) / d.w, 0, 1)
  d.item.y = clamp(d.y + (e.clientY - d.y0) / d.h, 0, 1)
  drawOverlay()
})
$('overlay').addEventListener('pointerup', () => {
  if (!textDrag) return
  textDrag = null
  saveSoon()
})

new ResizeObserver(() => drawOverlay()).observe($('screen'))

function zoomTo(z) {
  const box = $('scroll')
  const screenX = now * zoom - box.scrollLeft // 再生ヘッドの画面上の位置
  zoom = clamp(z, 2, 300)
  $('zoom').value = zoom
  drawTimeline()
  box.scrollLeft = now * zoom - screenX
}

function fitZoom() {
  const total = totalTime()
  if (total > 0) zoomTo(($('scroll').clientWidth - 120) / total)
}

// マウスのx座標 → タイムライン上のピクセル
function xOnTrack(e) {
  return e.clientX - $('inner').getBoundingClientRect().left
}

// 入れる場所（何番目の前か）を探す
function dropIndex(x) {
  let sum = 0
  for (let i = 0; i < timeline.length; i++) {
    const len = lenOf(timeline[i])
    if (x < (sum + len / 2) * zoom) return i
    sum += len
  }
  return timeline.length
}

function showDropLine(index) {
  $('dropLine').style.left = startOf(index) * zoom + 'px'
  $('dropLine').classList.remove('hidden')
}

// ===== マウス操作（タイムライン）=====

$('inner').addEventListener('mousedown', (e) => {
  const clipEl = e.target.closest('.clip')
  const textEl = e.target.closest('.tclip')

  if (textEl) {
    // テキストをつかんだ → 選ぶ（はしなら長さ、まん中なら動かす）
    const t = texts.find((x) => x.id === Number(textEl.dataset.id))
    pause()
    save()
    pickedText = t.id
    focusText()
    const side = e.target.classList.contains('hand') ? e.target.dataset.side : 'move'
    drag = { type: 'text', t, side, x0: e.clientX, start: t.start, length: t.length }
    drawTimeline()
    drawPanel()
    drawOverlay()
    return
  }

  if (e.target.classList.contains('hand')) {
    // 端っこをつかんだ → 長さを変える
    const i = Number(clipEl.dataset.index)
    const c = timeline[i]
    save()
    pause()
    picked = c.id
    focusClip()
    drag = { type: 'trim', i, side: e.target.dataset.side, x0: e.clientX, start: c.start, end: c.end }
    drawTimeline()
    drawPanel()
  } else if (clipEl) {
    // クリップをつかんだ → 選ぶ（動かしたら並べ替え）
    const i = Number(clipEl.dataset.index)
    picked = timeline[i].id
    focusClip()
    drag = { type: 'move', i, x0: e.clientX, moved: false }
    drawTimeline()
    drawPanel()
  } else {
    // 何もないところ → 再生位置を動かす（選ぶのはやめる）
    if (e.target.closest('#track') || e.target.closest('#ttrack') || e.target.id === 'inner') {
      picked = null
      pickedText = null
      drawTimeline()
      drawPanel()
    }
    drag = { type: 'seek' }
    seek(xOnTrack(e) / zoom)
  }
})

window.addEventListener('mousemove', (e) => {
  if (!drag) return

  if (drag.type === 'seek') {
    seek(xOnTrack(e) / zoom)
  }

  if (drag.type === 'text') {
    const t = drag.t
    const move = (e.clientX - drag.x0) / zoom
    if (drag.side === 'move') t.start = Math.max(0, drag.start + move)
    if (drag.side === 'right') t.length = Math.max(0.2, drag.length + move)
    if (drag.side === 'left') {
      t.start = clamp(drag.start + move, 0, drag.start + drag.length - 0.2)
      t.length = drag.start + drag.length - t.start
    }
    drawTimeline()
    drawPanel()
    drawOverlay()
  }

  if (drag.type === 'trim') {
    const c = timeline[drag.i]
    // マウスが動いた分（速度を変えてるクリップは、その速さのぶん多めに動かす）
    const move = ((e.clientX - drag.x0) / zoom) * speedAt(c, drag.side === 'left' ? 0 : 1)
    if (drag.side === 'left') {
      c.start = clamp(drag.start + move, 0, c.end - 0.1)
      now = startOf(drag.i)
    } else {
      c.end = clamp(drag.end + move, c.start + 0.1, c.length)
      now = startOf(drag.i) + lenOf(c) - 0.001
    }
    drawTimeline()
    showFrame()
  }

  if (drag.type === 'move') {
    if (Math.abs(e.clientX - drag.x0) > 5) drag.moved = true
    if (drag.moved) showDropLine(dropIndex(xOnTrack(e)))
  }
})

window.addEventListener('mouseup', (e) => {
  if (!drag) return

  if (drag.type === 'trim') {
    const c = timeline[drag.i]
    if (c.start === drag.start && c.end === drag.end) past.pop() // 変わってなければ記録しない
    changed()
  }

  if (drag.type === 'text') {
    const t = drag.t
    if (t.start === drag.start && t.length === drag.length) {
      past.pop()
      seek(xOnTrack(e) / zoom) // クリックしただけ → そこに再生位置を移動
    } else changed()
  }

  if (drag.type === 'move' && !drag.moved) {
    seek(xOnTrack(e) / zoom) // クリックしただけ → そこに再生位置を移動
  }

  if (drag.type === 'move' && drag.moved) {
    let to = dropIndex(xOnTrack(e))
    if (to !== drag.i && to !== drag.i + 1) {
      save()
      const [c] = timeline.splice(drag.i, 1)
      if (to > drag.i) to--
      timeline.splice(to, 0, c)
      changed()
    }
  }

  $('dropLine').classList.add('hidden')
  drag = null
})

// ⌘ + ホイールでズーム
$('scroll').addEventListener('wheel', (e) => {
  if (e.metaKey || e.ctrlKey) {
    e.preventDefault()
    zoomTo(zoom * (e.deltaY < 0 ? 1.15 : 1 / 1.15))
  }
}, { passive: false })

// ===== ドラッグ＆ドロップ =====

// ファイルをウィンドウに落としたとき、ページが切り替わらないように
document.addEventListener('dragover', (e) => {
  e.preventDefault()
  if (e.dataTransfer.types.includes('Files')) document.body.classList.add('dropping')
})
document.addEventListener('dragleave', (e) => {
  if (!e.relatedTarget) document.body.classList.remove('dropping')
})
document.addEventListener('drop', (e) => {
  e.preventDefault()
  document.body.classList.remove('dropping')
  $('dropLine').classList.add('hidden')

  const onTimeline = e.target.closest('#timeline')
  const at = onTimeline ? dropIndex(xOnTrack(e)) : null
  const files = [...e.dataTransfer.files].map((f) => window.api.pathOf(f))

  if (files.length && document.body.classList.contains('at-home')) {
    newProject().then(() => addFiles(files, true))
    return
  }
  if (files.length) {
    addFiles(files, !!onTimeline, at)
    return
  }
  const itemId = Number(e.dataTransfer.getData('clipcut/item'))
  const item = library.find((x) => x.id === itemId)
  if (item && onTimeline) addToTimeline(item, at)
})

$('timeline').addEventListener('dragover', (e) => {
  showDropLine(dropIndex(xOnTrack(e)))
})
$('timeline').addEventListener('dragleave', (e) => {
  if (!$('timeline').contains(e.relatedTarget)) $('dropLine').classList.add('hidden')
})

// ===== キーボード =====

function busy() {
  return (
    document.body.classList.contains('at-home') ||
    !$('exportBox').classList.contains('hidden') ||
    !$('askBox').classList.contains('hidden') ||
    !$('aboutBox').classList.contains('hidden')
  )
}

function onKey(e) {
  if (busy()) return
  if (e.metaKey || e.ctrlKey) return // ⌘のショートカットはメニューにまかせる
  const tag = e.target.tagName
  if (tag === 'SELECT' || tag === 'TEXTAREA' || (tag === 'INPUT' && e.target.type !== 'range')) return

  const key = e.key
  if (key === ' ') {
    e.preventDefault()
    playing ? pause() : play()
  } else if (key === 's' || key === 'S') {
    split()
  } else if (key === 'Delete' || key === 'Backspace') {
    remove()
  } else if (key === 'ArrowLeft') {
    e.preventDefault()
    pause()
    seek(now - (e.shiftKey ? 1 : FRAME))
  } else if (key === 'ArrowRight') {
    e.preventDefault()
    pause()
    seek(now + (e.shiftKey ? 1 : FRAME))
  } else if (key === 'Home') {
    seek(0)
  } else if (key === 'End') {
    seek(totalTime())
  } else if (key === '+' || key === '=') {
    zoomTo(zoom * 1.25)
  } else if (key === '-') {
    zoomTo(zoom / 1.25)
  }
}
document.addEventListener('keydown', onKey)

// ボタンを押したあとスペースキーで「もう一回押す」にならないように
function blurButton(e) {
  const el = e.target.closest('button, input[type=range]')
  if (el) el.blur()
}
document.addEventListener('mouseup', blurButton)

// ===== ボタン =====

$('openBtn').onclick = openFiles
$('playBtn').onclick = () => (playing ? pause() : play())
$('splitBtn').onclick = split
$('deleteBtn').onclick = remove
$('undoBtn').onclick = undo
$('redoBtn').onclick = redo
$('fitBtn').onclick = fitZoom
$('zoom').oninput = () => zoomTo(Number($('zoom').value))
$('exportBtn').onclick = openExport
$('sizeSel').onchange = saveSoon
$('fpsSel').onchange = saveSoon
$('backBtn').onclick = goHome
$('newBtn').onclick = newProject
$('folderBtn').onclick = () => window.api.openHome()
$('nameBtn').onclick = async () => {
  const name = await ask({ title: 'プロジェクトの名前', input: project.name })
  if (!name) return
  project.name = name
  $('nameBtn').textContent = name
  saveSoon()
}

window.addEventListener('resize', drawTimeline)

// ===== 書き出し =====

// 最初のクリップの高さに近いサイズを選んでおく
function pickSize(height) {
  const sizes = ['720', '1080', '1440', '2160']
  let best = '1080'
  for (const s of sizes) if (height >= Number(s) * 0.9) best = s
  $('sizeSel').value = best
}

function openExport() {
  if (exporting) return $('exportBox').classList.remove('hidden')
  if (!timeline.length) return toast('先にタイムラインにクリップを入れてね')
  pause()
  $('exportInfo').textContent = `長さ ${fmt(totalTime())}・クリップ ${timeline.length}個`
  $('bar').classList.add('hidden')
  $('exportMsg').innerHTML = ''
  $('goBtn').textContent = '書き出す'
  $('goBtn').disabled = false
  $('cancelBtn').textContent = '閉じる'
  $('exportBox').classList.remove('hidden')
}

$('goBtn').onclick = async () => {
  exporting = true
  $('goBtn').disabled = true
  $('cancelBtn').textContent = 'キャンセル'
  $('exportMsg').innerHTML = ''
  $('barFill').style.width = '0%'

  const clips = timeline.map((c) => ({
    path: c.path,
    start: c.start,
    end: c.end,
    speed: c.speed,
    speedCurve: c.speedCurve,
    volume: c.volume,
    volumeCurve: c.volumeCurve,
    blur: c.blur
  }))
  const options = { size: $('sizeSel').value, fps: Number($('fpsSel').value), blur: allBlur }

  $('bar').classList.remove('hidden')
  $('exportMsg').textContent = '文字を準備中…'
  options.texts = await makeTextLayers(options.size, options.fps)
  $('exportMsg').textContent = ''
  const result = await window.api.exportVideo(clips, options)

  exporting = false
  $('goBtn').disabled = false
  $('goBtn').textContent = '書き出す'
  $('cancelBtn').textContent = '閉じる'

  if (result.ok) {
    $('exportMsg').innerHTML = '🎉 完成！<br><button id="showBtn" class="small">Finderで見る</button>'
    $('showBtn').onclick = () => window.api.showFile(result.path)
  } else if (result.canceled) {
    $('bar').classList.add('hidden')
  } else {
    $('exportMsg').textContent = '⚠️ ' + result.message
    console.log(result.log)
  }
}

// テキストを書き出し用の画像にする
// 動いているところは1コマずつ、止まっているところは1枚にまとめる
async function makeTextLayers(size, fps) {
  const H = Number(size)
  const W = Math.round((H * 16) / 9)
  const total = totalTime()
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')
  const step = 1 / fps
  const layers = []
  await window.api.clearTextLayers()

  for (const item of texts) {
    if (item.start >= total) continue
    const len = Math.min(item.length, total - item.start)
    const frames = []
    let t = 0
    while (t < len - 1e-6) {
      let dur = step
      if (!textMoving(item, t, step)) {
        while (t + dur + step <= len && !textMoving(item, t + dur, step)) dur += step
      }
      dur = Math.min(dur, len - t)
      ctx.clearRect(0, 0, W, H)
      drawText(ctx, item, t, W, H)
      const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'))
      frames.push({ png: new Uint8Array(await blob.arrayBuffer()), dur })
      t += dur
    }
    const list = await window.api.saveTextLayer(layers.length, frames)
    layers.push({ list, start: item.start })
  }
  return layers
}

$('cancelBtn').onclick = () => {
  if (exporting) window.api.cancelExport()
  else $('exportBox').classList.add('hidden')
}

window.api.onExportProgress((p) => {
  $('barFill').style.width = p + '%'
  $('goBtn').textContent = p + '%'
})

// ===== アップデート =====

let update = null    // 見つかったアップデート
let myVersion = ''   // 今のバージョン

function mb(bytes) {
  return (bytes / 1048576).toFixed(1)
}

// "0.2.0" が "0.1.5" より新しい？
function newer(a, b) {
  const x = a.split('.').map(Number)
  const y = b.split('.').map(Number)
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0)
  return false
}

async function checkUpdate(byHand) {
  const r = await window.api.checkUpdate()
  update = r.hasNew ? r : null
  $('version').classList.toggle('new', !!update)
  if (update) {
    $('updateText').textContent = `新しいバージョン v${r.version} があるよ（${mb(r.size)}MB）`
    $('updateBar').classList.remove('hidden')
  } else if (byHand) {
    toast(r.message)
  }
  // バージョン情報の画面
  $('aboutStatus').textContent = update
    ? `新しいバージョン v${r.version} があるよ（ダウンロード ${mb(r.size)}MB${r.small ? '・すぐ終わるよ' : ''}）`
    : r.message
  $('aboutUpdateBtn').classList.toggle('hidden', !update)
}

async function startUpdate() {
  $('updateBtn').disabled = true
  $('aboutUpdateBtn').disabled = true
  const r = await window.api.doUpdate()
  if (r.ok) {
    $('updateText').textContent = '再起動するよ…'
    $('aboutStatus').textContent = '再起動するよ…'
  } else {
    toast(r.message)
    $('updateText').textContent = 'もう一回ためしてね'
    $('aboutStatus').textContent = r.message
    $('updateBtn').disabled = false
    $('aboutUpdateBtn').disabled = false
  }
}
$('updateBtn').onclick = startUpdate
$('aboutUpdateBtn').onclick = startUpdate

window.api.onUpdateProgress(({ got, total }) => {
  const text = `ダウンロード中 ${mb(got)} / ${mb(total)}MB`
  $('updateText').textContent = text
  $('aboutStatus').textContent = text
  $('bar2').classList.remove('hidden')
  $('barFill2').style.width = (total ? (got / total) * 100 : 0) + '%'
})

// ===== バージョン情報の画面 =====

async function openAbout() {
  $('aboutVer').textContent = 'v' + myVersion
  $('aboutBox').classList.remove('hidden')
  $('notesList').innerHTML = '<p class="dim small">読み込み中…</p>'
  checkAbout()
  drawNotes(await window.api.listReleases())
}

async function checkAbout() {
  $('aboutStatus').textContent = '確認中…'
  $('checkBtn').disabled = true
  await checkUpdate(false)
  $('checkBtn').disabled = false
}

function esc(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

// アップデート内容の文章 → 見やすい形に（「- 」で始まる行は箇条書き）
function notesHtml(text) {
  const lines = text
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !/^(Co-Authored-By|Claude-Session|🤖|\*\*Full Changelog)/.test(l))
  if (!lines.length) return '<p class="dim">（内容は書かれてないよ）</p>'
  let html = ''
  let inList = false
  for (const l of lines) {
    if (/^[-*] /.test(l)) {
      if (!inList) html += '<ul>'
      inList = true
      html += `<li>${esc(l.slice(2))}</li>`
    } else {
      if (inList) html += '</ul>'
      inList = false
      html += `<p>${esc(l.replace(/^#+\s*/, ''))}</p>`
    }
  }
  if (inList) html += '</ul>'
  return html
}

function drawNotes(list) {
  if (!list) {
    $('notesList').innerHTML = '<p class="dim small">アップデート内容を読み込めなかった（ネットにつながってないかも）</p>'
    return
  }
  $('notesList').innerHTML = list
    .map((r) => {
      const d = new Date(r.date)
      let tag = ''
      if (r.version === myVersion) tag = '<span class="tag">今のバージョン</span>'
      else if (newer(r.version, myVersion)) tag = '<span class="tag">新しい</span>'
      return `<div class="note">
        <div class="note-head"><b>v${esc(r.version)} ${tag}</b><span class="dim small">${d.getMonth() + 1}/${d.getDate()}</span></div>
        ${notesHtml(r.notes)}
      </div>`
    })
    .join('')
}

$('version').onclick = openAbout
$('checkBtn').onclick = checkAbout
$('aboutClose').onclick = () => $('aboutBox').classList.add('hidden')

// ===== 別ウィンドウ =====

// プレビューを出し入れしたとき
function previewMoved() {
  const out = !!popups.preview
  $('stageNote').classList.toggle('hidden', !out)
  $('popPreview').textContent = out ? '⤓' : '⧉'
  $('popPreview').title = out ? 'メインの画面に戻す' : 'プレビューを別ウィンドウに出す'
  if (out) new popups.preview.ResizeObserver(() => drawOverlay()).observe($('screen'))
  if (playing) player.play() // 引っ越すと止まるので、再生中ならもう一回再生
  setTimeout(drawOverlay, 50)
}

// 道具を出し入れしたとき
function toolsMoved() {
  $('popTools').classList.toggle('on', !!popups.tools)
  $('popTools').querySelector('span').textContent = popups.tools ? 'もどす' : '切り離す'
  drawPanel()
}

$('popPreview').onclick = () => (popups.preview ? popIn('preview') : popOut('preview', $('screen'), previewMoved))
$('backPreview').onclick = () => popIn('preview')
$('popTools').onclick = () => (popups.tools ? popIn('tools') : popOut('tools', $('drawer'), toolsMoved))

// ===== メニューから =====

window.api.onMenu((name) => {
  if (name === 'check-update') return openAbout()
  if (!$('askBox').classList.contains('hidden')) return
  if (name === 'new-project') return newProject()
  if (busy()) return
  if (name === 'home') goHome()
  if (name === 'open') openFiles()
  if (name === 'export') openExport()
  if (name === 'undo') undo()
  if (name === 'redo') redo()
})


// ===== プロジェクト =====

function makeId() {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 6)
}

// 「12/1 09:20」
function dateText(time) {
  const d = new Date(time)
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `${d.getMonth() + 1}/${d.getDate()} ${hh}:${mm}`
}

// 保存する中身を作る
function projectData() {
  return {
    id: project.id,
    name: project.name,
    createdAt: project.createdAt,
    updatedAt: Date.now(),
    library: library.map((x) => ({ path: x.path, name: x.name, length: x.length, width: x.width, height: x.height })),
    timeline: timeline.map((c) => {
      const { id, url, ...rest } = c // id と url は保存しなくていい
      return rest
    }),
    texts: texts.map((t) => {
      const { box, ...rest } = t // box は保存しなくていい
      return rest
    }),
    zoom,
    blur: allBlur,
    size: $('sizeSel').value,
    fps: $('fpsSel').value
  }
}

// ちょっと待ってから保存（連続で変えたときに何回も保存しないように）
function saveSoon() {
  if (!project) return
  $('saveText').textContent = '保存中…'
  clearTimeout(saveTimer)
  saveTimer = setTimeout(saveNow, 400)
}

async function saveNow() {
  if (!project) return
  clearTimeout(saveTimer)
  saveTimer = null
  project = projectData()
  await window.api.saveProject(project)
  $('saveText').textContent = '保存済み ✓'
}

// アプリを閉じるとき、保存がまだなら今すぐ保存
window.addEventListener('beforeunload', () => {
  if (project && saveTimer) window.api.saveProjectNow(projectData())
})

async function newProject() {
  if (project) await saveNow()
  const list = await window.api.listProjects()
  const p = {
    id: makeId(),
    name: `プロジェクト ${list.length + 1}`,
    createdAt: Date.now(),
    updatedAt: Date.now(),
    library: [],
    timeline: []
  }
  await window.api.saveProject(p)
  await openProject(p)
}

async function openProject(p) {
  project = p
  library = (p.library || []).map((x) => ({ ...x, id: nextId++, url: window.api.toUrl(x.path) }))
  timeline = (p.timeline || []).map((c) => ({ ...c, id: nextId++, url: window.api.toUrl(c.path) }))
  texts = (p.texts || []).map((t) => ({ ...t, id: nextId++ }))
  pickedText = null
  tool = 'media'
  drawerOpen = true
  zoom = p.zoom || 40
  allBlur = p.blur || 0
  $('zoom').value = zoom
  $('sizeSel').value = p.size || '1080'
  $('fpsSel').value = p.fps || '60'
  past = []
  future = []
  picked = null
  now = 0
  current = -1
  player.dataset.path = ''
  $('nameBtn').textContent = p.name
  $('saveText').textContent = '保存済み ✓'

  document.body.classList.remove('at-home')
  drawLibrary()
  drawTimeline()
  drawPanel()
  seek(0)

  const missing = await window.api.missingFiles(library.map((x) => x.path))
  if (missing.length) toast(`見つからない動画が${missing.length}個あるよ（移動か削除されたかも）`)
}

async function goHome() {
  pause()
  popIn('preview')
  popIn('tools')
  await saveNow()
  project = null
  document.body.classList.add('at-home')
  drawHome()
}

// プロジェクト一覧を描く
async function drawHome() {
  const list = await window.api.listProjects()
  const box = $('projList')
  box.querySelectorAll('.proj:not(.new)').forEach((el) => el.remove())

  for (const p of list) {
    const clips = p.timeline || []
    const first = clips[0] || (p.library || [])[0]
    const total = clips.reduce((sum, c) => sum + clipLength(c), 0)

    const el = document.createElement('div')
    el.className = 'proj'
    el.innerHTML = `
      <div class="thumb"></div>
      <div class="info"><div class="title"></div><div class="meta"></div></div>
      <div class="acts">
        <button class="small ren" title="名前を変える">✎</button>
        <button class="small del" title="削除">🗑</button>
      </div>`

    if (first) {
      const v = document.createElement('video')
      v.muted = true
      v.preload = 'metadata'
      v.src = window.api.toUrl(first.path) + '#t=' + ((first.start || 0) + 1)
      el.querySelector('.thumb').appendChild(v)
    } else {
      el.querySelector('.thumb').innerHTML = '<div class="no-thumb">🎮</div>'
    }
    el.querySelector('.title').textContent = p.name
    el.querySelector('.meta').textContent = `${dateText(p.updatedAt)} ・ ${fmt(total).slice(0, -3)} ・ クリップ ${clips.length}個`

    el.onclick = () => openProject(p)

    el.querySelector('.ren').onclick = async (e) => {
      e.stopPropagation()
      const name = await ask({ title: '名前を変える', input: p.name })
      if (!name) return
      p.name = name
      await window.api.saveProject(p)
      drawHome()
    }

    el.querySelector('.del').onclick = async (e) => {
      e.stopPropagation()
      const ok = await ask({
        title: `「${p.name}」を削除する？`,
        text: 'プロジェクトはゴミ箱に移動するよ。動画ファイル自体は消えないから安心してね。',
        yes: '削除',
        danger: true
      })
      if (!ok) return
      await window.api.deleteProject(p.id)
      drawHome()
    }

    box.appendChild(el)
  }
}

// 名前入力・確認の画面（OKなら入力した文字 or true、キャンセルなら null）
function ask({ title, text = '', input = null, yes = 'OK', danger = false }) {
  return new Promise((resolve) => {
    $('askTitle').textContent = title
    $('askText').textContent = text
    $('askInput').classList.toggle('hidden', input === null)
    $('askInput').value = input || ''
    $('askYes').textContent = yes
    $('askYes').classList.toggle('danger', danger)
    $('askBox').classList.remove('hidden')
    if (input !== null) setTimeout(() => $('askInput').select(), 50)

    function done(answer) {
      $('askBox').classList.add('hidden')
      resolve(answer)
    }
    $('askYes').onclick = () => done(input === null ? true : $('askInput').value.trim() || null)
    $('askNo').onclick = () => done(null)
    $('askInput').onkeydown = (e) => {
      if (e.key === 'Enter' && !e.isComposing) $('askYes').click() // 日本語の変換中はEnterで決定しない
      if (e.key === 'Escape') done(null)
    }
  })
}

// ===== スタート =====

setupPanel()

window.api.getVersion().then((v) => {
  myVersion = v
  $('version').textContent = 'v' + v
})
drawHome()
setTimeout(() => checkUpdate(false), 2000)
