// 1 日の進行で、人が文字を選んで右クリックし、マーカー（要点）・下線（注意）を引く・外す。
// どこが要点かは人のほうが早く選べるため。引いた印は人の印（by: person）として日ごとのファイルに残り、
// エージェントが印を渡し直しても消えない（本文を直して語が無くなったときだけ外れ、エージェントへの返事で知らせる）
import { t } from './i18n.js'
import { esc, nthIndexOf } from './util.js'

/** @typedef {{ kind: 'key' | 'note', anchor: string, nth: number }} MarkPick */

/**
 * 選んだ文字が、行の本文の何回目の語かを決める。選んだ所が本文と合わなければ null
 * @param {string} text 行の本文
 * @param {string} picked 選んだ文字
 * @param {number} at 本文の中で、選んだ所が始まる位置（画面の文字から数えたもの）
 * @returns {{ anchor: string, nth: number } | null}
 */
export function pickInText(text, picked, at) {
  const lead = picked.length - picked.trimStart().length
  const anchor = picked.trim()
  if (!anchor || anchor.length > 80 || anchor.includes('|') || /\n/.test(anchor)) return null
  const start = at + lead
  for (let nth = 1; nth <= 20; nth += 1) {
    const found = nthIndexOf(text, anchor, nth)
    if (found < 0) break
    if (found === start) return { anchor, nth }
  }
  // 画面の文字が本文とずれていても（頭の番号などを外して見せている所）、本文に 1 回しか無い語ならそれを指す
  return nthIndexOf(text, anchor, 1) >= 0 && nthIndexOf(text, anchor, 2) < 0 ? { anchor, nth: 1 } : null
}

/** 右クリックの小さなメニューを閉じる */
function closeMenu() {
  document.querySelectorAll('.mark-menu').forEach(menu => menu.remove())
}

/**
 * @param {number} x
 * @param {number} y
 * @param {ReadonlyArray<[string, () => void]>} items
 */
function openMenu(x, y, items) {
  closeMenu()
  const menu = document.createElement('div')
  menu.className = 'mark-menu'
  menu.setAttribute('role', 'menu')
  menu.innerHTML = items.map(([label], i) => `<button type="button" role="menuitem" data-i="${i}">${esc(label)}</button>`).join('')
  menu.style.left = `${Math.min(x, window.innerWidth - 180)}px`
  menu.style.top = `${Math.min(y, window.innerHeight - 40 * items.length - 8)}px`
  menu.querySelectorAll('button').forEach(button => button.addEventListener('click', () => {
    closeMenu()
    items[Number(button.dataset.i)]?.[1]()
  }))
  document.body.append(menu)
  menu.querySelector('button')?.focus()
}

/** いまつないでいる右クリックの受け手（描き直すたびに付け替え、重ねない） */
/** @type {{ view: HTMLElement, handler: (event: MouseEvent) => void } | null} */
let attached = null

/**
 * 画面に右クリックの印のメニューをつなぐ（描くたびに呼ぶ）
 * @param {HTMLElement} view
 * @param {readonly import('./types').DailyEntry[]} entries
 * @param {(id: string, body: { add?: MarkPick, remove?: { anchor: string, nth: number } }) => void} send
 */
export function setupMarks(view, entries, send) {
  // 開いているメニューは閉じない（読み直しの描き直しが、メニューを開いた直後に終わることがある。メニューは行の id と語を持っているので、描き直したあとでも引ける）
  const byId = new Map(entries.map(e => [e.id, e]))
  /** @param {MouseEvent} event */
  const handler = event => {
    const target = /** @type {HTMLElement | null} */ (event.target instanceof Element ? event.target : null)
    const markable = /** @type {HTMLElement | null} */ (target?.closest('.daily-markable') ?? null)
    const entry = markable ? byId.get(markable.dataset.markEntry ?? '') : undefined
    if (!markable || !entry) return
    const selection = window.getSelection()
    const picked = selection && !selection.isCollapsed ? selection.toString() : ''
    const mark = /** @type {HTMLElement | null} */ (target?.closest('mark.daily-hl') ?? null)
    if (!picked && mark) {
      event.preventDefault()
      const remove = { anchor: mark.dataset.anchor ?? '', nth: Number(mark.dataset.nth ?? 1) }
      openMenu(event.clientX, event.clientY, [[t('Remove the mark'), () => send(entry.id, { remove })]])
      return
    }
    const range = picked && selection ? selection.getRangeAt(0) : null
    // 1 つの行の本文の中だけで選んだときに出す（行をまたいだ選び方では、ふつうのメニューのまま）
    if (!range || !markable.contains(range.startContainer) || !markable.contains(range.endContainer)) return
    const before = document.createRange()
    before.setStart(markable, 0)
    before.setEnd(range.startContainer, range.startOffset)
    const at = Number(markable.dataset.markFrom ?? 0) + before.toString().length
    const found = pickInText(entry.text, picked, at)
    event.preventDefault()
    if (!found) {
      openMenu(event.clientX, event.clientY, [[t('Choose words within one line of text'), () => {}]])
      return
    }
    openMenu(event.clientX, event.clientY, [
      [t('Marker'), () => send(entry.id, { add: { kind: 'key', ...found } })],
      [t('Underline'), () => send(entry.id, { add: { kind: 'note', ...found } })],
    ])
  }
  if (attached) attached.view.removeEventListener('contextmenu', attached.handler)
  view.addEventListener('contextmenu', handler)
  attached = { view, handler }
}

// メニューの外を押す・Esc で閉じる（1 回だけつなぐ。スクロールでは閉じない：読み直しで読んでいた位置へ戻すときにもスクロールが起きるため）
document.addEventListener('mousedown', event => { if (!(event.target instanceof Element && event.target.closest('.mark-menu'))) closeMenu() })
document.addEventListener('keydown', event => { if (event.key === 'Escape') closeMenu() })
