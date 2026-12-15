// 1 日の進行の「その日の予定」：求人のページの「ある 1 日の流れ」のように、時刻・縦の線・札を上から並べる。
// 並べるのは、カレンダーの定例とその日の予定（書くのはエージェントか人）。tadori は並べて、課題を結んだ予定の横に
// 「その課題の行を書いた時刻」を出すだけで、済んだか・遅れたかは決めない。今日を見ているときだけ、今の時刻に印を置く。
import { t } from './i18n.js'
import { esc } from './util.js'

/** @typedef {import('./types').Daily['timeline'][number]} DayRow */

/** その PC の今の時刻（HH:MM） */
export const clockOf = (/** @type {Date} */ now) => `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`

/** その PC の今日（YYYY-MM-DD） */
export const dayOf = (/** @type {Date} */ now) => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`

/** 種類ごとの言葉（画面の札） */
export const KIND_LABELS = /** @type {const} */ ({ work: 'Work', meeting: 'Meeting', break: 'Break', other: 'Other' })

/** 種類ごとの小さな絵（16×16・線だけ） */
export const KIND_ICONS = /** @type {const} */ ({
  work: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="2" y="3" width="12" height="8" rx="1.4"/><path d="M1 13.2h14"/></svg>',
  meeting: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><circle cx="5.5" cy="5.5" r="2"/><circle cx="11" cy="6" r="1.7"/><path d="M1.8 13c.5-2.2 2-3.4 3.7-3.4s3.2 1.2 3.7 3.4M9.6 10.2c.4-.3.9-.5 1.4-.5 1.4 0 2.6 1 3 2.8"/></svg>',
  break: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><path d="M2.5 6h9v3.5a3.5 3.5 0 0 1-3.5 3.5h-2a3.5 3.5 0 0 1-3.5-3.5z"/><path d="M11.5 7h1a1.6 1.6 0 0 1 0 3.2h-1M5 1.8v2M8 1.8v2"/></svg>',
  other: '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><circle cx="8" cy="8" r="2.4"/></svg>',
})

/**
 * 課題を結んだ予定の、行を書いた時刻（事実）。まだ無いことは、その時刻を過ぎてから（か、過ぎた日を見ているとき）だけ言う
 * @param {DayRow} row
 * @param {boolean} isPast その予定の時刻を過ぎたか
 */
function writtenHtml(row, isPast) {
  if (!row.issue) return ''
  const times = row.written ?? []
  if (times.length) return `<p class="dl-written">${esc(t('Lines written {times}', { times: times.join(t(', ')) }))}</p>`
  return isPast ? `<p class="dl-written none">${esc(t('No line yet'))}</p>` : ''
}

/**
 * @param {DayRow} row
 * @param {boolean} isPast
 */
function itemHtml(row, isPast) {
  const meta = [
    row.issue ? `<span class="mono">${esc(row.issue)}</span>` : '',
    row.who ? `<span>${esc(row.who)}</span>` : '',
    row.where ? `<span>${esc(row.where)}</span>` : '',
    row.source === 'recurring' ? `<span>${esc(t('Regular'))}</span>` : '',
  ].filter(Boolean).join('<span class="dl-sep" aria-hidden="true">·</span>')
  return `<li class="dl-item kind-${esc(row.kind)}${isPast ? ' past' : ''}" data-event="${esc(row.id)}" data-source="${esc(row.source)}">
    <div class="dl-time"><b class="mono">${esc(row.start)}</b>${row.end ? `<span class="mono">${esc(row.end)}</span>` : ''}</div>
    <div class="dl-rail"><span class="dl-node">${KIND_ICONS[row.kind] ?? KIND_ICONS.other}</span></div>
    <div class="dl-card">
      <p class="dl-head"><span class="dl-kind">${esc(t(KIND_LABELS[row.kind] ?? 'Other'))}</span><span class="dl-title">${esc(row.title)}</span></p>
      ${meta ? `<p class="dl-meta">${meta}</p>` : ''}
      ${row.note ? `<p class="dl-note">${esc(row.note)}</p>` : ''}
      ${writtenHtml(row, isPast)}
    </div>
  </li>`
}

/**
 * その日の予定の欄。予定も定例も無い日は、カレンダーへの入口だけを出す
 * @param {readonly DayRow[]} timeline
 * @param {string} date 見ている日
 * @param {Date} [now]
 */
export function timelineHtml(timeline, date, now = new Date()) {
  const head = `<div class="dl-top"><p class="cond">${esc(t('Plan for the day'))}</p><a class="dl-open" href="#calendar">${esc(t('Open the calendar'))} →</a></div>`
  if (!timeline.length) return `<div class="panel daily-timeline empty" role="region" aria-label="${esc(t('Plan for the day'))}">${head}<p class="cond">${esc(t('No plan for this day. An agent writes it with daily_plan, or add it in the calendar'))}</p></div>`
  const today = dayOf(now)
  const clock = clockOf(now)
  const isPastDay = date < today
  const isToday = date === today
  // 今の時刻の印は、今日を見ているときだけ、まだ始まっていない最初の予定の前に置く（全部過ぎていれば最後に）
  const nextIndex = isToday ? timeline.findIndex(row => row.start > clock) : -1
  const nowMark = `<li class="dl-now" aria-label="${esc(t('Now {time}', { time: clock }))}"><div class="dl-time"><span class="dl-now-pill mono">${esc(t('Now'))} ${esc(clock)}</span></div><div class="dl-rail"><span class="dl-now-dot"></span></div><div class="dl-now-rule" aria-hidden="true"></div></li>`
  const items = timeline.map((row, i) => {
    const isPast = isPastDay || (isToday && row.start <= clock)
    return `${isToday && i === nextIndex ? nowMark : ''}${itemHtml(row, isPast)}`
  }).join('')
  const tail = isToday && nextIndex < 0 ? nowMark : ''
  return `<div class="panel daily-timeline" role="region" aria-label="${esc(t('Plan for the day'))}">
    ${head}
    <ol class="dl-list">${items}${tail}</ol>
  </div>`
}
