// ===== 別ウィンドウ（プレビュー・道具）=====
// 画面の部品をそのまま新しいウィンドウに引っ越しさせる。
// 部品は同じものなので、再生位置や選んでいるものは何もしなくても同じになる。

let popups = {} // 開いている別ウィンドウ（'preview' / 'tools'）

// idで部品をさがす（別ウィンドウに引っ越した部品も見つける）
function $(id) {
  let el = document.getElementById(id)
  if (el) return el
  for (const w of Object.values(popups)) {
    el = w.document.getElementById(id)
    if (el) return el
  }
  return null
}

// まとめてさがす（別ウィンドウの中もふくめて）
function $$(selector) {
  const list = [...document.querySelectorAll(selector)]
  for (const w of Object.values(popups)) list.push(...w.document.querySelectorAll(selector))
  return list
}

// その部品を今さわってる？
function isFocused(el) {
  return el.ownerDocument.activeElement === el
}

// 部品を別ウィンドウに出す
function popOut(name, el, onMove) {
  if (popups[name]) return popups[name].focus()

  const home = { parent: el.parentNode, next: el.nextSibling } // 元の場所をおぼえておく
  const win = window.open('', name)
  const doc = win.document
  doc.title = name === 'preview' ? 'ClipCut プレビュー' : 'ClipCut 道具'

  // 見た目（CSS）をコピー
  const style = doc.createElement('style')
  style.textContent = [...document.styleSheets].map((s) => [...s.cssRules].map((r) => r.cssText).join('\n')).join('\n')
  doc.head.appendChild(style)
  doc.body.className = 'popup popup-' + name

  doc.body.appendChild(doc.adoptNode(el))
  popups[name] = win

  // キーボード（スペースで再生など）は別ウィンドウでも使えるように
  doc.addEventListener('keydown', onKey)
  doc.addEventListener('mouseup', blurButton)

  // ウィンドウを閉じたら、元の場所にもどす
  const back = () => {
    if (popups[name] !== win) return
    delete popups[name]
    home.parent.insertBefore(document.adoptNode(el), home.next)
    onMove()
  }
  win.addEventListener('pagehide', back)
  win.addEventListener('beforeunload', back)

  onMove()
  return win
}

function popIn(name) {
  if (popups[name]) popups[name].close()
}
