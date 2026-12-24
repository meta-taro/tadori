// 過去の指摘を読む：改修の前に読む過去（/api/before）と、繰り返した漏れ（/api/repeat）
// どちらも台帳に ID で書いたつながりだけを出す。足りているか・効いていたかは人が決める
import { t } from './i18n.js'
import { esc } from './util.js'

/** @typedef {import('./types').BeforeResult} BeforeResult */
/** @typedef {import('./types').RepeatGroup} RepeatGroup */

const traceLink = (/** @type {string} */ id) => `<a class="mono" href="#trace-${encodeURIComponent(id)}">${esc(id)}</a>`

/** 再発防止の行とルールの 1 行。無ければ無いと書く */
function preventionLine(/** @type {{ preventions: readonly { id: string, title: string }[], rules: readonly { id: string, label: string }[] }} */ { preventions, rules }) {
  const rows = [
    ...preventions.map(p => `${traceLink(p.id)} ${esc(p.title)}`),
    ...rules.map(r => `<a class="mono" href="#rules">${esc(r.id)}</a> ${esc(r.label)}`),
  ]
  return rows.length
    ? `<div class="past-prevention">${esc(t('Prevention: {list}')).replace('{list}', () => rows.join(' / '))}</div>`
    : `<div class="past-prevention cond">${esc(t('No prevention row yet'))}</div>`
}

/**
 * つながりを辿る画面の「手を付ける前に読む過去」。指摘が無ければ何も出さない
 * @param {BeforeResult} result
 * @param {string} id
 */
export function beforeHtml(result, id) {
  if (!result.findings.length) return ''
  const items = result.findings.map(f => `<li>${traceLink(f.item.id)} ${esc(f.item.title)} <span class="cond">${esc(t('(linked through {via})', { via: f.via.join(', ') }))}</span>${preventionLine(f)}</li>`).join('')
  return `<section class="note past-findings" id="trace-before-list" aria-label="${esc(t('Past findings to read before changing {id}', { id }))}">
    <div><strong>${esc(t('Past findings to read before changing {id}: {n}', { id, n: result.findings.length }))}</strong>
    <ul>${items}</ul>
    <p class="cond">${esc(t('Only what the ledger links by ID. Whether the prevention is enough is for a person to decide.'))}</p></div>
  </section>`
}

/**
 * ルールセットの画面の「繰り返した漏れ」。繰り返しが無ければ、無いと書く
 * @param {readonly RepeatGroup[]} groups
 */
export function repeatHtml(groups) {
  const body = groups.length
    ? `<ul>${groups.map(g => `<li>${traceLink(g.origin.id)} ${esc(g.origin.title)} <span class="cond">${esc(t('repeated {n} times', { n: g.repeats.length }))}</span>${preventionLine(g)}
        <ul>${g.repeats.map(r => `<li>${traceLink(r.item.id)} ${esc(r.item.title)} <span class="cond">${esc(t('(linked through {via})', { via: r.via.join(', ') }))}</span></li>`).join('')}</ul></li>`).join('')}</ul>`
    : `<p class="cond">${esc(t('No finding repeats yet. When a new finding comes back, write the earlier finding, its prevention row or the rule ID in its refs.'))}</p>`
  return `<section class="panel past-findings" id="rules-repeat">
    <h2>${esc(t('Findings that came back'))}</h2>
    ${body}
    <p class="cond">${esc(t('Only findings whose refs name an earlier finding, its prevention row or its rule. Whether the prevention worked is for a person to decide.'))}</p>
  </section>`
}
