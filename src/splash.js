// ===== 起動画面：水色のぶよぶよ粒子 =====
// 丸をたくさん描いて、SVGのフィルター（ぼかし→くっきり）でくっつけてぶよぶよに見せる

const goo = document.getElementById('goo')
const gctx = goo.getContext('2d')
const COLORS = ['#1fd1e6', '#5ee7f5', '#13b3cc', '#8ff3ff']
let dots = []
let gooOn = true

function makeDots() {
  dots = []
  for (let i = 0; i < 34; i++) {
    const big = i < 10
    dots.push({
      a: Math.random() * Math.PI * 2, // 回る角度
      r: big ? 20 + Math.random() * 60 : 90 + Math.random() * 170, // 真ん中からの距離
      sp: (Math.random() < 0.5 ? -1 : 1) * (0.15 + Math.random() * 0.45), // 回る速さ
      size: big ? 34 + Math.random() * 30 : 8 + Math.random() * 22,
      wob: Math.random() * 10, // ゆれ方
      color: COLORS[i % COLORS.length]
    })
  }
}

function sizeGoo() {
  goo.width = innerWidth
  goo.height = innerHeight
}

function drawGoo(now) {
  if (!gooOn) return
  const t = now / 1000
  gctx.clearRect(0, 0, goo.width, goo.height)
  const cx = goo.width / 2
  const cy = goo.height / 2 - 30
  const k = Math.min(goo.width, goo.height) / 800 // 画面が大きいとぶよぶよも大きく
  for (const d of dots) {
    // ふわっと近づいたり離れたりしながら回る
    const r = d.r * (0.75 + 0.3 * Math.sin(t * 0.8 + d.wob))
    const a = d.a + t * d.sp
    const x = cx + Math.cos(a) * r * 1.5 * k
    const y = cy + Math.sin(a) * r * 0.8 * k
    const s = k * d.size * (0.85 + 0.2 * Math.sin(t * 1.7 + d.wob * 2))
    gctx.fillStyle = d.color
    gctx.beginPath()
    gctx.arc(x, y, s, 0, Math.PI * 2)
    gctx.fill()
  }
  requestAnimationFrame(drawGoo)
}

// 起動画面を消す（ふわっと消える）
function hideSplash() {
  const sp = document.getElementById('splash')
  sp.classList.add('out')
  setTimeout(() => {
    gooOn = false
    sp.remove()
  }, 600)
}

makeDots()
sizeGoo()
addEventListener('resize', sizeGoo)
requestAnimationFrame(drawGoo)
