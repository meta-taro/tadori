// 1 日の進行の「文の形」を、Markdown を描いたときのように見せる（文そのもの＝「文をコピー」で出す文字は変えない）。
// - 段落の頭の行は見出し（今日・次の作業日・相談・台帳の整備・補足）。段落の中の番号の無い行は小見出し
// - 「1. 」で始まる行は字下げした番号付きの一覧
// - 印（例：［済］）は小さな札
// - WBS・課題は文字を押すと画面の中のその場所へ、正本などの URL は「正本 ↗」の文字で開く（URL をそのまま出さない）
import { t } from './i18n.js'
import { esc, nthIndexOf, webUrl, markOpen } from './util.js'

// URL は空白・括弧・補足の区切り（／・、）の手前まで
const URL_PATTERN = 'https?:\\/\\/[^\\s（）()／、]+'
// 「表示名：URL」の表示名（空白・括弧・区切りを含まない 40 文字まで）
const LABEL_PATTERN = '[^\\s：（）()、／]{1,40}'
const escapeRegExp = (/** @type {string} */ s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/**
 * 文の中のリンク（Daily の links と同じ形）
 * @typedef {import('./types').Daily['links'][number]} DailyTextLink
 */

/**
 * 1 行の中の印・リンクを、札とリンクにする（それ以外の文字はそのまま出す）
 * @param {string} line
 * @param {readonly DailyTextLink[]} links
 * @param {readonly string[]} tags
 * @param {readonly string[]} [whoMarks]
 */
function inlineHtml(line, links, tags, whoMarks = []) {
  const byText = new Map(links.map(l => [l.text, l]))
  const words = [...tags, ...whoMarks, ...byText.keys()].filter(Boolean).sort((a, b) => b.length - a.length).map(escapeRegExp)
  // 「表示名：URL」（例：正本：…・QA表：…）は「表示名 ↗」に、名前の無い URL は「リンク ↗」にする。長い言葉を先に当てる
  const pattern = new RegExp([`(?:(${LABEL_PATTERN})：)?(${URL_PATTERN})`, ...words].join('|'), 'g')
  let html = ''
  let last = 0
  for (const match of line.matchAll(pattern)) {
    // matchAll で取れた一致には、かならず index がある
    const index = match.index ?? 0
    html += esc(line.slice(last, index))
    last = index + match[0].length
    const [text, name, url] = match
    if (url) {
      const href = webUrl(url)
      const label = `${name || t('Link')} ↗`
      html += href ? `<a class="origin-link" href="${esc(href)}" target="_blank" rel="noopener noreferrer" data-external title="${esc(href)}">${esc(label)}</a>` : esc(text)
    } else if (whoMarks.includes(text)) {
      // 担当で絞っていないときの行の担当（例：設計担当：）。区切りの「：」は札に出さない
      html += `<span class="daily-who">${esc(text.replace(/[：:]\s*$/, '') || text)}</span>`
    } else if (tags.includes(text)) {
      // 札にするので、印を囲む括弧（［］【】[]）は見せない
      // 印の書き方の前後の空白（英語の既定は「[済] 」のように後ろに空白がある）も外してから、括弧を外す
      html += `<span class="daily-pill">${esc(text.trim().replace(/^[［【[]|[］】\]]$/g, '') || text)}</span>`
    } else {
      // 正本の工程表の行へ飛ぶ WBS は新しいタブで開く。正本に無い（想定の）作業は、そうと分かる見た目にする
      const link = byText.get(text)
      const href = link?.external ? webUrl(link.href) : link?.href
      html += link?.external && href
        ? `<a class="daily-ref mono" href="${esc(href)}" target="_blank" rel="noopener noreferrer" data-external title="${esc(href)}">${esc(text)} ↗</a>`
        : `<a class="daily-ref mono${link?.assumed ? ' assumed' : ''}" href="${esc(href ?? '')}"${link?.assumed ? ` title="${esc(t('Not in the source WBS (an assumed task)'))}"` : ''}>${esc(text)}</a>`

    }
  }
  return html + esc(line.slice(last))
}

/**
 * 読み上げる行の中で、行のリンクの語（anchor）をリンクにする。語の外は rest で描く（印・担当・WBS の番号など）。
 * どの行かは、その行の本文が読み上げる行に含まれているかで見分ける（番号・印・担当名・末尾の WBS は本文の外にある）
 * @param {string} line
 * @param {readonly import('./types').DailyEntry[]} entries
 * @param {(text: string) => string} rest
 */
function anchoredHtml(line, entries, rest) {
  // 本文がいちばん長く重なる行を選ぶ（短い本文が、別の行の一部にたまたま含まれることがあるため）
  const entry = entries.filter(e => e.text && line.includes(e.text)).sort((a, b) => b.text.length - a.text.length)[0]
  if (!entry) return rest(line)
  const base = line.indexOf(entry.text)
  /** @type {Array<{ start: number, end: number, label: string, url: string, mark?: string }>} */
  const spans = []
  for (const link of entry.links ?? []) {
    const url = webUrl(link.url)
    if (!link.anchor || !url) continue
    const at = nthIndexOf(entry.text, link.anchor, link.nth ?? 1)
    if (at < 0) continue
    const start = base + at
    const end = start + link.anchor.length
    // 重なる語は、先に決まったほうを使う
    if (spans.some(s => start < s.end && end > s.start)) continue
    spans.push({ start, end, label: link.label, url })
  }
  // 本文の語の印（要点＝マーカー・注意＝下線）。リンクの語と重なるものは付けない
  for (const h of entry.highlights ?? []) {
    const at = nthIndexOf(entry.text, h.anchor, h.nth ?? 1)
    if (at < 0) continue
    const start = base + at
    const end = start + h.anchor.length
    if (spans.some(s => start < s.end && end > s.start)) continue
    spans.push({ start, end, label: '', url: '', mark: markOpen(h) })
  }
  spans.sort((a, b) => a.start - b.start)
  // 行の本文の所を span.daily-markable で包む（人が文字を選んで右クリックで印を引けるように）
  const close = base + entry.text.length
  let html = rest(line.slice(0, base)) + `<span class="daily-markable" data-mark-entry="${esc(entry.id)}" data-mark-from="0">`
  let last = base
  for (const s of spans) {
    html += rest(line.slice(last, s.start))
    if (s.mark) { html += `${s.mark}${rest(line.slice(s.start, s.end))}</mark>`; last = s.end; continue }
    html += `<a class="daily-anchor" href="${esc(s.url)}" target="_blank" rel="noopener noreferrer" data-external title="${esc(t('Open {label}: {url}', { label: s.label, url: s.url }))}">${esc(line.slice(s.start, s.end))}</a>`
    last = s.end
  }
  return `${html}${rest(line.slice(last, close))}</span>${rest(line.slice(close))}`
}

/**
 * 文全体を、見出し・番号付きの一覧・小見出しに分けて描く
 * @param {string | null | undefined} text
 * @param {readonly DailyTextLink[]} [links]
 * @param {readonly string[]} [tags]
 * @param {readonly string[]} [whoMarks]
 * @param {readonly import('./types').DailyEntry[]} [entries] 行のリンクの語（anchor）を本文の中でリンクにするため
 */
export function previewHtml(text, links = [], tags = [], whoMarks = [], entries = []) {
  const blocks = String(text ?? '').split(/\n{2,}/).map(b => b.split('\n').filter(l => l.trim()))
  return blocks.filter(lines => lines.length).map(lines => {
    const [head, ...rest] = lines
    let body = ''
    let listOpen = false
    for (const line of rest) {
      const item = line.match(/^(\d+)\.\s?(.*)$/)
      if (item && !listOpen) { body += '<ol class="daily-preview-list">'; listOpen = true }
      if (!item && listOpen) { body += '</ol>'; listOpen = false }
      body += item
        ? `<li value="${Number(item[1])}">${anchoredHtml(item[2], entries, html => inlineHtml(html, links, tags, whoMarks))}</li>`
        : `<h4>${inlineHtml(line, links, tags)}</h4>`
    }
    if (listOpen) body += '</ol>'
    return `<section class="daily-preview-block"><h3>${inlineHtml(head, links, tags)}</h3>${body}</section>`
  }).join('')
}
