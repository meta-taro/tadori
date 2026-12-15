// カレンダー：週（時刻の目盛りに予定を置く）と月（日ごとに予定の札）。置き場所は案件の .tadori/calendar/（YAML）。
// 空いた所を押すと予定を足し、予定を押すと直す・消す。定例は recurring.yaml（か MCP の meeting_set）で直すので、ここでは見るだけ。
// tadori は予定を並べるだけで、済んだか・遅れたかは決めない。
import { t } from './i18n.js'
import { api, esc, getWho, messageOf, toast, toastCommit, within } from './util.js'
import { clockOf, dayOf, KIND_ICONS, KIND_LABELS } from './daily-timeline.js'
import { REMIND_CHOICES, remindSetting, setRemindSetting } from './reminders.js'

/** @typedef {import('./types').Daily['timeline'][number]} DayRow */
/** @typedef {{ days: Record<string, DayRow[]>, recurring: unknown[] }} CalendarRange */

const KINDS = /** @type {const} */ (['work', 'meeting', 'break', 'other'])
/** 週の画面の 1 時間の高さ（px） */
const HOUR_PX = 48
/** 週の画面に必ず出す時間（予定がもっと早い・遅いときは広げる） */
const DAY_START = 8
const DAY_END = 20
/** 終わりの無い予定の長さ（分） */
const DEFAULT_MINUTES = 30

/** 見方（週か月）と、見ている日。画面を移っても覚えておく */
let mode = /** @type {'week' | 'month'} */ ('week')
let anchor = ''
/** いちばん新しい読み込みの番号（遅れて返った前の答えで描かない） */
let turn = 0

const pad = (/** @type {number} */ n) => String(n).padStart(2, '0')
const toDate = (/** @type {string} */ day) => new Date(`${day}T00:00:00`)
const ymd = (/** @type {Date} */ d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const addDays = (/** @type {string} */ day, /** @type {number} */ n) => { const d = toDate(day); d.setDate(d.getDate() + n); return ymd(d) }
const minutesOf = (/** @type {string} */ time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))
const timeOf = (/** @type {number} */ minutes) => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`
/** その週の月曜（仕事の週は月曜から） */
const mondayOf = (/** @type {string} */ day) => addDays(day, -((toDate(day).getDay() + 6) % 7))
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

/** 見る範囲（週は月曜から 7 日、月は月の初めの週の月曜から 6 週） */
function rangeOf() {
  if (mode === 'week') { const from = mondayOf(anchor); return { from, to: addDays(from, 6) } }
  const first = `${anchor.slice(0, 7)}-01`
  const from = mondayOf(first)
  return { from, to: addDays(from, 41) }
}

/** 見出し（2026 年 12 月・12/14 – 12/20） */
function titleOf() {
  const { from, to } = rangeOf()
  if (mode === 'month') return t('{year}-{month}', { year: anchor.slice(0, 4), month: anchor.slice(5, 7) })
  return `${from.slice(0, 4)} ${Number(from.slice(5, 7))}/${Number(from.slice(8, 10))} – ${Number(to.slice(5, 7))}/${Number(to.slice(8, 10))}`
}

/**
 * 予定どうしが重なるとき、横に並べる列を決める（同じ時間に重なる予定は幅を分ける）
 * @param {readonly DayRow[]} rows
 * @returns {Array<{ row: DayRow, start: number, end: number, col: number, cols: number }>}
 */
function layout(rows) {
  const items = rows.map(row => {
    const start = minutesOf(row.start)
    const end = row.end ? Math.max(minutesOf(row.end), start + 15) : start + DEFAULT_MINUTES
    return { row, start, end, col: 0, cols: 1 }
  })
  /** @type {typeof items[]} */
  const groups = []
  for (const item of items) {
    const group = groups.find(g => g.some(other => other.start < item.end && item.start < other.end))
    if (group) group.push(item)
    else groups.push([item])
  }
  for (const group of groups) {
    /** @type {number[]} 列ごとの、最後の予定の終わり */
    const ends = []
    for (const item of group.sort((a, b) => a.start - b.start)) {
      const col = ends.findIndex(end => end <= item.start)
      item.col = col < 0 ? ends.length : col
      ends[item.col] = item.end
    }
    for (const item of group) item.cols = ends.length
  }
  return items
}

/** @param {DayRow} row */
const eventLabel = row => `${row.start}${row.end ? `–${row.end}` : ''} ${row.title}`

/**
 * 週の画面
 * @param {CalendarRange} range
 * @param {Date} now
 */
function weekHtml(range, now) {
  const dates = Object.keys(range.days)
  const all = dates.flatMap(d => range.days[d] ?? [])
  const earliest = Math.min(DAY_START, ...all.map(r => Math.floor(minutesOf(r.start) / 60)))
  const latest = Math.max(DAY_END, ...all.map(r => Math.ceil((r.end ? minutesOf(r.end) : minutesOf(r.start) + DEFAULT_MINUTES) / 60)))
  const hours = Array.from({ length: latest - earliest }, (_, i) => earliest + i)
  const today = dayOf(now)
  const head = dates.map((d, i) => `<div class="cal-day-head${d === today ? ' today' : ''}"><span>${esc(t(WEEKDAYS[i] ?? ''))}</span><b>${Number(d.slice(8, 10))}</b></div>`).join('')
  const gutter = hours.map(h => `<div class="cal-hour" style="height:${HOUR_PX}px"><span class="mono">${pad(h)}:00</span></div>`).join('')
  const columns = dates.map(d => {
    const events = layout(range.days[d] ?? []).map(({ row, start, end, col, cols }) => {
      const top = (start - earliest * 60) / 60 * HOUR_PX
      const height = Math.max((end - start) / 60 * HOUR_PX - 2, 18)
      const style = `top:${top}px;height:${height}px;left:calc(${(col / cols) * 100}% + 2px);width:calc(${100 / cols}% - 4px)`
      // 短い予定（40 分ほど未満）は、時刻と件名を 1 行に並べる（2 行目が隠れないように）
      const isShort = height < 34
      return `<button type="button" class="cal-event kind-${esc(row.kind)}${isShort ? ' short' : ''}${row.source === 'recurring' ? ' regular' : ''}" style="${style}" data-date="${esc(d)}" data-event="${esc(row.id)}" data-source="${esc(row.source)}" title="${esc(eventLabel(row))}">
        <span class="cal-event-time mono">${esc(row.start)}</span><span class="cal-event-title">${esc(row.title)}</span>
      </button>`
    }).join('')
    const nowLine = d === today ? `<div class="cal-now" style="top:${(minutesOf(clockOf(now)) - earliest * 60) / 60 * HOUR_PX}px" aria-hidden="true"></div>` : ''
    const slots = hours.map(h => `<div class="cal-slot" style="height:${HOUR_PX}px" data-date="${esc(d)}" data-hour="${h}"></div>`).join('')
    return `<div class="cal-col${d === today ? ' today' : ''}" data-date="${esc(d)}">${slots}${events}${nowLine}</div>`
  }).join('')
  return `<div class="cal-week">
    <div class="cal-week-head"><div></div>${head}</div>
    <div class="cal-week-body"><div class="cal-gutter">${gutter}</div>${columns}</div>
  </div>`
}

/**
 * 月の画面
 * @param {CalendarRange} range
 * @param {Date} now
 */
function monthHtml(range, now) {
  const today = dayOf(now)
  const month = anchor.slice(0, 7)
  const head = WEEKDAYS.map(w => `<div class="cal-month-wd">${esc(t(w))}</div>`).join('')
  const cells = Object.keys(range.days).map(d => {
    const rows = range.days[d] ?? []
    const shown = rows.slice(0, 3).map(row => `<button type="button" class="cal-chip kind-${esc(row.kind)}${row.source === 'recurring' ? ' regular' : ''}" data-date="${esc(d)}" data-event="${esc(row.id)}" data-source="${esc(row.source)}" title="${esc(eventLabel(row))}"><span class="mono">${esc(row.start)}</span> ${esc(row.title)}</button>`).join('')
    const more = rows.length > 3 ? `<button type="button" class="cal-more" data-day="${esc(d)}">${esc(t('{n} more', { n: rows.length - 3 }))}</button>` : ''
    return `<div class="cal-cell${d.startsWith(month) ? '' : ' other'}${d === today ? ' today' : ''}" data-date="${esc(d)}">
      <button type="button" class="cal-date" data-day="${esc(d)}" title="${esc(t('Open this week'))}">${Number(d.slice(8, 10))}</button>${shown}${more}
    </div>`
  }).join('')
  return `<div class="cal-month"><div class="cal-month-head">${head}</div><div class="cal-month-grid">${cells}</div></div>`
}

/** 知らせの分の言葉（off・0 は知らせない） @param {string} value */
const remindLabel = value => (value === 'off' || value === '0' ? t('No reminder') : t('{n} min before', { n: value }))

/** 画面の設定の今の値（'off' か分） */
const settingValue = () => { const minutes = remindSetting(); return minutes === null ? 'off' : String(minutes) }

/**
 * その予定の知らせの選び肢。空は画面の設定のまま、0 は知らせない
 * @param {number | undefined} current
 */
function remindOptions(current) {
  const choices = [['', t('As set ({setting})', { setting: remindLabel(settingValue()) })], ...REMIND_CHOICES.map(v => [v === 'off' ? '0' : v, remindLabel(v)])]
  return choices.map(([v, label]) => `<option value="${v}"${String(current ?? '') === v ? ' selected' : ''}>${esc(label)}</option>`).join('')
}

/**
 * 予定を足す・直すフォーム（重ねて出す）
 * @param {{ date: string, row?: DayRow, start?: string }} target
 */
function editorHtml(target) {
  const row = target.row
  const start = row?.start ?? target.start ?? '09:00'
  const end = row?.end ?? timeOf(Math.min(minutesOf(start) + 60, 23 * 60 + 59))
  const kindOptions = KINDS.map(k => `<option value="${k}"${(row?.kind ?? 'work') === k ? ' selected' : ''}>${esc(t(KIND_LABELS[k]))}</option>`).join('')
  const field = (/** @type {string} */ name, /** @type {string} */ label, /** @type {string} */ value, attrs = '') => `<label>${esc(t(label))}<input name="${name}" value="${esc(value)}" ${attrs}></label>`
  return `<div class="cal-editor-backdrop">
    <form class="cal-editor panel" data-mode="${row ? 'edit' : 'add'}" role="dialog" aria-label="${esc(row ? t('Edit the event') : t('Add an event'))}">
      <h2>${esc(row ? t('Edit the event') : t('Add an event'))}</h2>
      ${field('title', 'Title', row?.title ?? '', 'required maxlength="200" autofocus')}
      <div class="cal-editor-row">
        ${field('date', 'Date', target.date, 'type="date" required')}
        ${field('start', 'Start', start, 'type="time" required')}
        ${field('end', 'End', end, 'type="time"')}
      </div>
      <div class="cal-editor-row">
        <label>${esc(t('Kind'))}<select name="kind">${kindOptions}</select></label>
        ${field('issue', 'Issue', row?.issue ?? '', 'maxlength="100"')}
        ${field('who', 'Owner', row?.who ?? getWho(), 'maxlength="100"')}
      </div>
      ${field('where', 'Place', row?.where ?? '', 'maxlength="200"')}
      <div class="cal-editor-row two">
        ${field('note', 'Note', row?.note ?? '', 'maxlength="200"')}
        <label>${esc(t('Remind'))}<select name="remind">${remindOptions(row?.remind)}</select></label>
      </div>
      <div class="actions">
        ${row ? `<button type="button" class="btn-ghost danger" data-remove>${esc(t('Remove'))}</button>` : ''}
        <span class="grow"></span>
        <button type="button" class="btn-ghost" data-cancel>${esc(t('Cancel'))}</button>
        <button type="submit" class="btn-primary">${esc(t('Save'))}</button>
      </div>
    </form>
  </div>`
}

/**
 * @param {HTMLElement} view
 * @param {import('./types').ProjectState} state
 * @param {string} [date] 開く日（#calendar-2026-09-24 のように画面の名前のあとに付ける）。無ければ前に見ていた日か今日
 */
export async function renderCalendar(view, state, date) {
  if (date && /^\d{4}-\d{2}-\d{2}$/.test(date)) anchor = date
  anchor ||= state.today
  const mine = ++turn
  const hash = location.hash
  const rerender = () => renderCalendar(view, state)
  const { from, to } = rangeOf()
  const who = getWho()
  /** @type {CalendarRange} */
  let range
  try {
    range = await api(`/api/calendar?from=${from}&to=${to}${who ? `&who=${encodeURIComponent(who)}` : ''}`)
    if (location.hash !== hash || mine !== turn) return
    // 読み込みの途中で人が予定の窓を開いたら、描き直して窓を消さない（窓を閉じたときに描き直す）
    if (view.querySelector('.cal-editor-backdrop')) return
  } catch (error) {
    if (mine !== turn) return
    view.innerHTML = `<h1>${esc(t('Calendar'))}</h1><div class="note"><span>${esc(messageOf(error))}</span></div>`
    return
  }
  const now = new Date()
  view.innerHTML = `
    <h1>${esc(t('Calendar'))}</h1>
    <p class="lede">${esc(t('The plan for each day and the regular meetings, kept in .tadori/calendar/ in the project. Click an empty time to add an event, and click an event to edit it. Regular events are edited in recurring.yaml or by an agent with meeting_set.'))}</p>
    <div class="cal-bar">
      <button type="button" class="btn-ghost" data-go="today">${esc(t('Today'))}</button>
      <div class="seg" role="group" aria-label="${esc(t('Move'))}">
        <button type="button" data-go="prev" aria-label="${esc(t('Previous'))}">‹</button>
        <button type="button" data-go="next" aria-label="${esc(t('Next'))}">›</button>
      </div>
      <h2 class="cal-title">${esc(titleOf())}</h2>
      <span class="grow"></span>
      <label class="cal-remind" title="${esc(t('Notify before each event (an event can set its own)'))}">${esc(t('Remind'))}<select data-remind>${REMIND_CHOICES.map(v => `<option value="${v}"${settingValue() === v ? ' selected' : ''}>${esc(remindLabel(v))}</option>`).join('')}</select></label>
      <button type="button" class="btn-primary" data-add>${esc(t('Add an event'))}</button>
      <div class="seg" role="group" aria-label="${esc(t('How to show'))}">
        <button type="button" data-mode="week" aria-pressed="${mode === 'week'}" class="${mode === 'week' ? 'on' : ''}">${esc(t('Week'))}</button>
        <button type="button" data-mode="month" aria-pressed="${mode === 'month'}" class="${mode === 'month' ? 'on' : ''}">${esc(t('Month'))}</button>
      </div>
    </div>
    <div class="panel cal-panel">${mode === 'week' ? weekHtml(range, now) : monthHtml(range, now)}</div>
    <div class="cal-legend">${KINDS.map(k => `<span class="cal-legend-item kind-${k}">${KIND_ICONS[k]}${esc(t(KIND_LABELS[k]))}</span>`).join('')}<span class="cal-legend-item regular">${esc(t('Regular'))}</span></div>`

  view.querySelectorAll('[data-go]').forEach(button => button.addEventListener('click', () => {
    const go = /** @type {HTMLElement} */ (button).dataset.go
    if (go === 'today') anchor = state.today
    else if (mode === 'week') anchor = addDays(anchor, go === 'next' ? 7 : -7)
    else { const d = toDate(`${anchor.slice(0, 7)}-01`); d.setMonth(d.getMonth() + (go === 'next' ? 1 : -1)); anchor = ymd(d) }
    rerender()
  }))
  view.querySelector('[data-remind]')?.addEventListener('change', event => setRemindSetting(/** @type {HTMLSelectElement} */ (event.target).value))
  view.querySelectorAll('[data-mode]').forEach(button => button.addEventListener('click', () => {
    mode = /** @type {HTMLElement} */ (button).dataset.mode === 'month' ? 'month' : 'week'
    rerender()
  }))
  // 月の画面で日付を押すと、その週を開く
  view.querySelectorAll('[data-day]').forEach(button => button.addEventListener('click', () => {
    anchor = /** @type {HTMLElement} */ (button).dataset.day ?? anchor
    mode = 'week'
    rerender()
  }))
  within(view, '[data-add]').addEventListener('click', () => openEditor(view, { date: anchor < from || anchor > to ? from : anchor }, rerender))
  // 週の空いた所を押すと、その時刻（30 分ごと）から予定を足す
  view.querySelectorAll('.cal-slot').forEach(slot => slot.addEventListener('click', event => {
    const el = /** @type {HTMLElement} */ (slot)
    const half = /** @type {MouseEvent} */ (event).offsetY >= HOUR_PX / 2 ? 30 : 0
    openEditor(view, { date: el.dataset.date ?? anchor, start: timeOf(Number(el.dataset.hour) * 60 + half) }, rerender)
  }))
  // 月の日の空いた所を押すと、その日に足す
  view.querySelectorAll('.cal-cell').forEach(cell => cell.addEventListener('click', event => {
    if (event.target !== cell) return
    openEditor(view, { date: /** @type {HTMLElement} */ (cell).dataset.date ?? anchor }, rerender)
  }))
  view.querySelectorAll('.cal-event, .cal-chip').forEach(button => button.addEventListener('click', () => {
    const el = /** @type {HTMLElement} */ (button)
    const date = el.dataset.date ?? ''
    const row = (range.days[date] ?? []).find(r => r.id === el.dataset.event && r.source === el.dataset.source)
    if (!row) return
    if (row.source === 'recurring') { toast(t('{title} is a regular event. Edit it in .tadori/calendar/recurring.yaml or ask an agent (meeting_set)', { title: row.title }), 4000); return }
    openEditor(view, { date, row }, rerender)
  }))
}

/**
 * 予定のフォームを開き、保存・消すを受ける
 * @param {HTMLElement} view
 * @param {{ date: string, row?: DayRow, start?: string }} target
 * @param {() => void} rerender
 */
function openEditor(view, target, rerender) {
  view.querySelector('.cal-editor-backdrop')?.remove()
  view.insertAdjacentHTML('beforeend', editorHtml(target))
  const backdrop = /** @type {HTMLElement} */ (within(view, '.cal-editor-backdrop'))
  const form = /** @type {HTMLFormElement} */ (within(backdrop, 'form'))
  const close = () => { backdrop.remove(); rerender() }
  backdrop.addEventListener('click', event => { if (event.target === backdrop) close() })
  form.addEventListener('keydown', event => { if (event.key === 'Escape') close() })
  within(form, '[data-cancel]').addEventListener('click', close)
  const titleInput = /** @type {HTMLInputElement | null} */ (form.querySelector('input[name="title"]'))
  titleInput?.focus()
  const send = async (/** @type {string} */ path, /** @type {string} */ method, /** @type {unknown} */ body, /** @type {string} */ what) => {
    try {
      const result = await api(path, { method, body: body ?? {} })
      toastCommit(what, result.commit)
      return true
    } catch (error) {
      toast(t('Could not save {what}: {error}', { what, error: messageOf(error) }))
      return false
    }
  }
  form.addEventListener('submit', async event => {
    event.preventDefault()
    const f = new FormData(form)
    const value = (/** @type {string} */ key) => String(f.get(key) ?? '').trim()
    const date = value('date') || target.date
    const body = { title: value('title'), start: value('start'), end: value('end'), kind: value('kind'), issue: value('issue'), who: value('who'), where: value('where'), note: value('note'), remind: value('remind') }
    const base = `/api/calendar/${encodeURIComponent(date)}/events`
    const row = target.row
    // 日付を替えたときは、新しい日に足してから元の日の予定を消す（予定はその日のファイルに置くため）
    const saved = row && date === target.date
      ? await send(`${base}/${encodeURIComponent(row.id)}`, 'PUT', body, t('the event'))
      : await send(base, 'POST', body, t('the event'))
    if (saved && row && date !== target.date) await send(`/api/calendar/${encodeURIComponent(target.date)}/events/${encodeURIComponent(row.id)}`, 'DELETE', {}, t('the event'))
    if (saved) { anchor = date; close() }
  })
  form.querySelector('[data-remove]')?.addEventListener('click', async () => {
    const row = target.row
    if (!row) return
    if (await send(`/api/calendar/${encodeURIComponent(target.date)}/events/${encodeURIComponent(row.id)}`, 'DELETE', {}, t('the removal'))) close()
  })
}
