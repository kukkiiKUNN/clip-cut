// ===== 画面の動き =====

const $ = (id) => document.getElementById(id)
const player = $('player')

let library = []    // 読み込んだ素材 { id, path, name, url, length, height }
let timeline = []   // タイムラインのクリップ { id, path, name, url, length, start, end }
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

function lenOf(c) {
  return c.end - c.start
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
    v.onloadedmetadata = () => resolve({ length: v.duration, height: v.videoHeight })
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
      item = { id: nextId++, path: p, name, url, length: info.length, height: info.height }
      library.push(item)
    }
    if (toTimeline) {
      addToTimeline(item, at)
      if (at !== null) at++
    }
  }
  drawLibrary()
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

function save() {
  past.push(JSON.stringify(timeline))
  if (past.length > 100) past.shift()
  future = []
}

function undo() {
  if (!past.length) return
  future.push(JSON.stringify(timeline))
  timeline = JSON.parse(past.pop())
  changed()
}

function redo() {
  if (!future.length) return
  past.push(JSON.stringify(timeline))
  timeline = JSON.parse(future.pop())
  changed()
}

// タイムラインが変わったら呼ぶ
function changed() {
  drawTimeline()
  seek(Math.min(now, totalTime()))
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
  const cut = c.start + spot.inside
  const a = { ...c, id: nextId++, end: cut }
  const b = { ...c, id: nextId++, start: cut }
  timeline.splice(spot.index, 1, a, b)
  picked = b.id
  changed()
}

// 選んでるクリップを消す（後ろのクリップは前につめる）
function remove() {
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

// プレイヤーにそのクリップの動画を入れる
function loadInto(clip) {
  return new Promise((resolve) => {
    if (player.dataset.path === clip.path) {
      if (player.readyState >= 1) return resolve()
      player.addEventListener('loadedmetadata', () => resolve(), { once: true })
      return
    }
    player.dataset.path = clip.path
    player.addEventListener('loadedmetadata', () => resolve(), { once: true })
    player.src = clip.url
  })
}

// 今の再生位置の映像を出す
async function showFrame() {
  if (!timeline.length) {
    player.pause()
    player.removeAttribute('src')
    player.dataset.path = ''
    player.load()
    current = -1
    $('noClip').classList.remove('hidden')
    return
  }
  $('noClip').classList.add('hidden')
  const spot = spotAt(now)
  const clip = timeline[spot.index]
  current = spot.index
  await loadInto(clip)
  player.currentTime = clip.start + spot.inside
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

  if (player.currentTime >= clip.end - 0.005 || player.ended) {
    if (current >= timeline.length - 1) {
      now = totalTime()
      pause()
      drawPlayhead()
      return
    }
    current++
    const next = timeline[current]
    now = startOf(current)
    await loadInto(next)
    player.currentTime = next.start
    if (playing) player.play()
  } else {
    now = startOf(current) + (player.currentTime - clip.start)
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
      <div class="hand left" data-side="left"></div>
      <div class="label"><b></b><span></span></div>
      <div class="hand right" data-side="right"></div>`
    el.querySelector('b').textContent = c.name
    el.querySelector('span').textContent = fmt(lenOf(c))
    track.appendChild(el)
    x += w
  })

  $('splitBtn').disabled = !timeline.length
  $('deleteBtn').disabled = picked === null
  $('undoBtn').disabled = !past.length
  $('redoBtn').disabled = !future.length
  drawPlayhead()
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
}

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

  if (e.target.classList.contains('hand')) {
    // 端っこをつかんだ → 長さを変える
    const i = Number(clipEl.dataset.index)
    const c = timeline[i]
    save()
    pause()
    picked = c.id
    drag = { type: 'trim', i, side: e.target.dataset.side, x0: e.clientX, start: c.start, end: c.end }
    drawTimeline()
  } else if (clipEl) {
    // クリップをつかんだ → 選ぶ（動かしたら並べ替え）
    const i = Number(clipEl.dataset.index)
    picked = timeline[i].id
    drag = { type: 'move', i, x0: e.clientX, moved: false }
    drawTimeline()
  } else {
    // 何もないところ → 再生位置を動かす
    drag = { type: 'seek' }
    seek(xOnTrack(e) / zoom)
  }
})

window.addEventListener('mousemove', (e) => {
  if (!drag) return

  if (drag.type === 'seek') {
    seek(xOnTrack(e) / zoom)
  }

  if (drag.type === 'trim') {
    const c = timeline[drag.i]
    const move = (e.clientX - drag.x0) / zoom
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

document.addEventListener('keydown', (e) => {
  if (!$('exportBox').classList.contains('hidden')) return
  if (e.metaKey || e.ctrlKey) return // ⌘のショートカットはメニューにまかせる
  if (e.target.tagName === 'SELECT') return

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
})

// ボタンを押したあとスペースキーで「もう一回押す」にならないように
document.querySelectorAll('button, input[type=range]').forEach((el) => {
  el.addEventListener('mouseup', () => el.blur())
})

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

  const clips = timeline.map((c) => ({ path: c.path, start: c.start, end: c.end }))
  const options = { size: $('sizeSel').value, fps: Number($('fpsSel').value) }

  $('bar').classList.remove('hidden')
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

$('cancelBtn').onclick = () => {
  if (exporting) window.api.cancelExport()
  else $('exportBox').classList.add('hidden')
}

window.api.onExportProgress((p) => {
  $('barFill').style.width = p + '%'
  $('goBtn').textContent = p + '%'
})

// ===== アップデート =====

async function checkUpdate(byHand) {
  const r = await window.api.checkUpdate()
  if (r.hasNew) {
    $('updateText').textContent = `新しいバージョン v${r.version} があるよ`
    $('updateBar').classList.remove('hidden')
  } else if (byHand) {
    toast(r.message)
  }
}

$('updateBtn').onclick = async () => {
  $('updateBtn').disabled = true
  $('updateText').textContent = 'ダウンロード中 0%'
  const r = await window.api.doUpdate()
  if (r.ok) {
    $('updateText').textContent = '再起動するよ…'
  } else {
    toast(r.message)
    $('updateText').textContent = 'もう一回ためしてね'
    $('updateBtn').disabled = false
  }
}

window.api.onUpdateProgress((p) => {
  $('updateText').textContent = `ダウンロード中 ${p}%`
})

// ===== メニューから =====

window.api.onMenu((name) => {
  if (!$('exportBox').classList.contains('hidden') && name !== 'check-update') return
  if (name === 'open') openFiles()
  if (name === 'export') openExport()
  if (name === 'undo') undo()
  if (name === 'redo') redo()
  if (name === 'check-update') checkUpdate(true)
})

// ===== スタート =====

window.api.getVersion().then((v) => ($('version').textContent = 'v' + v))
drawLibrary()
drawTimeline()
setTimeout(() => checkUpdate(false), 2000)
