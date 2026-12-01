// ===== 段（トラック）=====
// タイムラインの段は上から順に並んでいる。
// メインの段（main: true）は動画をすきまなく並べる段（トランジションもここ）。
// それ以外の段には、テキスト・音・動画を何でも、好きな時間に置ける。
// 映像の重なりは、メインがいちばん下で、そのほかは「上の段ほど手前」。

let lanes = [{ id: 0, main: true, lock: false, hide: false, mute: false }]
let overlays = [] // メイン以外の段に置いた動画（クリップと同じ形 + at = 置いた時間, lane = 段のid）

function mainLane() {
  return lanes.find((l) => l.main)
}

function laneOf(id) {
  return lanes.find((l) => l.id === id) || null
}

// メイン以外の段にのっているもの全部
function freeItems() {
  return [...texts, ...audios, ...overlays]
}

function kindOf(it) {
  if (texts.includes(it)) return 'text'
  if (audios.includes(it)) return 'audio'
  return 'video'
}

// 置いてある時間と長さ（種類によって入っている名前がちがうので、ここでそろえる）
function itemStart(it) {
  return kindOf(it) === 'video' ? it.at : it.start
}
function itemLen(it) {
  const k = kindOf(it)
  if (k === 'text') return it.length
  if (k === 'audio') return it.to - it.from
  return lenOf(it)
}
function itemEnd(it) {
  return itemStart(it) + itemLen(it)
}
function setStart(it, t) {
  if (kindOf(it) === 'video') it.at = t
  else it.start = t
}

// その段の、その時間があいてる？
function laneFree(id, start, end, skip) {
  return !freeItems().some((it) => it !== skip && it.lane === id && itemStart(it) < end - 0.001 && itemEnd(it) > start + 0.001)
}

function newLane(index) {
  const l = { id: nextId++, lock: false, hide: false, mute: false }
  lanes.splice(clamp(index, 0, lanes.length), 0, l)
  return l
}

// あいてる段をさがす（なければ作る）。up = メインより上、down = メインより下
function pickLane(start, end, side, skip) {
  const m = lanes.indexOf(mainLane())
  if (side === 'up') {
    for (let i = m - 1; i >= 0; i--) if (!lanes[i].lock && laneFree(lanes[i].id, start, end, skip)) return lanes[i].id
    return newLane(m).id
  }
  for (let i = m + 1; i < lanes.length; i++) if (!lanes[i].lock && laneFree(lanes[i].id, start, end, skip)) return lanes[i].id
  return newLane(lanes.length).id
}

// どこに置くか決める（target は laneTarget() の答え）
function placeOn(it, target) {
  const s = itemStart(it)
  const e = itemEnd(it)
  if (target && target.newAt !== undefined) {
    it.lane = newLane(target.newAt).id
  } else if (target && target.lane && !target.lane.main && !target.lane.lock) {
    // 重なっちゃうなら、その段のすぐ上に新しい段を作る
    it.lane = laneFree(target.lane.id, s, e, it) ? target.lane.id : newLane(lanes.indexOf(target.lane)).id
  } else {
    it.lane = pickLane(s, e, kindOf(it) === 'audio' ? 'down' : 'up', it)
  }
}

// からっぽの段を消す
function cleanLanes() {
  lanes = lanes.filter((l) => l.main || freeItems().some((it) => it.lane === l.id))
}

// 段の名前がない古いデータを直す
function fixLanes() {
  if (!lanes.some((l) => l.main)) lanes.unshift({ id: 0, main: true, lock: false, hide: false, mute: false })
  for (const it of [...texts, ...overlays, ...audios]) {
    if (!laneOf(it.lane) || laneOf(it.lane).main) {
      it.lane = null
      placeOn(it, null)
    }
  }
  cleanLanes()
}

// 映像の重なりの順番（いちばん奥 → 手前）。メインは別で、いつもいちばん奥
function layerOrder() {
  return [...lanes].reverse().filter((l) => !l.main)
}

// 段ごとの重なりの高さ（z-index）
function laneZ(id) {
  return 10 + layerOrder().findIndex((l) => l.id === id) * 2
}

// ===== マウスの高さ → どの段？ =====
// { lane } … その段の上 / { newAt: n } … 段と段のすきま（n番目に新しい段を作る）
function laneTarget(y) {
  const rows = [...$('lanes').children]
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i].getBoundingClientRect()
    const edge = lanes[i].main ? 0 : 5 // 段のふちの近くも「すきま」あつかい
    if (y < r.top + edge) return { newAt: i }
    if (y <= r.bottom - edge || i === rows.length - 1 && y <= r.bottom) return { lane: lanes[i] }
  }
  return { newAt: rows.length }
}

// ドラッグ中の「ここに置くよ」の影
function showGhost(target, start, len) {
  const ghost = $('ghost')
  const line = $('laneLine')
  const rows = [...$('lanes').children]
  ghost.style.left = start * zoom + 'px'
  ghost.style.width = Math.max(len * zoom, 8) + 'px'
  if (target.newAt !== undefined) {
    const above = rows[target.newAt - 1]
    const below = rows[target.newAt]
    const y = above && below ? (above.offsetTop + above.offsetHeight + below.offsetTop) / 2 : above ? above.offsetTop + above.offsetHeight + 6 : below.offsetTop - 6
    line.style.top = y + 'px'
    line.classList.remove('hidden')
    ghost.style.top = y - 9 + 'px'
    ghost.style.height = '18px'
  } else {
    const row = rows[lanes.indexOf(target.lane)]
    line.classList.add('hidden')
    ghost.style.top = row.offsetTop + 'px'
    ghost.style.height = row.offsetHeight + 'px'
  }
  ghost.classList.toggle('ng', !!(target.lane && target.lane.lock))
  ghost.classList.remove('hidden')
}

function hideGhost() {
  $('ghost').classList.add('hidden')
  $('laneLine').classList.add('hidden')
}

// ===== プレビュー：メイン以外の段の動画 =====

let ovPlayers = {} // 動画ごとのプレイヤー { layer, video, media, clip, on, over, cid, gid }

function ovPlayer(c) {
  let P = ovPlayers[c.id]
  if (P) return P
  const layer = $('frame').ownerDocument.createElement('div') // プレビューが別ウィンドウでも大丈夫なように
  layer.className = 'layer over'
  layer.innerHTML = '<video></video><div class="fx-flash"></div><div class="fx-vig"></div><div class="fx-grain"></div><div class="fx-fade"></div>'
  $('frame').insertBefore(layer, $('overlay'))
  // 色フィルター・グリッチ用の SVG フィルターを、この動画用にコピー
  const svg = $('colorA').parentNode
  for (const name of ['color', 'glitch']) {
    const f = $(name + 'A').cloneNode(true)
    f.id = name + '_' + c.id
    svg.appendChild(f)
  }
  P = { layer, video: layer.querySelector('video'), media: { url: '', offset: 0 }, clip: c, on: false, over: true, cid: 'color_' + c.id, gid: 'glitch_' + c.id }
  const redraw = () => {
    if (playing) return
    drawLayers()
    drawOverlay() // 選んでる枠も、映ったらすぐ出す
  }
  P.video.addEventListener('seeked', redraw)
  P.video.addEventListener('loadeddata', redraw)
  ovPlayers[c.id] = P
  return P
}

// 今の時間に合わせて、段の動画を出したり止めたりする
function syncOverlays() {
  for (const c of overlays) {
    const P = ovPlayer(c)
    P.clip = c
    const lane = laneOf(c.lane)
    const inside = now - c.at
    P.on = !!lane && !lane.hide && inside >= 0 && inside < lenOf(c)
    if (!P.on) {
      if (!P.video.paused) P.video.pause()
      continue
    }
    const m = mediaOf(c)
    if (P.video.dataset.path !== m.url) {
      loadInto(P, m).then(syncOverlays) // 読み込めたら、もう一回合わせる
      continue
    }
    P.media = m
    if (P.video.readyState < 1) continue
    const want = sourceTime(c, inside) - m.offset
    const gap = Math.abs(P.video.currentTime - want)
    if (playing ? gap > 0.25 : gap > 0.001) P.video.currentTime = want
    const u = timeToU(c, inside)
    P.video.playbackRate = clamp(speedAt(c, u), 0.0625, 16)
    P.video.volume = lane.mute ? 0 : clamp(volumeAt(c, u), 0, 1)
    if (playing && P.video.paused) P.video.play().catch(() => {})
    if (!playing && !P.video.paused) P.video.pause()
  }
  // 消した動画のプレイヤーは片付ける
  for (const id of Object.keys(ovPlayers)) {
    if (overlays.some((c) => String(c.id) === id)) continue
    const P = ovPlayers[id]
    P.video.pause()
    P.video.removeAttribute('src')
    P.layer.remove()
    for (const name of ['color', 'glitch']) {
      const f = $(name + '_' + id)
      if (f) f.remove()
    }
    delete ovPlayers[id]
  }
}

// 段の動画の見た目（重なりの順番・位置・エフェクト）
function drawOverPlayers(FW, FH) {
  for (const c of overlays) {
    const P = ovPlayers[c.id]
    if (!P) continue
    P.layer.style.display = P.on ? '' : 'none'
    P.layer.style.zIndex = laneZ(c.lane)
    if (P.on) styleLayer(P, now - c.at, FW, FH)
  }
}

// テキストを描くキャンバス（段ごとに1枚。重なりの順番を守るため）
function laneCanvases(W, H) {
  const frame = $('frame')
  const ctxs = {}
  for (const l of lanes) {
    if (l.main) continue
    let cv = frame.querySelector(`canvas[data-lane="${l.id}"]`)
    if (!cv) {
      cv = frame.ownerDocument.createElement('canvas')
      cv.className = 'lane-text'
      cv.dataset.lane = l.id
      frame.insertBefore(cv, $('overlay'))
    }
    if (cv.width !== W || cv.height !== H) {
      cv.width = W
      cv.height = H
    }
    cv.style.zIndex = laneZ(l.id) + 1
    const ctx = cv.getContext('2d')
    ctx.clearRect(0, 0, W, H)
    ctxs[l.id] = ctx
  }
  // なくなった段のキャンバスは消す
  frame.querySelectorAll('canvas.lane-text').forEach((cv) => {
    if (!laneOf(Number(cv.dataset.lane))) cv.remove()
  })
  return ctxs
}
