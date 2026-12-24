// 設定の画面の「CSV・TSV から台帳に起こす」：選んだファイルを下見し、人が確かめてから台帳に足す（tadori import と同じ）
// 起こすのは ID・種類・件名・ファイルの名前と行番号・元にした行だけで、本文は写さない
import { t } from './i18n.js'
import { api, ApiError, esc, ICON_INFO, messageOf, toastCommit, within } from './util.js'

/** @typedef {{ id: string, kind: string, title: string, source: string, refs: readonly string[] }} ImportRow */
/** @typedef {{ line: number, reason: 'empty-title' | 'exists' | 'duplicate' | 'unknown-refs', ids: readonly string[] }} ImportSkip */
/** @typedef {{ rows: ImportRow[], skipped: ImportSkip[], written: boolean, commit?: import('./types').CommitResult }} ImportResult */

/** @type {Readonly<Record<ImportSkip['reason'], string>>} */
const SKIP_TEXT = {
  'empty-title': 'line {line}: the title is empty',
  exists: 'line {line}: {ids} is already in the ledger',
  duplicate: 'line {line}: {ids} appears twice in the file',
  'unknown-refs': 'line {line}: refs name IDs that are not in the ledger: {ids}',
}

/**
 * 見出しの行の列の名前（下見の前に、列を選べるようにするためだけに読む。中身の読み取りはサーバーが行う）
 * @param {string} text
 * @param {string} name
 */
export function headerColumns(text, name) {
  const delimiter = /\.csv$/i.test(name) ? ',' : '\t'
  const first = text.replace(/^﻿/, '').split(/\r?\n/).find(line => line.trim()) ?? ''
  return first.split(delimiter).map(c => c.trim().replace(/^"(.*)"$/, '$1').replaceAll('""', '"')).filter(Boolean)
}

const options = (/** @type {readonly string[]} */ columns, /** @type {boolean} */ optional) =>
  `${optional ? `<option value="">${esc(t('(none)'))}</option>` : ''}${columns.map(c => `<option value="${esc(c)}">${esc(c)}</option>`).join('')}`

/** @param {ImportResult} result */
function resultHtml(result) {
  const rows = result.rows.map(r => `<li><span class="mono">${esc(r.id)}</span> ${esc(r.title)} <span class="cond">${esc(r.source)}${r.refs.length ? ` ← ${esc(r.refs.join(', '))}` : ''}</span></li>`).join('')
  const skipped = result.skipped.map(s => `<li class="cond">${esc(t(SKIP_TEXT[s.reason], { line: s.line, ids: s.ids.join(', ') }))}</li>`).join('')
  const head = result.written
    ? t('Added {count} rows to the ledger', { count: result.rows.length })
    : t('Rows that would be added to the ledger: {count}', { count: result.rows.length })
  return `<p><strong>${esc(head)}</strong></p>
    ${rows ? `<ul>${rows}</ul>` : ''}
    ${skipped ? `<p class="cond">${esc(t('Not imported ({count}):', { count: result.skipped.length }))}</p><ul>${skipped}</ul>` : ''}
    ${!result.written && result.rows.length ? `<div class="actions"><button type="button" class="btn-primary" id="import-write">${esc(t('Add these rows to the ledger'))}</button></div>` : ''}`
}

export function importPanelHtml() {
  return `<h2>${esc(t('Import from CSV or TSV'))}</h2>
    <div class="panel import-panel" id="import-panel">
      <p class="cond">${esc(t('Turn review notes, finding memos or issue lists exported as CSV or TSV into ledger rows. Only the ID, kind, title, file name with line number and the rows it is based on are written; the text itself is not copied. Check the preview before adding.'))}</p>
      <form class="add" id="import-form">
        <label>${esc(t('File (.csv or .tsv)'))}<input type="file" name="file" accept=".csv,.tsv,.txt,text/csv,text/tab-separated-values" required></label>
        <label>${esc(t('Kind'))}<input name="kind" required maxlength="10" value="F" pattern="[A-Za-z0-9_-]+"></label>
        <label>${esc(t('Title column'))}<select name="title" required disabled></select></label>
        <label>${esc(t('ID column'))}<select name="id" disabled></select></label>
        <label>${esc(t('Based-on column (refs)'))}<select name="refs" disabled></select></label>
        <div class="actions"><button type="submit" class="btn-ghost">${esc(t('Preview the rows'))}</button></div>
      </form>
      <div id="import-result"></div>
    </div>`
}

/**
 * @param {HTMLElement} view
 * @param {() => Promise<void>} reload 足したあとに案件を読み直す
 */
export function bindImportPanel(view, reload) {
  const form = /** @type {HTMLFormElement} */ (within(view, '#import-form'))
  const out = within(view, '#import-result')
  const select = (/** @type {string} */ name) => /** @type {HTMLSelectElement} */ (within(form, `[name="${name}"]`))
  let file = { name: '', text: '' }

  within(form, '[name="file"]').addEventListener('change', async event => {
    const picked = /** @type {HTMLInputElement} */ (event.target).files?.[0]
    if (!picked) return
    file = { name: picked.name, text: await picked.text() }
    const columns = headerColumns(file.text, file.name)
    select('title').innerHTML = options(columns, false)
    select('id').innerHTML = options(columns, true)
    select('refs').innerHTML = options(columns, true)
    for (const name of ['title', 'id', 'refs']) select(name).disabled = false
    out.innerHTML = ''
  })

  const send = async (/** @type {boolean} */ write) => {
    const data = new FormData(form)
    /** @type {ImportResult} */
    const result = await api('/api/import', { method: 'POST', body: { file: file.name, text: file.text, kind: data.get('kind'), title: data.get('title'), id: data.get('id'), refs: data.get('refs'), write } })
    out.innerHTML = resultHtml(result)
    return result
  }
  const fail = (/** @type {unknown} */ error) => {
    const problems = error instanceof ApiError && error.problems.length ? error.problems : []
    out.innerHTML = `<div class="note">${ICON_INFO}<span>${[messageOf(error), ...problems].map(esc).join('<br>')}</span></div>`
  }

  form.addEventListener('submit', async event => {
    event.preventDefault()
    try {
      await send(false)
      out.querySelector('#import-write')?.addEventListener('click', async () => {
        try {
          const result = await send(true)
          if (result.commit) toastCommit(t('the imported rows'), result.commit)
          await reload()
        } catch (error) {
          fail(error)
        }
      })
    } catch (error) {
      fail(error)
    }
  })
}
