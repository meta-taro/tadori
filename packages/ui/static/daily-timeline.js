// 1 日の進行の「その日の予定」：朝に置いた予定と、会のカレンダーの会を時刻の順に縦に並べる。
// 予定を書くのはエージェントか人（MCP の daily_plan）。tadori は並べて、課題を結んだ予定の横に「その課題の行を書いた時刻」を出すだけで、
// 済んだか・遅れたかは決めない。今日を見ているときだけ、今の時刻の線を引く。
import { t } from './i18n.js'
import { esc } from './util.js'

/** @typedef {import('./types').Daily['timeline'][number]} TimelineRow */

/** その PC の今の時刻（HH:MM） */
const clockOf = (/** @type {Date} */ now) => `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`

/** その PC の今日（YYYY-MM-DD） */
const dayOf = (/** @type {Date} */ now) => `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`

/**
 * 課題を結んだ予定の、行を書いた時刻（事実）。まだ無いことは、その時刻を過ぎてから（か、過ぎた日を見ているとき）だけ言う
 * @param {TimelineRow} row
 * @param {boolean} isPast その予定の時刻を過ぎたか
 */
function writtenHtml(row, isPast) {
  if (!row.issue) return ''
  const times = row.written ?? []
  if (times.length) return `<span class="dp-written">${esc(t('Lines written {times}', { times: times.join(t(', ')) }))}</span>`
  return isPast ? `<span class="dp-written none">${esc(t('No line yet'))}</span>` : ''
}

/**
 * @param {TimelineRow} row
 * @param {boolean} isPast
 */
function rowHtml(row, isPast) {
  const span = `${row.time}${row.end ? `–${row.end}` : ''}`
  const isMeeting = row.kind === 'meeting'
  return `<li class="dp-row ${isMeeting ? 'meeting' : 'plan'}${isPast ? ' past' : ''}"${row.id ? ` data-plan="${esc(row.id)}"` : ''}>
    <span class="dp-time mono">${esc(span)}</span>
    <span class="dp-dot" aria-hidden="true"></span>
    <span class="dp-body">
      ${isMeeting ? `<span class="dp-kind">${esc(t('Meeting'))}</span>` : ''}
      <span class="dp-text">${esc(row.text)}</span>
      ${row.issue ? `<span class="dp-issue mono">${esc(row.issue)}</span>` : ''}
      ${row.who ? `<span class="dp-who">${esc(row.who)}</span>` : ''}
      ${row.note ? `<span class="dp-note">${esc(row.note)}</span>` : ''}
      ${writtenHtml(row, isPast)}
    </span>
  </li>`
}

/**
 * その日の予定の欄。予定も会も無い日は出さない
 * @param {readonly TimelineRow[]} timeline
 * @param {string} date 見ている日
 * @param {Date} [now]
 */
export function timelineHtml(timeline, date, now = new Date()) {
  if (!timeline.length) return ''
  const today = dayOf(now)
  const clock = clockOf(now)
  const isPastDay = date < today
  const isToday = date === today
  // 今の時刻の線は、今日を見ているときだけ、まだ始まっていない最初の行の前に引く（全部過ぎていれば最後に）
  const nextIndex = isToday ? timeline.findIndex(row => row.time > clock) : -1
  const nowLine = `<li class="dp-now" aria-label="${esc(t('Now {time}', { time: clock }))}"><span class="dp-time mono">${esc(clock)}</span><span class="dp-now-rule" aria-hidden="true"></span></li>`
  const rows = timeline.map((row, i) => {
    const isPast = isPastDay || (isToday && row.time <= clock)
    return `${isToday && i === nextIndex ? nowLine : ''}${rowHtml(row, isPast)}`
  }).join('')
  const tail = isToday && nextIndex < 0 ? nowLine : ''
  return `<div class="panel daily-timeline" role="region" aria-label="${esc(t('Plan for the day'))}">
    <p class="cond">${esc(t('Plan for the day'))}</p>
    <ol class="dp-list">${rows}${tail}</ol>
  </div>`
}
