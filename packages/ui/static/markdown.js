// wiki のページを描く、小さな Markdown の読み手。先に全部の文字を esc してから形を付けるので、ページに書いた HTML は文字のまま出る。
// リンクは http・https だけを開く（javascript: などは文字のまま）。見出し・段落・箇条書き・番号付き・表・引用・コード・区切り線・太字・斜体・コード片を読む。
import { esc } from './util.js'

/** 行の中の形（コード片・太字・斜体・リンク）。text は esc 済みのもの @param {string} text @returns {string} */
function inline(text) {
  const codes = /** @type {string[]} */ ([])
  // コード片の中は形を付けないので、先に外しておく
  const held = text.replace(/`([^`]+)`/g, (_, code) => `\u0000${codes.push(code) - 1}\u0000`)
  const shaped = held
    .replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label, url) => `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`)
    .replace(/(^|[\s(])(https?:\/\/[^\s<)]+)/g, (_, lead, url) => `${lead}<a href="${url}" target="_blank" rel="noopener noreferrer">${url}</a>`)
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>')
  return shaped.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[Number(i)] ?? ''}</code>`)
}

const isTableRow = (/** @type {string} */ line) => /^\s*\|.*\|\s*$/.test(line)
const isDivider = (/** @type {string} */ line) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line)
const cellsOf = (/** @type {string} */ line) => line.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim())

/**
 * Markdown を HTML にする（ページの本文は人とエージェントが書いたもの。すべて esc してから形を付ける）
 * @param {string} source
 * @returns {string}
 */
export function markdownHtml(source) {
  const lines = esc(source).split(/\r?\n/)
  /** @type {string[]} */
  const out = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i] ?? ''
    if (/^\s*```/.test(line)) {
      const body = []
      for (i++; i < lines.length && !/^\s*```/.test(lines[i] ?? ''); i++) body.push(lines[i])
      out.push(`<pre tabindex="0"><code>${body.join('\n')}</code></pre>`)
      i++
      continue
    }
    const heading = line.match(/^(#{1,4})\s+(.*)$/)
    if (heading) { const level = (heading[1] ?? '#').length + 1; out.push(`<h${level}>${inline(heading[2] ?? '')}</h${level}>`); i++; continue }
    if (/^\s*([-*_])\s*\1\s*\1[\s\-*_]*$/.test(line)) { out.push('<hr>'); i++; continue }
    if (isTableRow(line) && isDivider(lines[i + 1] ?? '')) {
      const head = cellsOf(line).map(c => `<th>${inline(c)}</th>`).join('')
      const rows = []
      for (i += 2; i < lines.length && isTableRow(lines[i] ?? ''); i++) rows.push(`<tr>${cellsOf(lines[i] ?? '').map(c => `<td>${inline(c)}</td>`).join('')}</tr>`)
      out.push(`<div class="md-table"><table><thead><tr>${head}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`)
      continue
    }
    if (/^\s*&gt;\s?/.test(line)) {
      const body = []
      for (; i < lines.length && /^\s*&gt;\s?/.test(lines[i] ?? ''); i++) body.push((lines[i] ?? '').replace(/^\s*&gt;\s?/, ''))
      out.push(`<blockquote>${inline(body.join('<br>'))}</blockquote>`)
      continue
    }
    const listKind = /^\s*[-*+]\s+/.test(line) ? 'ul' : /^\s*\d+[.)]\s+/.test(line) ? 'ol' : ''
    if (listKind) {
      const marker = listKind === 'ul' ? /^\s*[-*+]\s+/ : /^\s*\d+[.)]\s+/
      const items = []
      for (; i < lines.length && marker.test(lines[i] ?? ''); i++) {
        const item = (lines[i] ?? '').replace(marker, '')
        const task = item.match(/^\[( |x|X)\]\s+(.*)$/)
        items.push(task ? `<li class="md-task"><span class="md-check${task[1] === ' ' ? '' : ' done'}" aria-hidden="true"></span>${inline(task[2] ?? '')}</li>` : `<li>${inline(item)}</li>`)
      }
      out.push(`<${listKind}>${items.join('')}</${listKind}>`)
      continue
    }
    if (!line.trim()) { i++; continue }
    const para = []
    for (; i < lines.length && (lines[i] ?? '').trim() && !/^(#{1,4}\s|\s*```|\s*[-*+]\s+|\s*\d+[.)]\s+|\s*&gt;)/.test(lines[i] ?? '') && !(isTableRow(lines[i] ?? '') && isDivider(lines[i + 1] ?? '')); i++) para.push(lines[i] ?? '')
    out.push(`<p>${inline(para.join('<br>'))}</p>`)
  }
  return out.join('\n')
}
