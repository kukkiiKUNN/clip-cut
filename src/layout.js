// ===== パネルの大きさ =====
// パネルのあいだの線をドラッグすると、左・右・下（タイムライン）の大きさが変わる
// 決めた大きさはおぼえておいて、次に開いたときも同じにする

const SIZE0 = { left: 0.3, right: 0.24, timeline: 0.36 } // はじめの大きさ（画面に対する割合）
let sizes = { ...SIZE0 }
try {
  sizes = { ...SIZE0, ...JSON.parse(localStorage.getItem('clipcut-layout') || '{}') }
} catch {}

// 今の割合を画面に当てはめる（せまくなりすぎないように）
function applySizes() {
  const ed = document.getElementById('editor')
  const W = innerWidth
  const H = innerHeight - 48
  const left = clamp(sizes.left * W, 240, W - 600)
  const right = clamp(sizes.right * W, 240, W - left - 360)
  const tl = clamp(sizes.timeline * H, 150, H - 260)
  ed.style.setProperty('--lw', left + 'px')
  ed.style.setProperty('--rw', right + 'px')
  ed.style.setProperty('--th', tl + 'px')
}

function setupSplits() {
  for (const bar of document.querySelectorAll('.split')) {
    bar.addEventListener('pointerdown', (e) => {
      e.preventDefault()
      bar.classList.add('on')
      document.body.classList.add('resizing')
      document.body.style.cursor = getComputedStyle(bar).cursor
      const which = bar.dataset.split
      const x0 = e.clientX
      const y0 = e.clientY
      const start = sizes[which]
      const move = (ev) => {
        const W = innerWidth
        const H = innerHeight - 48
        if (which === 'left') sizes.left = clamp(start + (ev.clientX - x0) / W, 0.12, 0.6)
        if (which === 'right') sizes.right = clamp(start - (ev.clientX - x0) / W, 0.12, 0.5)
        if (which === 'timeline') sizes.timeline = clamp(start - (ev.clientY - y0) / H, 0.15, 0.8)
        applySizes()
        drawTimeline()
      }
      const up = () => {
        bar.classList.remove('on')
        document.body.classList.remove('resizing')
        document.body.style.cursor = ''
        removeEventListener('pointermove', move)
        removeEventListener('pointerup', up)
        localStorage.setItem('clipcut-layout', JSON.stringify(sizes))
      }
      addEventListener('pointermove', move)
      addEventListener('pointerup', up)
    })
    // ダブルクリックで、はじめの大きさに戻す
    bar.addEventListener('dblclick', () => {
      sizes[bar.dataset.split] = SIZE0[bar.dataset.split]
      localStorage.setItem('clipcut-layout', JSON.stringify(sizes))
      applySizes()
      drawTimeline()
    })
  }
  addEventListener('resize', applySizes)
  applySizes()
}

// 時間 → 「00:00:05:12」（時:分:秒:コマ）
function tc(t, fps = 30) {
  t = Math.max(0, t)
  const f = Math.floor((t % 1) * fps + 1e-6)
  const s = Math.floor(t)
  const two = (n) => String(n).padStart(2, '0')
  return `${two(Math.floor(s / 3600))}:${two(Math.floor(s / 60) % 60)}:${two(s % 60)}:${two(f)}`
}
