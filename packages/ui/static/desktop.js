// デスクトップアプリ（Tauri）の窓で開いたときだけ、上の帯を自作のタイトルバーにする：
// 帯をつかんで窓を動かす・ダブルクリックで最大化、左にメニュー（ファイル・表示・ヘルプ）、右に最小化・最大化・閉じる。
// ブラウザで開いたときは何もしない（window.__TAURI__ が無い）。
// 呼べるのは、窓の操作と、案件を開く 3 つの命令と、正本を OS のブラウザで開く命令だけ（それ以外は Tauri の側で断られる）
import { t, lang, setLang } from './i18n.js'
import { esc, toast } from './util.js'
import { showUpdatePanel } from './update.js'

const tauri = window.__TAURI__

/**
 * Rust 側の命令を呼ぶ（デスクトップアプリの窓の中だけ）
 * @template T
 * @param {string} command
 * @param {Record<string, unknown>} [args]
 * @returns {Promise<T>}
 */
const invoke = (command, args) => (tauri ? tauri.core.invoke(command, args) : Promise.reject(new Error(t('This is not the desktop app window'))))

/** 押しても窓を動かさない所（欄・ボタン・リンク・メニュー） */
const INTERACTIVE = 'input, button, a, select, textarea, label, .win-menu, .win-controls, .search-panel'

const THEMES = [['light', 'Light'], ['dark', 'Dark'], ['system', 'Match OS']]
/** 言語の選び方。名前はどの言語でも、その言語自身の書き方で出す（訳さない） */
const LANG_CHOICES = [['en', 'English'], ['ja', '日本語']]

export function initDesktop() {
  if (!tauri?.window || !tauri?.core) return
  const win = tauri.window.getCurrentWindow()
  const topbar = /** @type {HTMLElement} */ (document.querySelector('.topbar'))
  document.documentElement.classList.add('desktop')
  // 正本へのリンクは、窓の中で外のページへ移らない（Rust 側で http・https だけを受ける）。
  // 押すと、いつものブラウザのアドレスバーの無い窓（画面いっぱい）で見る（ログインもいつものまま）。Ctrl（mac は ⌘）・Shift を押しながらか、中ボタンならふつうのタブで開く
  const openLink = (/** @type {MouseEvent} */ e, /** @type {boolean} */ inBrowser) => {
    const link = e.target instanceof Element ? e.target.closest('a[data-external]') : null
    if (!(link instanceof HTMLAnchorElement)) return
    e.preventDefault()
    const url = link.href
    const openTab = () => invoke('open_external', { url }).catch(error => toast(String(error)))
    if (inBrowser) { void openTab(); return }
    // 小さな窓の命令を持たない古いアプリ（画面だけ新しい）でも、ふつうのタブで開けるようにする
    invoke('peek_external', { url }).catch(openTab)
  }
  document.addEventListener('click', e => openLink(e, e.ctrlKey || e.metaKey || e.shiftKey))
  document.addEventListener('auxclick', e => { if (e.button === 1) openLink(e, true) })
  // 小さな窓とふつうのタブの使い分けを、リンクに重ねたときの説明に足す
  document.addEventListener('mouseover', e => {
    const link = e.target instanceof Element ? e.target.closest('a[data-external]') : null
    if (!(link instanceof HTMLAnchorElement) || link.dataset.peekHint) return
    link.dataset.peekHint = '1'
    link.title = [link.title, t('Click to open it in your browser (Chrome, Edge and similar) as a window without an address bar, filling the screen. Ctrl+click (⌘+click on Mac) opens it as a normal tab')].filter(Boolean).join('\n')
  })

  topbar.insertAdjacentHTML('afterbegin', `<div class="win-menu" role="menubar" aria-label="${esc(t('Menu'))}">
    <button type="button" data-menu="file" aria-haspopup="true" aria-expanded="false">${esc(t('File'))}</button>
    <button type="button" data-menu="view" aria-haspopup="true" aria-expanded="false">${esc(t('View'))}</button>
    <button type="button" data-menu="help" aria-haspopup="true" aria-expanded="false">${esc(t('Help'))}</button>
    <div class="menu-panel" role="menu" hidden></div>
  </div>`)
  topbar.insertAdjacentHTML('beforeend', `<div class="win-controls">
    <button type="button" data-win="minimize" title="${esc(t('Minimize'))}" aria-label="${esc(t('Minimize'))}"><svg viewBox="0 0 10 10"><path d="M1 5h8"/></svg></button>
    <button type="button" data-win="maximize" title="${esc(t('Maximize / Restore'))}" aria-label="${esc(t('Maximize / Restore'))}"><svg viewBox="0 0 10 10"><rect x="1.5" y="1.5" width="7" height="7"/></svg></button>
    <button type="button" data-win="close" class="close" title="${esc(t('Close'))}" aria-label="${esc(t('Close'))}"><svg viewBox="0 0 10 10"><path d="M1.5 1.5l7 7M8.5 1.5l-7 7"/></svg></button>
  </div>`)

  // 帯の空いている所をつかむと窓が動く。ダブルクリックで最大化 / 元に戻す
  topbar.addEventListener('mousedown', e => {
    if (e.button !== 0 || (e.target instanceof Element && e.target.closest(INTERACTIVE))) return
    if (e.detail === 2) win.toggleMaximize(); else win.startDragging()
  })
  document.querySelector('aside .brand')?.addEventListener('mousedown', e => { if (/** @type {MouseEvent} */ (e).button === 0) win.startDragging() })

  topbar.querySelector('[data-win="minimize"]')?.addEventListener('click', () => win.minimize())
  topbar.querySelector('[data-win="maximize"]')?.addEventListener('click', () => win.toggleMaximize())
  topbar.querySelector('[data-win="close"]')?.addEventListener('click', () => win.close())

  // メニューの帯は画面の骨組み（index.html）にかならずある
  initMenus(/** @type {HTMLElement} */ (topbar.querySelector('.win-menu')))
}

/** @param {HTMLElement} bar */
function initMenus(bar) {
  const panel = /** @type {HTMLElement} */ (bar.querySelector('.menu-panel'))
  const buttons = /** @type {NodeListOf<HTMLElement>} */ (bar.querySelectorAll('[data-menu]'))
  /** @type {string | null | undefined} いま開いているメニュー（file・view・help） */
  let openKey = null

  const close = () => {
    openKey = null
    panel.hidden = true
    buttons.forEach(b => b.setAttribute('aria-expanded', 'false'))
  }
  const open = async (/** @type {HTMLElement} */ button) => {
    openKey = button.dataset.menu
    buttons.forEach(b => b.setAttribute('aria-expanded', String(b === button)))
    panel.style.left = `${button.offsetLeft}px`
    panel.innerHTML = await menuHtml(openKey)
    panel.hidden = false
  }

  buttons.forEach(button => {
    button.addEventListener('click', () => (openKey === button.dataset.menu ? close() : open(button)))
    // 1 つ開いているときは、隣に指を動かすだけで切り替える（ふつうのメニューバーと同じ）
    button.addEventListener('mouseenter', () => { if (openKey && openKey !== button.dataset.menu) open(button) })
  })
  panel.addEventListener('click', e => {
    const item = /** @type {HTMLElement | null} */ (/** @type {Element} */ (e.target).closest('[data-action]'))
    if (!item) return
    close()
    runAction(item.dataset.action, item.dataset.value)
  })
  document.addEventListener('mousedown', e => { if (openKey && !bar.contains(/** @type {Node | null} */ (e.target))) close() })
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && openKey) close() })
}

/** @param {string | null | undefined} key */
async function menuHtml(key) {
  if (key === 'file') {
    /** @type {Array<[string, string]>} */
    const recent = await invoke('recent_projects').catch(() => [])
    const items = recent.map(([path, name], i) =>
      `<button type="button" role="menuitem" data-action="open" data-value="${esc(path)}" title="${esc(path)}">${i === 0 ? '<span class="check">✓</span>' : '<span class="check"></span>'}${esc(name)}</button>`).join('')
    return `<button type="button" role="menuitem" data-action="pick"><span class="check"></span>${esc(t('Open project…'))}</button>
      <button type="button" role="menuitem" data-action="pick"><span class="check"></span>${esc(t('New project…'))}</button>
      ${items ? `<div class="menu-sep"></div><div class="menu-head">${esc(t('Recent projects'))}</div>${items}` : ''}`
  }
  if (key === 'view') {
    const current = window.tadoriTheme?.choice() ?? 'light'
    return THEMES.map(([value, label]) =>
      `<button type="button" role="menuitemradio" aria-checked="${value === current}" data-action="theme" data-value="${value}"><span class="check">${value === current ? '✓' : ''}</span>${esc(t(label))}</button>`).join('')
      + '<div class="menu-sep"></div>'
      + LANG_CHOICES.map(([value, label]) =>
        `<button type="button" role="menuitemradio" aria-checked="${value === lang}" data-action="lang" data-value="${value}"><span class="check">${value === lang ? '✓' : ''}</span>${label}</button>`).join('')
      + `<div class="menu-sep"></div><button type="button" role="menuitem" data-action="reload"><span class="check"></span>${esc(t('Reload'))}</button>`
  }
  return `<button type="button" role="menuitem" data-action="glossary"><span class="check"></span>${esc(t('Glossary'))}</button>
    <button type="button" role="menuitem" data-action="version"><span class="check"></span>${esc(t('Version and updates…'))}</button>
    <button type="button" role="menuitem" data-action="about"><span class="check"></span>${esc(t('About tadori'))}</button>`
}

/**
 * @param {string | undefined} action
 * @param {string | undefined} value
 */
function runAction(action, value) {
  if (action === 'pick') invoke('pick_project').catch(error => toast(String(error)))
  if (action === 'open') invoke('open_project', { path: value }).catch(error => toast(String(error)))
  if (action === 'theme') window.tadoriTheme?.set(value ?? '')
  if (action === 'lang' && (value === 'en' || value === 'ja') && value !== lang) setLang(value)
  if (action === 'reload') location.reload()
  if (action === 'glossary') location.hash = '#glossary'
  if (action === 'version') void showUpdatePanel()
  if (action === 'about') toast(t('tadori — shows the links from specs to tests and findings, and the remaining work to release (checks use the same core as the CLI)'), 4000)
}
