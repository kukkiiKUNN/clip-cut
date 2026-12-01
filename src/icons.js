// ===== アイコン =====
// 絵文字は使わずに、ぜんぶ同じ太さの線で描いたアイコンにする（24×24）
// HTML では <button data-icon="undo"> のように書くと、はじめに自動で入る

const ICONS = {
  // 編集
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
  redo: '<path d="m15 14 5-5-5-5"/><path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13"/>',
  split: '<circle cx="6" cy="6" r="2.6"/><circle cx="6" cy="18" r="2.6"/><path d="M20 4 8.1 15.9M14.5 14.5 20 20M8.1 8.1 12 12"/>',
  trash: '<path d="M4 7h16M9 7V4.5h6V7M6 7l1 13h10l1-13M10 11v5.5M14 11v5.5"/>',
  magnet: '<path d="M5 4h4v7a3 3 0 0 0 6 0V4h4v7a7 7 0 0 1-14 0z"/><path d="M5 8h4M15 8h4"/>',
  minus: '<path d="M5 12h14"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  fit: '<path d="M3 12h18M7 8l-4 4 4 4M17 8l4 4-4 4"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13.5 6.5 4 4"/>',

  // 再生
  play: '<path class="fill" d="M8 5.5v13a1 1 0 0 0 1.5.9l10.4-6.5a1 1 0 0 0 0-1.8L9.5 4.6A1 1 0 0 0 8 5.5z"/>',
  pause: '<rect class="fill" x="6.5" y="5" width="4" height="14" rx="1"/><rect class="fill" x="13.5" y="5" width="4" height="14" rx="1"/>',
  prev: '<path d="m15 6-6 6 6 6"/>',
  next: '<path d="m9 6 6 6-6 6"/>',

  // 段（トラック）
  lock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  unlock: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.6-1.7"/>',
  eye: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="2.8"/>',
  eyeOff: '<path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><path d="M4 4l16 16"/>',
  sound: '<path d="M4 10v4h4l5 4V6l-5 4z"/><path d="M16.5 9a4 4 0 0 1 0 6M19 6.5a7.5 7.5 0 0 1 0 11"/>',
  mute: '<path d="M4 10v4h4l5 4V6l-5 4z"/><path d="m16 10 5 5M21 10l-5 5"/>',
  video: '<rect x="3" y="5" width="18" height="14" rx="2"/><path class="fill" d="M10 9.5v5l4-2.5z"/>',
  layers: '<path d="M12 4 3 8.5l9 4.5 9-4.5z"/><path d="m3 12.5 9 4.5 9-4.5M3 16.5 12 21l9-4.5"/>',
  film: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 9h4M3 15h4M17 9h4M17 15h4"/>',
  share: '<path d="M12 15V3.5M7.5 8 12 3.5 16.5 8"/><path d="M5 12v7.5h14V12"/>',
  menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
  full: '<path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/>',
  text: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M8 8h8M12 8v9"/>',
  music: '<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>',

  // そのほか
  star: '<path class="fill" d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z"/>',
  diamond: '<path d="M12 3.5 20.5 12 12 20.5 3.5 12z"/>',
  diamondOn: '<path class="fill" d="M12 3.5 20.5 12 12 20.5 3.5 12z"/>',
  trans: '<path d="M4 5l8 7-8 7zM20 5l-8 7 8 7z"/>',
  popOut: '<rect x="3" y="8" width="13" height="13" rx="2"/><path d="M10 3h11v11M21 3l-8 8"/>',
  popIn: '<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M15 9l-6 6M9 10v5h5"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  refresh: '<path d="M20 11.5A8 8 0 1 1 17.7 6"/><path d="M20 4v5h-5"/>',
  check: '<circle cx="12" cy="12" r="9"/><path d="m8 12.5 2.8 2.8L16.5 9"/>',
  alert: '<path d="M12 3.5 21.5 20h-19z"/><path d="M12 10v4.5M12 17.2v.1"/>',
  gamepad: '<path d="M7 7h10a5 5 0 0 1 4.9 6l-.6 3a2.5 2.5 0 0 1-4.3 1.2L15 15H9l-2 2.2A2.5 2.5 0 0 1 2.7 16l-.6-3A5 5 0 0 1 7 7z"/><path d="M7 10v4M5 12h4"/><circle class="fill" cx="16" cy="11" r="1"/><circle class="fill" cx="18" cy="13" r="1"/>',
  pointer: '<path d="M9 11V5a1.5 1.5 0 0 1 3 0v5M12 10V8.5a1.5 1.5 0 0 1 3 0V11M15 10.5a1.5 1.5 0 0 1 3 0V15a6 6 0 0 1-6 6h-1a6 6 0 0 1-5-2.7l-2.6-4a1.5 1.5 0 0 1 2.4-1.8L9 15"/>',

  // そろえる
  alignLeft: '<path d="M4 3v18"/><rect x="8" y="6" width="12" height="4.5" rx="1"/><rect x="8" y="13.5" width="7" height="4.5" rx="1"/>',
  alignHCenter: '<path d="M12 3v18"/><rect x="5" y="6" width="14" height="4.5" rx="1"/><rect x="7.5" y="13.5" width="9" height="4.5" rx="1"/>',
  alignRight: '<path d="M20 3v18"/><rect x="4" y="6" width="12" height="4.5" rx="1"/><rect x="9" y="13.5" width="7" height="4.5" rx="1"/>',
  alignTop: '<path d="M3 4h18"/><rect x="6" y="8" width="4.5" height="12" rx="1"/><rect x="13.5" y="8" width="4.5" height="7" rx="1"/>',
  alignVCenter: '<path d="M3 12h18"/><rect x="6" y="5" width="4.5" height="14" rx="1"/><rect x="13.5" y="7.5" width="4.5" height="9" rx="1"/>',
  alignBottom: '<path d="M3 20h18"/><rect x="6" y="4" width="4.5" height="12" rx="1"/><rect x="13.5" y="9" width="4.5" height="7" rx="1"/>'
}

// アイコンの SVG（文字）
function icon(name, size) {
  const s = size ? ` style="width:${size}px;height:${size}px"` : ''
  return `<svg class="ic" viewBox="0 0 24 24"${s}>${ICONS[name] || ''}</svg>`
}

// data-icon="〇〇" と書いたところに、アイコンを入れる（文字があれば、その前に）
function fillIcons(root) {
  ;(root || document).querySelectorAll('[data-icon]').forEach((el) => {
    if (el.querySelector(':scope > svg.ic')) return
    el.insertAdjacentHTML('afterbegin', icon(el.dataset.icon))
  })
}
