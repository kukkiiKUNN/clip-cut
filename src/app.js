// ===== 画面の動き =====

// プレビューのプレイヤーは2つ（トランジションのとき、前のクリップと次のクリップを同時に見せる）
const A = { layer: $('layerA'), video: $('player'), media: { url: '', offset: 0 }, clip: null, on: false, cid: 'colorA', gid: 'glitchA' }
const B = { layer: $('layerB'), video: $('player2'), media: { url: '', offset: 0 }, clip: null, on: false, cid: 'colorB', gid: 'glitchB' }
let main = A // 今のクリップ
let back = B // 前のクリップ（トランジション中だけ）
let player = main.video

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
let audios = []      // BGM・効果音 { id, path, name, length, from, to, start, volume, fadeIn, fadeOut }
let pickedAudio = null // 選んでいる音のid
let pickedJoin = null  // 選んでいるつなぎ目（そのうしろのクリップのid）
let audioEls = {}    // 音を鳴らす部品（idごと）
let ratio = '16:9'   // 動画の比率
let bg = { type: 'black', color: '#000000' } // 背景
let highlights = []  // ハイライト { t, level }
let snapOn = true    // スナップ（ピタッとくっつく）
// 段ごとの「かくす・ミュート・ロック」
let dragItem = null  // ライブラリからドラッグ中の素材
let clock = 0        // 映像のないところを再生するときの時計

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

// i番目のクリップの前にあるトランジションの長さ（そのぶん前のクリップと重なる）
function transDur(i) {
  const c = timeline[i]
  if (i <= 0 || !c || !c.trans || c.trans.type === 'none') return 0
  return Math.min(c.trans.dur, lenOf(c) * 0.45, lenOf(timeline[i - 1]) * 0.45)
}

// i番目のクリップが始まる時間
function startOf(i) {
  let sum = 0
  for (let k = 0; k < i; k++) sum += lenOf(timeline[k]) - transDur(k + 1)
  return sum
}

// メインの段が終わる時間
function mainEnd() {
  const n = timeline.length
  return n ? startOf(n - 1) + lenOf(timeline[n - 1]) : 0
}

// 全体の長さ（いちばん最後に終わるものまで）
function totalTime() {
  return Math.max(mainEnd(), ...freeItems().map(itemEnd))
}

// クリップがタイムラインの何秒目から始まるか（メインの段でも、ほかの段でも）
function clipAt(c) {
  const i = timeline.indexOf(c)
  return i >= 0 ? startOf(i) : c.at
}

// メインの段のクリップと、ほかの段の動画ぜんぶ
function allClips() {
  return [...timeline, ...overlays]
}

// タイムラインのt秒目は、何番目のクリップの何秒目？（重なってるときは後ろのクリップ）
function spotAt(t) {
  for (let i = timeline.length - 1; i >= 0; i--) {
    const s = startOf(i)
    if (t >= s || i === 0) return { index: i, inside: clamp(t - s, 0, lenOf(timeline[i])) }
  }
  return { index: -1, inside: 0 }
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

// ファイルを素材に追加（toTimeline なら、タイムラインにも入れる。drop = タイムラインに落とした場所）
async function addFiles(paths, toTimeline = false, drop = null) {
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
      item.audio = !info.width // 映像がない = 音だけのファイル
      library.push(item)
    }
    if (!toTimeline) continue
    putItem(item, drop)
    // 何個も落としたときは、うしろに並べる
    if (drop && drop.at !== null) drop.at++
    if (drop) drop.t += item.length
  }
  drawLibrary()
  saveSoon()
}

function drawLibrary() {
  const list = $('libList')
  list.innerHTML = ''
  for (const item of library.filter((x) => !x.audio)) {
    const card = document.createElement('div')
    card.className = 'card'
    card.draggable = true
    card.title = item.name + '\nダブルクリックでタイムラインに追加'
    card.innerHTML = `
      <div class="thumb"><video muted preload="metadata"></video><span class="len"></span></div>
      <div class="name"></div>
      <button class="add" title="タイムラインに追加">${icon('plus', 14)}</button>`
    card.querySelector('video').src = item.url + '#t=1'
    card.querySelector('.len').textContent = fmt(item.length)
    card.querySelector('.name').textContent = item.name
    card.querySelector('.add').onclick = () => addToTimeline(item)
    card.ondblclick = () => addToTimeline(item)
    card.ondragstart = (e) => {
      dragItem = item
      e.dataTransfer.setData('clipcut/item', String(item.id))
    }
    card.ondragend = () => (dragItem = null)
    list.appendChild(card)
  }
  $('openBtn').classList.toggle('big', !library.some((x) => !x.audio)) // 素材がないときは大きく
  drawAudioList()
}

// 素材をタイムラインに置く（落とした場所によって、メインの段か、ほかの段か）
function putItem(item, drop) {
  const onMain = !drop || (drop.target.lane && drop.target.lane.main)
  if (item.audio) return addAudio(item, drop ? drop.t : now, onMain ? null : drop.target)
  if (onMain || !timeline.length) return addToTimeline(item, drop ? drop.at : null)
  addOverlay(item, drop.t, drop.target)
}

// 音を置く（t = 何秒目、target = どの段）
function addAudio(item, t = now, target = null) {
  save()
  const a = {
    id: nextId++,
    path: item.path,
    name: item.name,
    length: item.length,
    from: 0,
    to: item.length,
    start: snap(t, null),
    volume: 1,
    fadeIn: 0,
    fadeOut: 0
  }
  audios.push(a)
  placeOn(a, target)
  pickedAudio = a.id
  focusAudio()
  changed()
}

// メイン以外の段に動画を置く
function addOverlay(item, t, target) {
  save()
  const c = {
    id: nextId++,
    path: item.path,
    name: item.name,
    url: item.url,
    length: item.length,
    ratio: item.width && item.height ? item.width / item.height : 16 / 9,
    start: 0,
    end: item.length,
    at: Math.max(0, snap(t, null))
  }
  overlays.push(c)
  placeOn(c, target)
  picked = c.id
  focusClip()
  changed()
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
  return JSON.stringify({ timeline, texts, audios, overlays, lanes, ratio, bg })
}

function restore(text) {
  const data = JSON.parse(text)
  timeline = data.timeline
  texts = data.texts
  audios = data.audios
  overlays = data.overlays || []
  lanes = data.lanes || lanes
  ratio = data.ratio
  bg = data.bg
  applyRatio()
}

// 比率を画面のプレビューに反映
function applyRatio() {
  const r = RATIOS[ratio] || RATIOS['16:9']
  $('frame').style.setProperty('--ar', r.w / r.h)
  $('ratioSel').value = ratio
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
// つなぎ目のトランジションは、前のクリップが変わったら消す（並べ替え・削除のとき）
function fixJoins() {
  timeline.forEach((c, i) => {
    if (!c.trans) return
    const prev = timeline[i - 1]
    if (!prev || c.trans.prev !== prev.id) c.trans = null
  })
  if (pickedJoin !== null && !timeline.some((c, i) => i > 0 && c.id === pickedJoin)) pickedJoin = null
}

function changed() {
  fixJoins()
  cleanLanes()
  drawTimeline()
  drawPanel()
  drawBusy()
  seek(Math.min(now, totalTime()))
  saveSoon()
}

// ===== 編集 =====

// 再生位置で2つに分ける（選んでるものがほかの段なら、それを分ける）
function split() {
  if (pickedTextItem()) return splitText(pickedTextItem())
  if (pickedAudioItem()) return splitAudio(pickedAudioItem())
  if (overlays.includes(pickedClip())) return splitOverlay(pickedClip())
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
  const b = { ...c, id: nextId++, start: cut, trans: null } // 切ったところにはトランジションを付けない
  // カーブも2つに分ける
  for (const key of ['speedCurve', 'volumeCurve']) {
    if (c[key]) [a[key], b[key]] = splitPoints(c[key], u)
  }
  splitKeys(c, spot.inside, a, b)
  timeline.splice(spot.index, 1, a, b)
  picked = b.id
  changed()
}

// キーフレームも前と後ろに分ける
function splitKeys(c, inside, a, b) {
  if (!c.keys) return
  a.keys = c.keys.filter((k) => k.t <= inside).map((k) => ({ ...k }))
  b.keys = c.keys.filter((k) => k.t >= inside).map((k) => ({ ...k, t: k.t - inside }))
}

function tooEdge(inside, len) {
  if (inside > 0.05 && inside < len - 0.05) return false
  toast('端っこすぎて分割できないよ。再生位置を真ん中のほうに動かしてね')
  return true
}

function splitText(t) {
  const inside = now - t.start
  if (tooEdge(inside, t.length)) return
  save()
  const b = { ...t, id: nextId++, start: now, length: t.length - inside }
  t.length = inside
  texts.push(b)
  pickedText = b.id
  changed()
}

function splitAudio(a) {
  const inside = now - a.start
  if (tooEdge(inside, a.to - a.from)) return
  save()
  const b = { ...a, id: nextId++, start: now, from: a.from + inside, fadeIn: 0 }
  a.to = a.from + inside
  a.fadeOut = 0
  audios.push(b)
  pickedAudio = b.id
  changed()
}

function splitOverlay(c) {
  const inside = now - c.at
  if (tooEdge(inside, lenOf(c))) return
  save()
  const u = timeToU(c, inside)
  const cut = sourceTime(c, inside)
  const a = { ...c, end: cut }
  const b = { ...c, id: nextId++, start: cut, at: now }
  for (const key of ['speedCurve', 'volumeCurve']) {
    if (c[key]) [a[key], b[key]] = splitPoints(c[key], u)
  }
  splitKeys(c, inside, a, b)
  Object.assign(c, a)
  overlays.push(b)
  picked = b.id
  changed()
}

// 選んでるクリップを消す（後ろのクリップは前につめる）
function remove() {
  if (pickedJoin !== null) return removeJoin()
  if (pickedText !== null) return removeText()
  if (pickedAudio !== null) return removeAudio()
  const o = overlays.find((c) => c.id === picked)
  if (o) {
    save()
    overlays = overlays.filter((c) => c !== o)
    picked = null
    changed()
    return
  }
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
  const used = new Set(allClips().filter((c) => c.blur || allBlur).map(blurKey))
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
  const used = new Set(allClips().filter((c) => c.blur || allBlur).map(blurKey))
  const working = [...used].some((key) => waiting[key] || proxies[key] === 'making')
  $('busy').classList.toggle('hidden', !working)
}

function blurChanged() {
  if (!playing) showFrame()
  drawBusy()
}

// プレイヤー（A か B）に動画を入れる
function loadInto(P, m) {
  P.media = m
  const v = P.video
  return new Promise((resolve) => {
    if (v.dataset.path === m.url) {
      if (v.readyState >= 1) return resolve()
      v.addEventListener('loadedmetadata', () => resolve(), { once: true })
      return
    }
    v.dataset.path = m.url
    v.addEventListener('loadedmetadata', () => resolve(), { once: true })
    v.src = m.url
  })
}

// プレイヤーを、クリップ c の inside 秒目に合わせる
async function putClip(P, c, inside) {
  await loadInto(P, mediaOf(c))
  P.clip = c
  P.video.currentTime = sourceTime(c, inside) - P.media.offset
  setSound(P, c, timeToU(c, inside))
}

// 今の再生位置の映像を出す
async function showFrame() {
  $('noClip').classList.toggle('hidden', timeline.length + freeItems().length > 0)
  syncOverlays()
  if (!timeline.length) {
    for (const P of [A, B]) {
      P.video.pause()
      P.video.removeAttribute('src')
      P.video.dataset.path = ''
      P.video.load()
      P.clip = null
      P.on = false
    }
    current = -1
    drawLayers()
    return
  }
  // メインの段が終わったあと（ほかの段だけが続いてるところ）
  if (now > mainEnd() + 0.001) {
    for (const P of [A, B]) {
      P.video.pause()
      P.on = false
    }
    drawLayers()
    drawOverlay()
    return
  }
  const spot = spotAt(now)
  current = spot.index
  main.on = true
  await putClip(main, timeline[current], spot.inside)

  // トランジション中なら、前のクリップも出す
  const d = transDur(current)
  if (d > 0 && spot.inside < d) {
    const prev = timeline[current - 1]
    back.on = true
    await putClip(back, prev, lenOf(prev) - d + spot.inside)
  } else {
    back.on = false
    back.video.pause()
  }
  drawLayers()
  drawOverlay()
}

// 速さと音量（u = クリップのどのへんか 0〜1）
function setSound(P, c, u) {
  P.video.playbackRate = clamp(speedAt(c, u), 0.0625, 16)
  P.video.volume = mainLane().mute ? 0 : clamp(volumeAt(c, u), 0, 1)
}

// プレイヤーが、クリップのどのへんを再生してるか（0〜1）
function uOf(P) {
  const c = P.clip
  return clamp((P.video.currentTime + P.media.offset - c.start) / (c.end - c.start), 0, 1)
}

async function seek(t) {
  now = clamp(t, 0, totalTime())
  drawPlayhead()
  await showFrame()
  if (playing) {
    if (main.on) main.video.play()
    if (back.on) back.video.play()
    clock = 0
  }
  syncAudios()
}

async function play() {
  if (totalTime() <= 0) return
  if (now >= totalTime() - 0.02) now = 0
  playing = true
  clock = 0
  $('playBtn').innerHTML = icon('pause')
  await showFrame()
  if (main.on) main.video.play()
  if (back.on) back.video.play()
  syncOverlays()
  syncAudios()
  requestAnimationFrame(tick)
}

function pause() {
  playing = false
  A.video.pause()
  B.video.pause()
  for (const P of Object.values(ovPlayers)) P.video.pause()
  for (const el of Object.values(audioEls)) el.pause()
  $('playBtn').innerHTML = icon('play')
}

// 再生中ずっと動く
async function tick(ts) {
  if (!playing) return
  const c = timeline[current]
  if (main.on && c && main.clip) await tickMain(c, ts)
  else {
    // メインの動画がないところは、時計で進める
    if (!clock) clock = ts
    now = Math.min(totalTime(), now + (ts - clock) / 1000)
    clock = ts
    if (now >= totalTime()) {
      pause()
      syncOverlays()
      drawPlayhead()
      drawLayers()
      return
    }
  }
  if (!playing) return
  syncOverlays()
  drawLayers()
  drawPlayhead()
  followPlayhead()
  syncAudios()
  requestAnimationFrame(tick)
}

// メインの段の動画を再生してるとき：動画の位置から今の時間を決める
async function tickMain(c, ts) {
  const u = uOf(main)
  now = startOf(current) + uToTime(c, u)
  setSound(main, c, u)

  // 前のクリップ（トランジション中だけ）
  if (back.on) {
    if (now >= startOf(current) + transDur(current)) {
      back.on = false
      back.video.pause()
    } else setSound(back, back.clip, uOf(back))
  }

  if (current < timeline.length - 1 && now >= startOf(current + 1)) {
    // 次のクリップへ：今のプレイヤーが「前のクリップ」役になって、もう1つに次のクリップを入れる
    ;[main, back] = [back, main]
    player = main.video
    current++
    back.on = transDur(current) > 0
    if (!back.on) back.video.pause()
    main.on = true
    await putClip(main, timeline[current], now - startOf(current))
    if (playing) main.video.play()
  } else if (current === timeline.length - 1 && (u >= 0.999 || main.video.ended)) {
    now = mainEnd()
    if (totalTime() > now + 0.01) {
      // メインは終わり。ほかの段がまだ続くので、ここからは時計で進める
      for (const P of [A, B]) {
        P.on = false
        P.video.pause()
      }
      clock = ts
    } else {
      pause()
      drawPlayhead()
      drawLayers()
    }
  }
}

// ===== プレビューの見た目（変形・エフェクト・背景・トランジション）=====

function drawLayers() {
  const frame = $('frame')
  const FW = frame.clientWidth
  const FH = frame.clientHeight
  main.layer.style.zIndex = 2
  back.layer.style.zIndex = 1
  $('tcover').style.opacity = 0

  for (const P of [A, B]) {
    const L = P.layer
    L.style.opacity = ''
    L.style.transform = ''
    L.style.clipPath = ''
    L.style.filter = ''
    L.style.display = P.on && P.clip ? '' : 'none'
    P.video.style.visibility = mainLane().hide ? 'hidden' : ''
    if (!P.on || !P.clip) continue
    const inside = P === main ? now - startOf(current) : now - startOf(current - 1)
    styleLayer(P, inside, FW, FH)
  }

  // トランジション
  if (back.on && main.on && current > 0) {
    const d = transDur(current)
    const p = clamp((now - startOf(current)) / d, 0, 1)
    const type = timeline[current].trans.type
    const M = main.layer.style
    const K = back.layer.style
    const cover = $('tcover').style
    if (type === 'fade') M.opacity = p
    if (type === 'fadeblack' || type === 'fadewhite') {
      cover.background = type === 'fadeblack' ? '#000' : '#fff'
      cover.opacity = p < 0.5 ? p * 2 : (1 - p) * 2
      M.opacity = p < 0.5 ? 0 : 1
    }
    if (type === 'slideleft') { K.transform = `translateX(${-p * 100}%)`; M.transform = `translateX(${(1 - p) * 100}%)` }
    if (type === 'slideright') { K.transform = `translateX(${p * 100}%)`; M.transform = `translateX(${-(1 - p) * 100}%)` }
    if (type === 'slideup') { K.transform = `translateY(${-p * 100}%)`; M.transform = `translateY(${(1 - p) * 100}%)` }
    if (type === 'wipeleft') M.clipPath = `inset(0 0 0 ${(1 - p) * 100}%)`
    if (type === 'wiperight') M.clipPath = `inset(0 ${(1 - p) * 100}% 0 0)`
    if (type === 'circleopen') M.clipPath = `circle(${p * 71}% at 50% 50%)`
    if (type === 'zoomin') { K.transform = `scale(${1 + p})`; K.opacity = 1 - p; M.opacity = p }
    if (type === 'blur') {
      M.opacity = p
      K.filter = M.filter = `blur(${FW / 120}px)`
    }
    if (type === 'whipleft' || type === 'whipright') {
      const s = type === 'whipleft' ? -1 : 1
      K.transform = `translateX(${s * p * 100}%)`
      M.transform = `translateX(${-s * (1 - p) * 100}%)`
      $('whip').querySelector('feGaussianBlur').setAttribute('stdDeviation', `${(FW / 25) * 0.29} 0`)
      K.filter = M.filter = 'url(#whip)'
    }
  }

  // ほかの段の動画
  drawOverPlayers(FW, FH)
}

// 1つのプレイヤーの、動画の位置・大きさ・回転・エフェクト・背景
function styleLayer(P, inside, FW, FH) {
  const c = P.clip
  const v = P.video
  const tf = tfAt(c, inside)
  const mv = effectMove(c, inside)
  const r = c.ratio || 16 / 9
  const fit = r > FW / FH ? { w: FW, h: FW / r } : { w: FH * r, h: FH }
  const w = fit.w * tf.s * mv.zoom
  const h = fit.h * tf.s * mv.zoom
  v.style.width = w + 'px'
  v.style.height = h + 'px'
  v.style.left = (tf.x + mv.dx) * FW - w / 2 + 'px'
  v.style.top = (tf.y + mv.dy) * FH - h / 2 + 'px'
  v.style.transform = `rotate(${tf.r}deg)`
  // ほかの段の動画は、エフェクト（ふち暗く・フラッシュ・ざらざら）を動画の上だけにかける
  if (P.over) {
    for (const el of P.layer.querySelectorAll('.fx-flash, .fx-vig, .fx-grain')) {
      el.style.inset = 'auto'
      el.style.left = v.style.left
      el.style.top = v.style.top
      el.style.width = v.style.width
      el.style.height = v.style.height
      el.style.transform = v.style.transform
    }
  }

  const e = c.effect || {}
  const k = (e.power === undefined ? 60 : e.power) / 100
  const filters = []

  // フィルター（色）：書き出しと同じ数字を、SVG のフィルターに入れる
  const fl = filterLook(c)
  if (fl.on) {
    const cid = P.cid
    const m = fl.m
    $(cid).querySelector('feColorMatrix').setAttribute('values', `${m[0]} ${m[1]} ${m[2]} 0 0 ${m[3]} ${m[4]} ${m[5]} 0 0 ${m[6]} ${m[7]} ${m[8]} 0 0 0 0 0 1 0`)
    $(cid).querySelectorAll('feComponentTransfer > *').forEach((fn) => {
      fn.setAttribute('slope', fl.bri * fl.con)
      fn.setAttribute('intercept', 0.5 * (1 - fl.con))
    })
    filters.push(`url(#${cid})`)
  }

  const id = P.gid
  if (e.type === 'glitch') {
    const offsets = $(id).querySelectorAll('feOffset')
    offsets[0].setAttribute('dx', FW * 0.008 * k)
    offsets[1].setAttribute('dx', -FW * 0.008 * k)
    filters.push(`url(#${id})`)
  }
  v.style.filter = filters.join(' ')

  // ざらざら（毎回ちがう場所の模様を出して、チラチラさせる）
  const grain = P.layer.querySelector('.fx-grain')
  grain.style.opacity = fl.grain * 0.6
  if (fl.grain > 0) {
    grain.style.backgroundImage = `url(${noiseImage()})`
    grain.style.backgroundPosition = `${Math.floor(Math.random() * 160)}px ${Math.floor(Math.random() * 160)}px`
  }

  // クリップのフェードイン／アウト（黒）
  const len = lenOf(c)
  let dark = 0
  if (c.fadeIn > 0 && inside < c.fadeIn) dark = 1 - inside / c.fadeIn
  if (c.fadeOut > 0 && inside > len - c.fadeOut) dark = Math.max(dark, 1 - (len - inside) / c.fadeOut)
  // メイン：黒になる／ほかの段：すけて消える（書き出しと同じ）
  if (P.over) P.layer.style.opacity = 1 - clamp(dark, 0, 1)
  else P.layer.querySelector('.fx-fade').style.opacity = clamp(dark, 0, 1)
  P.layer.querySelector('.fx-flash').style.opacity = e.type === 'flash' ? Math.max(0, 1 - inside / (0.1 + 0.5 * k)) : 0
  P.layer.querySelector('.fx-vig').style.opacity = e.type === 'vignette' ? k : 0

  if (!P.over) drawBg(P, FW, FH)
}

// ざらざら用の模様（1回だけ作る）
let noiseUrl = null
function noiseImage() {
  if (noiseUrl) return noiseUrl
  const c = document.createElement('canvas')
  c.width = c.height = 160
  const ctx = c.getContext('2d')
  const img = ctx.createImageData(160, 160)
  for (let i = 0; i < img.data.length; i += 4) {
    const v = Math.random() * 255
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v
    img.data[i + 3] = 255
  }
  ctx.putImageData(img, 0, 0)
  noiseUrl = c.toDataURL()
  return noiseUrl
}

// 背景（黒・色・ぼかし）
function drawBg(P, FW, FH) {
  const canvas = P.layer.querySelector('.bgc')
  const scale = canvas.ownerDocument.defaultView.devicePixelRatio || 1
  const W = Math.round(FW * scale)
  const H = Math.round(FH * scale)
  if (canvas.width !== W || canvas.height !== H) {
    canvas.width = W
    canvas.height = H
  }
  const ctx = canvas.getContext('2d')
  ctx.filter = 'none'
  ctx.fillStyle = bg.type === 'color' ? bg.color : '#000'
  ctx.fillRect(0, 0, W, H)
  const v = P.video
  if (bg.type !== 'blur' || v.readyState < 2) return
  // 動画を画面いっぱい（はみ出してOK）に広げて、ぼかす
  const r = v.videoWidth / v.videoHeight
  const w = r > W / H ? H * r : W
  const h = r > W / H ? H : W / r
  ctx.filter = `blur(${Math.min(W, H) / 25}px)`
  ctx.drawImage(v, (W - w) / 2, (H - h) / 2, w, h)
}

// ===== BGM・効果音を鳴らす =====

function syncAudios() {
  for (const a of audios) {
    let el = audioEls[a.id]
    if (!el || el.dataset.path !== a.path) {
      el = audioEls[a.id] = new Audio(window.api.toUrl(a.path))
      el.dataset.path = a.path
    }
    const local = now - a.start
    const len = a.to - a.from
    const lane = laneOf(a.lane)
    if (playing && lane && !lane.mute && local >= 0 && local < len) {
      const want = a.from + local
      if (Math.abs(el.currentTime - want) > 0.25) el.currentTime = want
      let vol = a.volume === undefined ? 1 : a.volume
      if (a.fadeIn > 0 && local < a.fadeIn) vol *= local / a.fadeIn
      if (a.fadeOut > 0 && len - local < a.fadeOut) vol *= (len - local) / a.fadeOut
      el.volume = clamp(vol, 0, 1)
      if (el.paused) el.play()
    } else if (!el.paused) el.pause()
  }
  // 消した音は止める
  for (const id of Object.keys(audioEls)) {
    if (!audios.some((a) => String(a.id) === id)) {
      audioEls[id].pause()
      delete audioEls[id]
    }
  }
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

  // 段を上から順に作る
  const box = $('lanes')
  box.innerHTML = ''
  for (const l of lanes) {
    const row = document.createElement('div')
    row.className = 'lane' + (l.main ? ' main' : '') + (l.lock ? ' locked' : '') + (l.hide ? ' hid' : '')
    if (l.main) {
      row.id = 'track'
      drawMainClips(row)
    } else {
      for (const it of freeItems()) if (it.lane === l.id) row.appendChild(itemEl(it))
    }
    box.appendChild(row)
  }

  drawHighlights()
  drawHeads()

  $('splitBtn').disabled = !timeline.length && !freeItems().length
  $('deleteBtn').disabled = picked === null && pickedText === null && pickedAudio === null && pickedJoin === null
  $('undoBtn').disabled = !past.length
  $('redoBtn').disabled = !future.length
  drawPlayhead()
}

// メインの段（動画をすきまなく並べる）
function drawMainClips(track) {
  if (!timeline.length) {
    track.innerHTML = `<div class="tl-empty">${icon('video', 16)}ここに素材をドラッグし、作成を始めてください</div>`
    return
  }
  timeline.forEach((c, i) => {
    const w = lenOf(c) * zoom
    const x = startOf(i) * zoom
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

    // トランジションで前と重なってるところ（しましま）
    const d = transDur(i)
    if (d > 0) {
      const o = document.createElement('div')
      o.className = 'overlap'
      o.style.width = d * zoom + 'px'
      el.appendChild(o)
    }
    // キーフレームの印 ◆
    for (const key of c.keys || []) {
      const dot = document.createElement('div')
      dot.className = 'key-dot'
      dot.style.left = key.t * zoom + 'px'
      el.appendChild(dot)
    }
    track.appendChild(el)

    // つなぎ目のボタン（押すとトランジションを選べる）
    if (i > 0) {
      const m = document.createElement('button')
      const has = c.trans && c.trans.type !== 'none'
      m.className = 'tmark' + (has ? '' : ' none') + (pickedJoin === c.id ? ' picked' : '')
      m.innerHTML = icon(has ? 'trans' : 'plus', 15)
      m.title = has ? 'トランジション：' + TRANSITIONS[c.trans.type] : 'トランジションを付ける'
      m.style.left = (startOf(i) + d / 2) * zoom + 'px'
      m.dataset.index = i
      track.appendChild(m)
    }
  })
}

// ほかの段にのっているもの（テキスト・音・動画）
function itemEl(it) {
  const k = kindOf(it)
  const on = (k === 'text' && it.id === pickedText) || (k === 'audio' && it.id === pickedAudio) || (k === 'video' && it.id === picked)
  const w = Math.max(itemLen(it) * zoom, 8)
  const el = document.createElement('div')
  el.className = `item k-${k}` + (on ? ' picked' : '')
  el.style.left = itemStart(it) * zoom + 'px'
  el.style.width = w + 'px'
  el.dataset.id = it.id
  if (k === 'video') {
    el.style.setProperty('--hue', colorOf(it.path))
    el.innerHTML = '<div class="strip"></div>'
    drawStrip(el.querySelector('.strip'), it, w)
  }
  el.insertAdjacentHTML('beforeend', '<div class="hand left" data-side="left"></div><div class="hand right" data-side="right"></div>')
  const name = document.createElement('div')
  name.className = 'name'
  name.innerHTML = icon({ text: 'text', audio: 'music', video: 'video' }[k], 13)
  name.append(k === 'text' ? it.text.split('\n')[0] || ' ' : it.name)
  el.appendChild(name)
  return el
}

// 段の左はし（ロック・表示・音）
function drawHeads() {
  const box = $('heads')
  const scroll = $('scroll')
  const rows = [...$('lanes').children]
  const icons = { lock: ['unlock', 'lock'], hide: ['eye', 'eyeOff'], mute: ['sound', 'mute'] }
  const name = { lock: 'ロック', hide: '表示', mute: '音' }
  box.innerHTML = ''
  lanes.forEach((l, i) => {
    const row = rows[i]
    if (!row) return
    // この段に何がのってる？（それによって出すボタンを変える）
    const kinds = l.main ? ['video'] : [...new Set(freeItems().filter((it) => it.lane === l.id).map(kindOf))]
    const mark = l.main ? 'video' : kinds.length === 1 ? { text: 'text', audio: 'music', video: 'video' }[kinds[0]] : 'layers'
    const btns = ['lock']
    if (kinds.some((k) => k !== 'audio')) btns.push('hide')
    if (kinds.some((k) => k !== 'text')) btns.push('mute')
    const head = document.createElement('div')
    head.className = 'head' + (l.main ? ' main' : '')
    head.style.top = row.offsetTop - scroll.scrollTop + 'px'
    head.style.height = row.offsetHeight + 'px'
    head.innerHTML = `<i title="${l.main ? 'メインの段' : ''}">${icon(mark, 14)}</i>` + btns.map((b) => `<button data-b="${b}" class="${l[b] ? 'off' : ''}" title="${name[b]}">${icon(icons[b][l[b] ? 1 : 0], 16)}</button>`).join('')
    head.querySelectorAll('button').forEach((b) => {
      b.onclick = () => {
        l[b.dataset.b] = !l[b.dataset.b]
        drawTimeline()
        syncOverlays()
        drawLayers()
        drawOverlay()
        syncAudios()
        if (!playing) showFrame()
        saveSoon()
      }
    })
    box.appendChild(head)
  })
}

// ハイライトの ★（目盛りの上）
function drawHighlights() {
  for (const h of highlights) {
    const star = document.createElement('div')
    star.className = 'hl'
    star.innerHTML = icon('star', 13)
    star.title = 'ハイライト ' + fmt(h.t)
    star.style.left = h.t * zoom + 'px'
    star.onmousedown = (e) => {
      e.stopPropagation()
      seek(h.t)
    }
    $('ruler').appendChild(star)
  }
}

// クリップについている設定の小さいラベル
function badges(c) {
  let html = ''
  if (c.speedCurve) html += '<i class="badge">速度カーブ</i>'
  else if ((c.speed || 1) !== 1) html += `<i class="badge">${c.speed}x</i>`
  if (c.volumeCurve) html += '<i class="badge">音量カーブ</i>'
  else if (c.volume === 0) html += '<i class="badge">ミュート</i>'
  else if (c.volume !== undefined && c.volume !== 1) html += `<i class="badge">音量 ${Math.round(c.volume * 100)}%</i>`
  if (c.blur) html += '<i class="badge">ブラー</i>'
  if (c.effect && c.effect.type !== 'none') html += `<i class="badge">${EFFECTS[c.effect.type]}</i>`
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
  const fps = Number($('fpsSel').value) || 30
  $('timeText').innerHTML = `<b>${tc(now, fps)}</b> / ${tc(totalTime(), fps)}`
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

  // 選んでる動画のまわりに枠と、大きさを変える丸
  const box = pickedBox(W, H)
  if (box && !playing) {
    ctx.save()
    ctx.translate(box.cx, box.cy)
    ctx.rotate((box.r * Math.PI) / 180)
    ctx.strokeStyle = '#1fd1e6'
    ctx.lineWidth = 2 * scale
    ctx.strokeRect(-box.w / 2, -box.h / 2, box.w, box.h)
    ctx.fillStyle = '#fff'
    for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      ctx.beginPath()
      ctx.arc((sx * box.w) / 2, (sy * box.h) / 2, 6 * scale, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.restore()
  }

  // テキストは段ごとのキャンバスに描く（段の順番で重なるように）
  const ctxs = laneCanvases(W, H)
  for (const item of texts) {
    const lane = laneOf(item.lane)
    item.box = lane && !lane.hide && ctxs[item.lane] ? drawText(ctxs[item.lane], item, now - item.start, W, H) : null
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

// 段がロックされてる？
function laneLocked(id) {
  const l = laneOf(id)
  return !!(l && l.lock)
}

function clipLocked(c) {
  return overlays.includes(c) ? laneLocked(c.lane) : mainLane().lock
}

// 選んでる動画が今映ってたら、その場所（W×H の画面の中で）
function pickedBox(W, H) {
  const c = pickedClip()
  return c ? clipBox(c, W, H) : null
}

function clipBox(c, W, H) {
  let inside
  if (overlays.includes(c)) {
    const P = ovPlayers[c.id]
    if (!P || !P.on) return null
    inside = now - c.at
  } else {
    if (!main.on || main.clip !== c || mainLane().hide) return null
    inside = now - startOf(current)
  }
  const tf = tfAt(c, inside)
  const r = c.ratio || 16 / 9
  const fit = r > W / H ? { w: W, h: W / r } : { w: H * r, h: H }
  return { cx: tf.x * W, cy: tf.y * H, w: fit.w * tf.s, h: fit.h * tf.s, r: tf.r, inside }
}

// 変形を変える（キーフレームがあるときは、今の時間のキーフレームを変える／なければ作る）
function setTf(c, inside, change) {
  if (c.keys && c.keys.length) {
    let key = c.keys.find((k) => Math.abs(k.t - inside) < 0.02)
    if (!key) {
      key = { t: inside, ...tfAt(c, inside) }
      c.keys.push(key)
      c.keys.sort((a, b) => a.t - b.t)
    }
    Object.assign(key, change)
  } else {
    c.tf = { ...tfAt(c, inside), ...change }
  }
}

// プレビューの文字・動画をドラッグで動かす
let overDrag = null
$('overlay').addEventListener('pointerdown', (e) => {
  const canvas = $('overlay')
  const r = canvas.getBoundingClientRect()
  const scale = canvas.width / r.width
  const x = (e.clientX - r.left) * scale
  const y = (e.clientY - r.top) * scale

  // 文字（上にあるものから順にさがす）
  const hit = texts
    .filter((t) => t.box && !laneLocked(t.lane))
    .sort((a, b) => laneZ(b.lane) - laneZ(a.lane))
    .find((t) => x > t.box.x - 10 && x < t.box.x + t.box.w + 10 && y > t.box.y - 10 && y < t.box.y + t.box.h + 10)
  if (hit) {
    pause()
    save()
    pickedText = hit.id
    focusText()
    overDrag = { type: 'text', item: hit, x0: e.clientX, y0: e.clientY, x: hit.x, y: hit.y, w: r.width, h: r.height }
    canvas.setPointerCapture(e.pointerId)
    drawTimeline()
    drawPanel()
    drawOverlay()
    return
  }

  // 動画（選んでるものを先に。四すみの丸なら大きさ、中なら場所）
  // 選んでないものは、手前にあるものから順にさがして、押したら選ぶ
  const cands = [pickedClip(), ...overlays.filter((c) => ovPlayers[c.id] && ovPlayers[c.id].on).sort((a, b) => laneZ(b.lane) - laneZ(a.lane)), main.on ? main.clip : null]
  for (const c of cands) {
    if (!c || clipLocked(c)) continue
    const box = clipBox(c, canvas.width, canvas.height)
    if (!box) continue
    const a = (-box.r * Math.PI) / 180
    const lx = (x - box.cx) * Math.cos(a) - (y - box.cy) * Math.sin(a) // 回転をもどした座標
    const ly = (x - box.cx) * Math.sin(a) + (y - box.cy) * Math.cos(a)
    const corner = c.id === picked && Math.abs(Math.abs(lx) - box.w / 2) < 14 * scale && Math.abs(Math.abs(ly) - box.h / 2) < 14 * scale
    const inside = Math.abs(lx) < box.w / 2 && Math.abs(ly) < box.h / 2
    if (corner || inside) {
      pause()
      save()
      if (c.id !== picked) {
        picked = c.id
        focusClip()
        drawTimeline()
        drawPanel()
      }
      const tf = tfAt(c, box.inside)
      overDrag = {
        type: corner ? 'scale' : 'move',
        c, at: box.inside, tf, x0: e.clientX, y0: e.clientY, w: r.width, h: r.height,
        d0: Math.hypot(x - box.cx, y - box.cy), cx: box.cx, cy: box.cy, scale
      }
      canvas.setPointerCapture(e.pointerId)
      return
    }
  }

  // 何もないところ → 選ぶのをやめる
  if (pickedText !== null) {
    pickedText = null
    drawTimeline()
    drawPanel()
    drawOverlay()
  }
})

$('overlay').addEventListener('pointermove', (e) => {
  if (!overDrag) return
  const d = overDrag
  const dx = (e.clientX - d.x0) / d.w
  const dy = (e.clientY - d.y0) / d.h
  if (d.type === 'text') {
    d.item.x = clamp(d.x + dx, 0, 1)
    d.item.y = clamp(d.y + dy, 0, 1)
  }
  if (d.type === 'move') {
    // まん中の近くならピタッと中央に
    let x = d.tf.x + dx
    let y = d.tf.y + dy
    if (snapOn && Math.abs(x - 0.5) < 0.015) x = 0.5
    if (snapOn && Math.abs(y - 0.5) < 0.015) y = 0.5
    setTf(d.c, d.at, { x, y })
    drawLayers()
  }
  if (d.type === 'scale') {
    const r = $('overlay').getBoundingClientRect()
    const dist = Math.hypot((e.clientX - r.left) * d.scale - d.cx, (e.clientY - r.top) * d.scale - d.cy)
    setTf(d.c, d.at, { s: clamp((d.tf.s * dist) / d.d0, 0.1, 5) })
    drawLayers()
  }
  drawOverlay()
  if (d.type !== 'text') drawPanel()
})

$('overlay').addEventListener('pointerup', () => {
  if (!overDrag) return
  const d = overDrag
  overDrag = null
  if (d.type !== 'text') drawTimeline()
  saveSoon()
})

new ResizeObserver(() => {
  drawLayers()
  drawOverlay()
}).observe($('screen'))

// 動画が新しい場所の映像を出せるようになったら、背景などを描き直す
for (const P of [A, B]) {
  P.video.addEventListener('seeked', () => !playing && drawLayers())
  P.video.addEventListener('loadeddata', () => !playing && drawLayers())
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

// ===== スナップ（近くの「くっつく場所」にピタッと合わせる）=====

function snapPoints(skip) {
  const list = [0, totalTime()]
  if (!(drag && drag.type === 'trim')) list.push(now) // 長さを変えてる最中は、再生位置にはくっつけない
  timeline.forEach((c, i) => {
    if (c !== skip) list.push(startOf(i), startOf(i) + lenOf(c))
  })
  for (const it of freeItems()) if (it !== skip) list.push(itemStart(it), itemEnd(it))
  for (const h of highlights) list.push(h.t)
  return list
}

function snap(t, skip) {
  if (!snapOn) return t
  let best = t
  let dist = 8 / zoom // 8ピクセル以内ならくっつく
  for (const p of snapPoints(skip)) {
    if (Math.abs(p - t) < dist) {
      dist = Math.abs(p - t)
      best = p
    }
  }
  return best
}

// 動かすとき：頭かおしりの、近いほうをくっつける
function snapMove(start, len, skip) {
  const a = snap(start, skip)
  const b = snap(start + len, skip) - len
  if (a !== start && (b === start || Math.abs(a - start) <= Math.abs(b - start))) return a
  return b
}

// 選んでいるものを全部やめる
function unpick() {
  picked = null
  pickedText = null
  pickedAudio = null
  pickedJoin = null
}

// 段にのっているものを選ぶ
function pickItem(it) {
  unpick()
  const k = kindOf(it)
  if (k === 'text') pickedText = it.id
  if (k === 'audio') pickedAudio = it.id
  if (k === 'video') picked = it.id
}

$('inner').addEventListener('mousedown', (e) => {
  const markEl = e.target.closest('.tmark')
  const itemEl = e.target.closest('.item')
  const clipEl = e.target.closest('.clip')
  const side = e.target.classList.contains('hand') ? e.target.dataset.side : 'move'

  if (markEl) {
    // つなぎ目のボタン → そのつなぎ目を選んで、トランジションを開く
    unpick()
    pickedJoin = timeline[Number(markEl.dataset.index)].id
    tool = 'trans'
    drawTimeline()
    drawPanel()
    return
  }

  if (itemEl) {
    // ほかの段のもの（テキスト・音・動画）をつかんだ → 選ぶ（はしなら長さ、まん中なら動かす）
    const it = freeItems().find((x) => x.id === Number(itemEl.dataset.id))
    if (!it) return
    pause()
    save()
    pickItem(it)
    drag = { type: 'item', it, side, x0: e.clientX, y0: e.clientY, start: itemStart(it), len: itemLen(it), old: { ...it }, moved: false }
    drawTimeline()
    drawPanel()
    drawOverlay()
    return
  }

  if (clipEl && side !== 'move') {
    // 端っこをつかんだ → 長さを変える
    const i = Number(clipEl.dataset.index)
    const c = timeline[i]
    save()
    pause()
    unpick()
    picked = c.id
    drag = { type: 'trim', i, side, x0: e.clientX, start: c.start, end: c.end }
    drawTimeline()
    drawPanel()
  } else if (clipEl) {
    // クリップをつかんだ → 選ぶ（横に動かしたら並べ替え、ほかの段に動かしたらそこに置く）
    const i = Number(clipEl.dataset.index)
    unpick()
    picked = timeline[i].id
    drag = { type: 'move', i, x0: e.clientX, y0: e.clientY, moved: false, grab: xOnTrack(e) / zoom - startOf(i) }
    drawTimeline()
    drawPanel()
  } else {
    // 何もないところ → 再生位置を動かす（選ぶのはやめる）
    if (e.target.closest('#lanes') || e.target.id === 'inner') {
      unpick()
      drawTimeline()
      drawPanel()
      drawOverlay()
    }
    drag = { type: 'seek' }
    seek(xOnTrack(e) / zoom)
  }
})

// ほかの段のものの長さを変える（move = マウスが動いたぶんの秒数）
function trimItem(d, move) {
  const it = d.it
  const o = d.old
  const k = kindOf(it)
  const end0 = d.start + d.len // つかむ前のおしり
  if (k === 'text') {
    if (d.side === 'right') it.length = Math.max(0.2, snap(end0 + move, it) - it.start)
    if (d.side === 'left') {
      it.start = clamp(snap(d.start + move, it), 0, end0 - 0.2)
      it.length = end0 - it.start
    }
  }
  if (k === 'audio') {
    if (d.side === 'right') it.to = clamp(snap(end0 + move, it) - it.start + it.from, it.from + 0.2, it.length)
    if (d.side === 'left') {
      const shift = clamp(snap(d.start + move, it) - d.start, -o.from, d.len - 0.2)
      it.start = d.start + shift
      it.from = o.from + shift
    }
  }
  if (k === 'video') {
    // 速さを変えてる動画は、その速さのぶん元の動画を多めに動かす
    if (d.side === 'right') {
      it.end = clamp(o.end + move * speedAt(it, 1), it.start + 0.1, it.length)
      const fix = snap(it.at + lenOf(it), it) - (it.at + lenOf(it))
      if (fix) it.end = clamp(it.end + fix * speedAt(it, 1), it.start + 0.1, it.length)
    }
    if (d.side === 'left') {
      const shift = snap(d.start + move, it) - d.start
      it.start = clamp(o.start + shift * speedAt(it, 0), 0, it.end - 0.1)
      it.at = Math.max(0, end0 - lenOf(it)) // おしりはそのまま
    }
  }
}

window.addEventListener('mousemove', (e) => {
  if (!drag) return

  if (drag.type === 'seek') {
    seek(xOnTrack(e) / zoom)
  }

  if (drag.type === 'item') {
    const it = drag.it
    const move = (e.clientX - drag.x0) / zoom
    if (Math.abs(e.clientX - drag.x0) > 3 || Math.abs(e.clientY - drag.y0) > 3) drag.moved = true
    if (!drag.moved) return
    if (drag.side === 'move') {
      setStart(it, Math.max(0, snapMove(drag.start + move, drag.len, it)))
      drag.target = laneTarget(e.clientY)
      drawTimeline()
      const same = drag.target.lane && drag.target.lane.id === it.lane
      if (same) hideGhost()
      else showGhost(drag.target, itemStart(it), drag.len)
    } else {
      trimItem(drag, move)
      drawTimeline()
    }
    if (kindOf(it) === 'video') {
      syncOverlays()
      drawLayers()
    }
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
      // おしりをスナップ
      const end = startOf(drag.i) + lenOf(c)
      const fix = snap(end, c) - end
      if (fix) c.end = clamp(c.end + fix * speedAt(c, 1), c.start + 0.1, c.length)
      now = startOf(drag.i) + lenOf(c) - 0.001
    }
    drawTimeline()
    showFrame()
  }

  if (drag.type === 'move') {
    if (Math.abs(e.clientX - drag.x0) > 5 || Math.abs(e.clientY - drag.y0) > 5) drag.moved = true
    if (!drag.moved) return
    drag.target = laneTarget(e.clientY)
    if (drag.target.lane && drag.target.lane.main) {
      hideGhost()
      showDropLine(dropIndex(xOnTrack(e)))
    } else {
      $('dropLine').classList.add('hidden')
      const c = timeline[drag.i]
      showGhost(drag.target, Math.max(0, snapMove(xOnTrack(e) / zoom - drag.grab, lenOf(c), c)), lenOf(c))
    }
  }
})

// ほかの段のものを、別の段（またはメインの段）に動かす
function moveItemTo(it, target, e) {
  if (target.lane && target.lane.main) {
    if (kindOf(it) === 'video') {
      // メインの段に入れる
      overlays = overlays.filter((x) => x !== it)
      delete it.at
      delete it.lane
      timeline.splice(dropIndex(xOnTrack(e)), 0, it)
      return
    }
    toast('メインの段には動画だけ置けるよ')
    target = { lane: laneOf(it.lane) }
  }
  placeOn(it, target)
}

window.addEventListener('mouseup', (e) => {
  if (!drag) return

  if (drag.type === 'trim') {
    const c = timeline[drag.i]
    if (c.start === drag.start && c.end === drag.end) past.pop() // 変わってなければ記録しない
    changed()
  }

  if (drag.type === 'item') {
    if (!drag.moved) {
      past.pop()
      seek(xOnTrack(e) / zoom) // クリックしただけ → そこに再生位置を移動
    } else {
      if (drag.side === 'move') moveItemTo(drag.it, drag.target || { lane: laneOf(drag.it.lane) }, e)
      changed()
    }
  }

  if (drag.type === 'move' && !drag.moved) {
    seek(xOnTrack(e) / zoom) // クリックしただけ → そこに再生位置を移動
  }

  if (drag.type === 'move' && drag.moved) {
    const target = drag.target
    if (target.lane && target.lane.main) {
      let to = dropIndex(xOnTrack(e))
      if (to !== drag.i && to !== drag.i + 1) {
        save()
        const [c] = timeline.splice(drag.i, 1)
        if (to > drag.i) to--
        timeline.splice(to, 0, c)
        changed()
      }
    } else if (!(target.lane && target.lane.lock)) {
      // メインの段から、ほかの段へ
      save()
      const c = timeline[drag.i]
      const at = Math.max(0, snapMove(xOnTrack(e) / zoom - drag.grab, lenOf(c), c))
      timeline.splice(drag.i, 1)
      c.trans = null
      c.at = at
      overlays.push(c)
      placeOn(c, target)
      changed()
    }
  }

  $('dropLine').classList.add('hidden')
  hideGhost()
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

// タイムラインのどこに落とした？
function dropSpot(e) {
  const target = laneTarget(e.clientY)
  const main = !timeline.length || (target.lane && target.lane.main) // からっぽのときは、どこでもメインの段
  return {
    target: main ? { lane: mainLane() } : target,
    t: Math.max(0, snap(xOnTrack(e) / zoom, null)),
    at: main ? dropIndex(xOnTrack(e)) : null
  }
}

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
  hideGhost()

  const onTimeline = e.target.closest('#timeline')
  const drop = onTimeline ? dropSpot(e) : null
  const files = [...e.dataTransfer.files].map((f) => window.api.pathOf(f))

  if (files.length && document.body.classList.contains('at-home')) {
    newProject().then(() => addFiles(files, true))
    return
  }
  if (files.length) {
    addFiles(files, !!onTimeline, drop)
    return
  }
  const itemId = Number(e.dataTransfer.getData('clipcut/item'))
  const item = library.find((x) => x.id === itemId)
  if (item && onTimeline) putItem(item, drop)
  dragItem = null
})

$('timeline').addEventListener('dragover', (e) => {
  const d = dropSpot(e)
  if (d.at !== null && !(dragItem && dragItem.audio)) {
    hideGhost()
    showDropLine(d.at)
  } else {
    $('dropLine').classList.add('hidden')
    showGhost(d.at !== null ? { newAt: lanes.indexOf(mainLane()) + 1 } : d.target, d.t, dragItem ? dragItem.length : 3)
  }
})
$('timeline').addEventListener('dragleave', (e) => {
  if ($('timeline').contains(e.relatedTarget)) return
  $('dropLine').classList.add('hidden')
  hideGhost()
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
$('zoomIn').onclick = () => zoomTo(zoom * 1.25)
$('zoomOut').onclick = () => zoomTo(zoom / 1.25)
$('scroll').addEventListener('scroll', () => drawHeads())
$('snapBtn').onclick = () => {
  snapOn = !snapOn
  $('snapBtn').classList.toggle('on', snapOn)
  $('snapBtn').title = 'スナップ（ピタッとくっつく）：' + (snapOn ? 'オン' : 'オフ')
}
$('openAudioBtn').onclick = openFiles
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
setupSplits()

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
  if (totalTime() <= 0) return toast('先にタイムラインに素材を入れてね')
  pause()
  $('exportInfo').textContent = `長さ ${fmt(totalTime())}・段 ${lanes.length}個`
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

  const clips = exportClips()
  const options = {
    size: $('sizeSel').value,
    fps: Number($('fpsSel').value),
    blur: allBlur,
    ratio,
    bg,
    total: totalTime(),
    hideVideo: mainLane().hide,
    muteVideo: mainLane().mute,
    audios: audios
      .filter((a) => !laneOf(a.lane).mute)
      .map((a) => ({ path: a.path, from: a.from, to: a.to, start: a.start, volume: a.volume, fadeIn: a.fadeIn, fadeOut: a.fadeOut }))
  }

  $('bar').classList.remove('hidden')
  $('exportMsg').textContent = '文字を準備中…'
  options.layers = await makeLayers(options.size, options.fps)
  $('exportMsg').textContent = ''
  const result = await window.api.exportVideo(clips, options)

  exporting = false
  $('goBtn').disabled = false
  $('goBtn').textContent = '書き出す'
  $('cancelBtn').textContent = '閉じる'

  if (result.ok) {
    $('exportMsg').innerHTML = `<span class="ok-line">${icon('check')}完成！</span><button id="showBtn" class="small" data-icon="folder">Finderで見る</button>`
    fillIcons($('exportMsg'))
    $('showBtn').onclick = () => window.api.showFile(result.path)
  } else if (result.canceled) {
    $('bar').classList.add('hidden')
  } else {
    $('exportMsg').innerHTML = `<span class="ng-line">${icon('alert')}</span>`
    $('exportMsg').querySelector('.ng-line').append(result.message)
    console.log(result.log)
  }
}

// 書き出し（と字幕）に渡すクリップの情報
function clipInfo(c) {
  const keys = ['path', 'start', 'end', 'ratio', 'speed', 'speedCurve', 'volume', 'volumeCurve', 'blur', 'tf', 'keys', 'effect', 'filter', 'grain', 'fadeIn', 'fadeOut']
  const info = {}
  for (const k of keys) info[k] = c[k]
  return info
}

function exportClips() {
  return timeline.map((c, i) => ({ ...clipInfo(c), td: transDur(i), ttype: c.trans ? c.trans.type : 'none' }))
}

// メイン以外の段のもの（テキスト・動画）を、奥から手前の順に並べる
async function makeLayers(size, fps) {
  await window.api.clearTextLayers()
  const total = totalTime()
  const list = []
  let n = 0
  for (const l of layerOrder()) {
    if (l.hide) continue
    const items = freeItems()
      .filter((it) => it.lane === l.id && kindOf(it) !== 'audio' && itemStart(it) < total)
      .sort((a, b) => itemStart(a) - itemStart(b))
    for (const it of items) {
      if (kindOf(it) === 'text') list.push({ type: 'text', list: await makeTextLayer(it, n++, size, fps), start: it.start })
      else list.push({ type: 'video', clip: { ...clipInfo(it), at: it.at }, sound: !l.mute })
    }
  }
  return list
}

// テキストを書き出し用の画像にする
// 動いているところは1コマずつ、止まっているところは1枚にまとめる
async function makeTextLayer(item, n, size, fps) {
  const { W, H } = canvasSize(ratio, size)
  const total = totalTime()
  const canvas = document.createElement('canvas')
  canvas.width = W
  canvas.height = H
  const ctx = canvas.getContext('2d')
  const step = 1 / fps
  {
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
    return window.api.saveTextLayer(n, frames)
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

// ===== ハイライト（音が大きくなったところ）=====

async function findHighlights() {
  if (!timeline.length) return toast('先にタイムラインにクリップを入れてね')
  $('hlBtn').disabled = true
  $('hlMsg').textContent = '音を調べてるよ…（長い動画は少し時間がかかるよ）'

  // タイムライン上の時間と、音の大きさのリストを作る
  const points = []
  for (let i = 0; i < timeline.length; i++) {
    const c = timeline[i]
    const L = await window.api.loudness(c.path)
    if (!L) continue
    const s0 = startOf(i)
    for (let k = Math.ceil(c.start / L.step); k * L.step < c.end && k < L.db.length; k++) {
      const u = (k * L.step - c.start) / (c.end - c.start)
      points.push({ t: s0 + uToTime(c, u), db: L.db[k] })
    }
  }
  $('hlBtn').disabled = false
  if (!points.length) {
    $('hlMsg').textContent = '音が見つからなかったよ'
    return
  }

  // ふだんの大きさ（平均）と、ばらつき
  const loud = points.filter((p) => p.db > -80)
  const mean = loud.reduce((s, p) => s + p.db, 0) / (loud.length || 1)
  const std = Math.sqrt(loud.reduce((s, p) => s + (p.db - mean) ** 2, 0) / (loud.length || 1))
  const sens = Number($('hlSens').value)
  const line = mean + (2.5 - sens / 50) * std // 感度が高いほど、低い音でも見つける

  // こえたところを、2秒以内ならひとまとめにして、一番大きいところに ★
  const found = []
  let group = null
  for (const p of points.sort((a, b) => a.t - b.t)) {
    if (p.db < line) continue
    if (group && p.t - group.end < 2) {
      group.end = p.t
      if (p.db > group.db) Object.assign(group, { t: p.t, db: p.db })
    } else {
      if (group) found.push(group)
      group = { t: p.t, db: p.db, end: p.t }
    }
  }
  if (group) found.push(group)
  const top = Math.max(...found.map((g) => g.db), line + 1)
  highlights = found
    .sort((a, b) => b.db - a.db)
    .slice(0, 30)
    .map((g) => ({ t: g.t, level: clamp((g.db - line) / (top - line), 0.1, 1) }))
    .sort((a, b) => a.t - b.t)
  $('hlMsg').textContent = highlights.length ? `${highlights.length}個見つかったよ。星の印を押すとそこに飛ぶよ` : '見つからなかった…感度を上げてみてね'
  drawTimeline()
  drawHlList()
  saveSoon()
}

function drawHlList() {
  const box = $('hlList')
  box.innerHTML = ''
  for (const h of highlights) {
    const row = document.createElement('div')
    row.className = 'hl-row'
    row.innerHTML = `<b class="hl-star">${icon('star', 14)}</b><span>${fmt(h.t)}</span><span class="lv"><i style="width:${Math.round(h.level * 100)}%"></i></span>`
    row.onclick = () => seek(Math.max(0, h.t - 1)) // 1秒前から見る
    box.appendChild(row)
  }
}

$('hlBtn').onclick = findHighlights
$('hlSens').oninput = () => ($('hlSensText').textContent = $('hlSens').value)

// ===== 自動字幕 =====

const CAPTION_STYLE = {
  size: 60, y: 0.88, color: '#ffffff', stroke: 6, strokeColor: '#000000', glow: '', bg: '',
  bold: true, font: 'ゴシック', inAnim: 'none', outAnim: 'none', loopAnim: 'none'
}

async function makeCaptions() {
  if (!timeline.length) return toast('先にタイムラインにクリップを入れてね')
  pause()
  $('capBtn').disabled = true
  $('capBar').classList.remove('hidden')
  $('capFill').style.width = '0%'
  $('capMsg').textContent = '準備中…'

  const r = await window.api.makeCaptions({ clips: exportClips(), lang: $('capLang').value, model: $('capModel').value })
  $('capBtn').disabled = false
  $('capBar').classList.add('hidden')
  if (!r.ok) {
    $('capMsg').textContent = 'うまくいかなかった：' + r.message
    if (r.log) console.log(r.log)
    return
  }

  // 前に自動で作った字幕は消して、作り直す
  save()
  texts = texts.filter((t) => !t.sub)
  cleanLanes()
  const lane = newLane(lanes.indexOf(mainLane())).id // 字幕はメインのすぐ上の段にまとめる
  for (const seg of r.segments) {
    const item = newText(nextId++, seg.from)
    Object.assign(item, CAPTION_STYLE, { text: seg.text, length: Math.max(0.4, seg.to - seg.from), sub: true, lane })
    texts.push(item)
  }
  changed()
  $('capMsg').textContent = `${r.segments.length}個の字幕を作ったよ。文字はテキストと同じように直せるよ`
}

window.api.onCaptionProgress((p) => {
  $('capFill').style.width = p.percent + '%'
  if (p.stage === 'download') $('capMsg').textContent = `聞き取り用のデータをダウンロード中 ${mb(p.got)} / ${mb(p.total)}MB（はじめてだけ）`
  if (p.stage === 'audio') $('capMsg').textContent = '音を取り出してるよ…'
  if (p.stage === 'listen') $('capMsg').textContent = `聞き取ってるよ… ${p.percent}%`
})

$('capBtn').onclick = makeCaptions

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
  if (!r) return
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
  if ($('spUpdate')) $('spUpdate').disabled = true
  const r = await window.api.doUpdate()
  if (r.ok) {
    $('updateText').textContent = '再起動するよ…'
    $('aboutStatus').textContent = '再起動するよ…'
    if ($('spText')) $('spText').textContent = '再起動するよ…'
  } else {
    // 起動画面で失敗したら、もう一回か、そのまま入るかを選べるように
    if ($('spText')) {
      $('spText').textContent = r.message + '　もう一回ためしてね'
      $('spUpdate').disabled = false
      $('spUpdate').textContent = 'もう一回'
      $('spSkip').classList.remove('hidden')
    }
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
  if ($('spText')) {
    $('spText').textContent = text
    $('splash').classList.add('loading')
    $('spFill').style.width = (total ? (got / total) * 100 : 0) + '%'
  }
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

// 別ウィンドウに出したパネルの場所は、本体から消して、ほかのパネルを広げる
// （別ウィンドウを閉じると、自動で元の場所にもどる）
function fitPanels() {
  $('main').classList.toggle('no-tools', !!popups.tools)
  $('main').classList.toggle('no-stage', !!popups.preview)
  $('editor').classList.toggle('both-out', !!popups.tools && !!popups.preview)
  drawTimeline()
}

// プレビューを出し入れしたとき（プレーヤーのパネルごと引っ越す）
function previewMoved() {
  const out = !!popups.preview
  fitPanels()
  $('popPreview').innerHTML = icon(out ? 'popIn' : 'popOut')
  $('popPreview').title = out ? 'メインの画面に戻す' : 'プレビューを別ウィンドウに出す'
  if (out) new popups.preview.ResizeObserver(() => drawOverlay()).observe($('screen'))
  // 引っ越すと動画が止まるので、再生中ならもう一回再生
  if (playing) {
    if (main.on) main.video.play()
    if (back.on) back.video.play()
    syncOverlays()
  }
  setTimeout(drawOverlay, 50)
}

// 道具を出し入れしたとき
function toolsMoved() {
  fitPanels()
  $('popTools').classList.toggle('on', !!popups.tools)
  $('popTools').innerHTML = icon(popups.tools ? 'popIn' : 'popOut')
  drawPanel()
}

$('popPreview').onclick = () => (popups.preview ? popIn('preview') : popOut('preview', $('stage'), previewMoved))
$('fullBtn').onclick = () => $('popPreview').onclick()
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
    library: library.map((x) => ({ path: x.path, name: x.name, length: x.length, width: x.width, height: x.height, audio: x.audio })),
    timeline: timeline.map((c) => {
      const { id, url, ...rest } = c // id と url は保存しなくていい
      return rest
    }),
    texts: texts.map((t) => {
      const { box, ...rest } = t // box は保存しなくていい
      return rest
    }),
    audios: audios.map((a) => {
      const { id, ...rest } = a
      return rest
    }),
    overlays: overlays.map((c) => {
      const { id, url, ...rest } = c
      return rest
    }),
    lanes,
    ratio,
    bg,
    highlights,
    zoom,
    blur: allBlur,
    size: $('sizeSel').value,
    fps: $('fpsSel').value
  }
}

// 「自動保存済: 16:40:47」
function showSaved(time) {
  const d = new Date(time || Date.now())
  const two = (n) => String(n).padStart(2, '0')
  $('saveText').textContent = `自動保存済: ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`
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
  showSaved(project.updatedAt)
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
  audios = (p.audios || []).map((a) => ({ ...a, id: nextId++ }))
  overlays = (p.overlays || []).map((c) => ({ ...c, id: nextId++, url: window.api.toUrl(c.path) }))
  loadLanes(p)
  // つなぎ目の「前のクリップ」を新しいidにつけ直す
  timeline.forEach((c, i) => {
    if (c.trans && i > 0) c.trans.prev = timeline[i - 1].id
  })
  pickedJoin = null
  ratio = p.ratio || '16:9'
  bg = p.bg || { type: 'black', color: '#000000' }
  highlights = p.highlights || []
  pickedText = null
  pickedAudio = null
  applyRatio()
  tool = 'media'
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
  showSaved(p.updatedAt)

  document.body.classList.remove('at-home')
  drawLibrary()
  drawTimeline()
  drawPanel()
  seek(0)

  const missing = await window.api.missingFiles(library.map((x) => x.path))
  if (missing.length) toast(`見つからない動画が${missing.length}個あるよ（移動か削除されたかも）`)
}

// 段を読み込む（段のidは新しく付け直す。段がない古いプロジェクトは、ここで作る）
function loadLanes(p) {
  if (p.lanes) {
    const newId = {}
    lanes = p.lanes.map((l) => {
      const id = l.main ? 0 : nextId++
      newId[l.id] = id
      return { ...l, id }
    })
    for (const it of freeItems()) it.lane = newId[it.lane]
    fixLanes()
    return
  }
  // 古いプロジェクト：テキストはメインの上、音は下に並べる（前の「ロック・表示・音」もそのまま）
  const old = p.tracks || {}
  lanes = [{ id: 0, main: true, lock: false, hide: false, mute: false, ...(old.video || {}) }]
  for (const it of [...texts, ...audios]) it.lane = null
  fixLanes()
  for (const l of lanes) {
    if (l.main) continue
    const kind = kindOf(freeItems().find((it) => it.lane === l.id))
    Object.assign(l, (kind === 'text' ? old.text : old.audio) || {})
  }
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
        <button class="small ren" title="名前を変える">${icon('edit', 15)}</button>
        <button class="small del" title="削除">${icon('trash', 15)}</button>
      </div>`

    if (first) {
      const v = document.createElement('video')
      v.muted = true
      v.preload = 'metadata'
      v.src = window.api.toUrl(first.path) + '#t=' + ((first.start || 0) + 1)
      el.querySelector('.thumb').appendChild(v)
    } else {
      el.querySelector('.thumb').innerHTML = `<div class="no-thumb">${icon('gamepad', 34)}</div>`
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

fillIcons()
$('playBtn').innerHTML = icon('play')

setupPanel()

window.api.getVersion().then((v) => {
  myVersion = v
  $('version').textContent = 'v' + v
})
drawHome()
startUp()

// 起動画面：読み込みながらアップデートを確認。あったら中に入らずにボタンを出す
async function startUp() {
  const wait = (ms) => new Promise((ok) => setTimeout(ok, ms))
  $('spText').textContent = 'アップデートを確認中…'
  const late = wait(8000).then(() => ({ hasNew: false }))
  // 最低1.5秒は見せる（チラッと消えないように）
  await Promise.all([Promise.race([checkUpdate(false), late]), wait(1500)])
  if (!update) return hideSplash()
  $('splash').classList.add('has-new')
  $('spText').textContent = `新しいバージョン v${update.version} があるよ（${mb(update.size)}MB${update.small ? '・すぐ終わるよ' : ''}）`
  $('spUpdate').classList.remove('hidden')
}
$('spUpdate').onclick = startUpdate
$('spSkip').onclick = hideSplash
