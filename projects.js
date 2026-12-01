// ===== プロジェクトの保存担当 =====
// ムービー/ClipCut/プロジェクト名/project.json に保存する

const { app, shell } = require('electron')
const fs = require('fs')
const path = require('path')

const known = {} // id → フォルダの場所（毎回さがさなくていいように覚えておく）

// 保存フォルダ（ムービー/ClipCut）
function home() {
  const folder = process.env.CLIPCUT_HOME || path.join(app.getPath('videos'), 'ClipCut')
  fs.mkdirSync(folder, { recursive: true })
  return folder
}

// フォルダ名に使えない文字を消す
function safeName(name) {
  return String(name).replace(/[\/\\:*?"<>|]/g, '_').trim().slice(0, 80) || 'プロジェクト'
}

// かぶらないフォルダ名を探す（「名前」「名前 2」「名前 3」…）
function freeFolder(name) {
  let folder = path.join(home(), name)
  let n = 2
  while (fs.existsSync(folder)) folder = path.join(home(), `${name} ${n++}`)
  return folder
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

// 全部のプロジェクトを読む
function list() {
  moveOldProjects()
  const result = []
  for (const name of fs.readdirSync(home())) {
    const folder = path.join(home(), name)
    const data = readJson(path.join(folder, 'project.json'))
    if (!data || !data.id) continue
    known[data.id] = folder
    result.push(data)
  }
  return result.sort((a, b) => b.updatedAt - a.updatedAt) // 新しい順
}

function findFolder(id) {
  if (known[id] && fs.existsSync(known[id])) return known[id]
  list()
  return known[id] || null
}

function save(data) {
  const want = safeName(data.name)
  let folder = findFolder(data.id)

  if (!folder) {
    // 新しいプロジェクト → フォルダを作る
    folder = freeFolder(want)
    fs.mkdirSync(folder, { recursive: true })
  } else {
    // 名前が変わった → フォルダの名前も変える（「名前 2」みたいなのはそのまま）
    const now = path.basename(folder)
    if (now !== want && !now.startsWith(want + ' ')) {
      const next = freeFolder(want)
      fs.renameSync(folder, next)
      folder = next
    }
  }
  known[data.id] = folder

  const file = path.join(folder, 'project.json')
  fs.writeFileSync(file + '.tmp', JSON.stringify(data, null, 1))
  fs.renameSync(file + '.tmp', file) // 書き込み途中で壊れないように
}

// 削除：フォルダごとゴミ箱へ
async function remove(id) {
  const folder = findFolder(id)
  if (!folder) return
  await shell.trashItem(folder)
  delete known[id]
}

function openHome() {
  return shell.openPath(home())
}

// 前のバージョンの保存場所にあったプロジェクトを引っ越す
let moved = false
function moveOldProjects() {
  if (moved) return
  moved = true
  try {
    const old = path.join(app.getPath('userData'), 'projects')
    if (!fs.existsSync(old)) return
    for (const name of fs.readdirSync(old)) {
      const data = readJson(path.join(old, name))
      if (data && data.id) save(data)
    }
    fs.renameSync(old, old + '-moved')
  } catch {}
}

module.exports = { list, save, remove, openHome }
