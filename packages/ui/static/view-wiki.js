// マイwiki：案件の覚え書き（試験用アカウントの一覧・ローカルと共通の開発環境・備忘メモなど）を、人とエージェントが読み書きする。
// 置き場所は案件の .tadori/wiki/（1 ページ＝1 つの md）。書いたら git に残る。エージェントは MCP の wiki_* で同じページを読み書きする。
// パスワード・トークン・鍵の値は書かせない（サーバーが行を見つけて断る）。値は置き場所だけを書く。
import { t } from './i18n.js'
import { api, esc, messageOf, toast, toastCommit, within } from './util.js'
import { markdownHtml } from './markdown.js'

/** @typedef {{ name: string, title: string, updated: string, matches?: Array<{ line: number, text: string }> }} WikiPage */

/** 新しいページの下書き（よく作るページの形） */
const TEMPLATES = /** @type {const} */ ([
  { name: 'test-accounts', label: 'Test accounts', text: '# Test accounts\n\n| Account | Role | Environment | Where the password is kept |\n|---|---|---|---|\n|  |  |  |  |\n' },
  { name: 'local-env', label: 'Local environment', text: '# Local environment\n\n- How to start:\n- Accounts:\n' },
  { name: 'shared-dev', label: 'Shared development environment', text: '# Shared development environment\n\n- URL:\n- Accounts:\n' },
  { name: 'memo', label: 'Notes', text: '# Notes\n\n- \n' },
])

/** 探す言葉（画面を移っても残す） */
let query = ''
/** いちばん新しい読み込みの番号 */
let turn = 0

/** @param {string} iso */
const updatedText = iso => iso.slice(0, 16).replace('T', ' ')

/**
 * @param {HTMLElement} view
 * @param {string} [name] 開くページ（#wiki-名前）
 */
export async function renderWiki(view, name) {
  const mine = ++turn
  /** @type {WikiPage[]} */
  let pages
  /** @type {{ name: string, title: string, text: string } | null} */
  let page = null
  try {
    pages = (await api(`/api/wiki${query ? `?q=${encodeURIComponent(query)}` : ''}`)).pages
    const open = name ?? pages[0]?.name
    if (open) page = await api(`/api/wiki/${encodeURIComponent(open)}`).catch(() => null)
    if (mine !== turn) return
  } catch (error) {
    if (mine !== turn) return
    view.innerHTML = `<h1>${esc(t('My wiki'))}</h1><div class="note"><span>${esc(messageOf(error))}</span></div>`
    return
  }
  const rerender = (/** @type {string | undefined} */ next) => { if (next && location.hash !== `#wiki-${encodeURIComponent(next)}`) location.hash = `wiki-${encodeURIComponent(next)}`; else void renderWiki(view, next) }
  const list = pages.map(p => `<li><a href="#wiki-${encodeURIComponent(p.name)}" class="${p.name === page?.name ? 'on' : ''}" ${p.name === page?.name ? 'aria-current="page"' : ''}>
      <span class="wiki-page-title">${esc(p.title)}</span><span class="wiki-page-meta mono">${esc(p.name)} · ${esc(updatedText(p.updated))}</span>
      ${(p.matches ?? []).map(m => `<span class="wiki-match"><b class="mono">${m.line}</b> ${esc(m.text.trim())}</span>`).join('')}
    </a></li>`).join('')
  const empty = query ? t('No page has "{query}"', { query }) : t('No pages yet. Make the first one from the buttons below')
  view.innerHTML = `
    <h1>${esc(t('My wiki'))}</h1>
    <p class="lede">${esc(t('Notes for the project that people and agents keep together: test accounts, local and shared environments, reminders. Pages are Markdown files in .tadori/wiki/ and go into git. Never write passwords, tokens or keys; write where they are kept.'))}</p>
    <div class="wiki">
      <aside class="wiki-side panel">
        <input type="search" class="wiki-search" placeholder="${esc(t('Search the wiki'))}" aria-label="${esc(t('Search the wiki'))}" value="${esc(query)}">
        ${pages.length ? `<ul class="wiki-pages">${list}</ul>` : `<p class="cond wiki-empty">${esc(empty)}</p>`}
        <div class="wiki-new">
          <button type="button" class="btn-primary" data-new>${esc(t('New page'))}</button>
          <div class="wiki-templates">${TEMPLATES.filter(tpl => !pages.some(p => p.name === tpl.name)).map(tpl => `<button type="button" class="btn-ghost" data-template="${esc(tpl.name)}">+ ${esc(t(tpl.label))}</button>`).join('')}</div>
        </div>
      </aside>
      <section class="wiki-main panel" aria-label="${esc(t('Wiki page'))}">${page ? pageHtml(page, pages) : `<p class="cond">${esc(t('Pick a page on the left, or make a new one'))}</p>`}</section>
    </div>`

  const search = /** @type {HTMLInputElement} */ (within(view, '.wiki-search'))
  search.addEventListener('change', () => { query = search.value.trim(); void renderWiki(view, name) })
  within(view, '[data-new]').addEventListener('click', () => openEditor(view, { isNew: true, name: '', text: '' }, rerender))
  view.querySelectorAll('[data-template]').forEach(button => button.addEventListener('click', () => {
    const tpl = TEMPLATES.find(x => x.name === /** @type {HTMLElement} */ (button).dataset.template)
    if (tpl) openEditor(view, { isNew: true, name: tpl.name, text: t(tpl.text) }, rerender)
  }))
  if (!page) return
  const current = page
  view.querySelector('[data-edit]')?.addEventListener('click', () => openEditor(view, { isNew: false, name: current.name, text: current.text }, rerender))
  view.querySelector('[data-remove]')?.addEventListener('click', async () => {
    const button = /** @type {HTMLButtonElement} */ (view.querySelector('[data-remove]'))
    // 押し間違いで消さないよう、1 度目は確かめの言葉に替え、もう 1 度押したら消す（前の版は git に残る）
    if (!button.dataset.armed) { button.dataset.armed = '1'; button.textContent = t('Press again to remove'); return }
    try {
      toastCommit(t('the removal'), (await api(`/api/wiki/${encodeURIComponent(current.name)}`, { method: 'DELETE' })).commit)
      location.hash = 'wiki'
      void renderWiki(view)
    } catch (error) {
      toast(messageOf(error))
    }
  })
}

/**
 * 読むときのページ
 * @param {{ name: string, title: string, text: string }} page
 * @param {WikiPage[]} pages
 */
function pageHtml(page, pages) {
  const info = pages.find(p => p.name === page.name)
  return `<div class="wiki-bar">
      <span class="wiki-file mono">.tadori/wiki/${esc(page.name)}.md${info ? ` · ${esc(updatedText(info.updated))}` : ''}</span>
      <span class="grow"></span>
      <button type="button" class="btn-ghost" data-edit>${esc(t('Edit'))}</button>
      <button type="button" class="btn-ghost danger" data-remove>${esc(t('Remove'))}</button>
    </div>
    <article class="md">${markdownHtml(page.text)}</article>`
}

/**
 * 書くときのページ（新しいページは名前も決める）
 * @param {HTMLElement} view
 * @param {{ isNew: boolean, name: string, text: string }} target
 * @param {(next?: string) => void} rerender
 */
function openEditor(view, target, rerender) {
  const main = /** @type {HTMLElement} */ (within(view, '.wiki-main'))
  main.innerHTML = `<form class="wiki-editor" data-mode="${target.isNew ? 'add' : 'edit'}">
      ${target.isNew
        ? `<label>${esc(t('Page name'))}<input name="name" required maxlength="80" value="${esc(target.name)}" placeholder="test-accounts"><span class="cond">${esc(t('Letters, digits, - and _. The file is .tadori/wiki/<name>.md'))}</span></label>`
        : `<p class="wiki-file mono">.tadori/wiki/${esc(target.name)}.md</p>`}
      <div class="wiki-edit-panes">
        <textarea name="text" spellcheck="false" aria-label="${esc(t('Markdown'))}">${esc(target.text)}</textarea>
        <article class="md wiki-preview" aria-label="${esc(t('Preview'))}">${markdownHtml(target.text)}</article>
      </div>
      <p class="wiki-warn">${esc(t('Do not write passwords, tokens or keys. Write where they are kept (for example, the shared vault). A page with what looks like a secret is not saved.'))}</p>
      <div class="actions">
        <span class="grow"></span>
        <button type="button" class="btn-ghost" data-cancel>${esc(t('Cancel'))}</button>
        <button type="submit" class="btn-primary">${esc(t('Save'))}</button>
      </div>
    </form>`
  const form = /** @type {HTMLFormElement} */ (within(main, 'form'))
  const textarea = /** @type {HTMLTextAreaElement} */ (within(form, 'textarea'))
  const preview = /** @type {HTMLElement} */ (within(form, '.wiki-preview'))
  textarea.addEventListener('input', () => { preview.innerHTML = markdownHtml(textarea.value) })
  textarea.focus()
  within(form, '[data-cancel]').addEventListener('click', () => rerender(target.isNew ? undefined : target.name))
  form.addEventListener('submit', async event => {
    event.preventDefault()
    const name = target.isNew ? String(new FormData(form).get('name') ?? '').trim() : target.name
    try {
      const result = await api(`/api/wiki/${encodeURIComponent(name)}`, { method: 'PUT', body: { text: textarea.value } })
      toastCommit(t('the page'), result.commit)
      form.removeAttribute('data-mode')
      rerender(name)
    } catch (error) {
      // 秘密の値らしき行があったときは、どの行かを言う（直してから保存し直せるよう、書いた文は残す）
      toast(t('Could not save {what}: {error}', { what: t('the page'), error: messageOf(error) }), 8000)
    }
  })
}
