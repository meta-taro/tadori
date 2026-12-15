import './i18n.js'
import { dayRows, EVENT_KINDS, MAX_REMIND_MINUTES, parseDays, readCalendarDay, readRecurring, t, TIME_PATTERN, writeCalendarDay, writeRecurring, type CalendarDay, type CalendarEvent, type CommitResult, type DayRow, type EventKind, type RecurringEvent } from '@tadori/core'
import { DailyInputError, inTurn, isDay } from './daily.js'

/**
 * 案件のカレンダー（定例と日ごとの予定）を書く口。画面・MCP・CLI から使う。置き場所は .tadori/calendar/（YAML）。
 * 予定を書くのはエージェントか人で、tadori は並べて見せるだけ（済んだかは決めない）。
 * MCP の daily_plan・meeting_set・meeting_remove は 0.3.0 と同じ渡し方のまま、YAML のカレンダーに書く。
 */

/** 1 日に置ける予定の数（読み上げられる長さに収めるため） */
const MAX_EVENTS = 40
const MAX_TEXT = 200
/** 定例の数 */
const MAX_RECURRING = 100
/** 週・月の画面が一度に読む日数（月の画面の 6 週ぶん） */
const MAX_RANGE_DAYS = 42

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

function field(body: Record<string, unknown>, key: string): string {
  const value = body[key]
  if (value === undefined || value === null) return ''
  if (typeof value !== 'string') throw new DailyInputError(t('{key} must be a string', { key }))
  return value.trim().replace(/[\t\r\n]+/g, ' ')
}

function timeField(body: Record<string, unknown>, key: string, required: boolean): string {
  const value = field(body, key)
  if (!value) {
    if (required) throw new DailyInputError(t('{key} is required', { key }))
    return ''
  }
  if (!TIME_PATTERN.test(value)) throw new DailyInputError(t('{key} "{value}" must be HH:MM (24-hour, e.g. 09:30)', { key, value }))
  return value
}

function textField(body: Record<string, unknown>, key: string): string {
  const value = field(body, key)
  if (!value) throw new DailyInputError(t('{key} is required', { key }))
  if (value.length > MAX_TEXT) throw new DailyInputError(t('{key} is too long (up to {max} characters)', { key, max: MAX_TEXT }))
  return value
}

function kindField(body: Record<string, unknown>, fallback: EventKind): EventKind {
  const kind = field(body, 'kind') || fallback
  if (!(EVENT_KINDS as readonly string[]).includes(kind)) throw new DailyInputError(t('kind "{value}" must be one of {allowed}', { value: kind, allowed: EVENT_KINDS.join(' / ') }))
  return kind as EventKind
}

/** 前に知らせる分（0〜1 日の整数。数でも "15" でもよい）。空なら無し */
function remindField(body: Record<string, unknown>): { remind?: number } {
  const value = body.remind
  if (value === undefined || value === null || value === '') return {}
  const minutes = typeof value === 'number' ? value : typeof value === 'string' ? Number(value.trim()) : Number.NaN
  if (!Number.isInteger(minutes) || minutes < 0 || minutes > MAX_REMIND_MINUTES) throw new DailyInputError(t('remind must be minutes from 0 to {max}', { max: MAX_REMIND_MINUTES }))
  return { remind: minutes }
}

function checkSpan(start: string, end: string): void {
  if (end && start && end <= start) throw new DailyInputError(t('end ({end}) must be after time ({time})', { end, time: start }))
}

/** 予定の 1 件を読む（id は呼ぶ側が振る）。start は time と書いてもよい（0.3.0 の daily_plan の渡し方） */
function eventInput(raw: unknown, fallbackKind: EventKind, label: string): Omit<CalendarEvent, 'id'> {
  if (!isRecord(raw)) throw new DailyInputError(t('{what} must be an object', { what: label }))
  const start = timeField(raw, raw.start !== undefined ? 'start' : 'time', true)
  const end = timeField(raw, 'end', false)
  checkSpan(start, end)
  const title = textField(raw, raw.title !== undefined ? 'title' : 'text')
  const issue = field(raw, 'issue')
  const who = field(raw, 'who')
  const where = field(raw, 'where')
  const note = field(raw, 'note')
  return { start, ...(end ? { end } : {}), title, kind: kindField(raw, fallbackKind), ...(issue ? { issue } : {}), ...(who ? { who } : {}), ...(where ? { where } : {}), ...(note ? { note } : {}), ...remindField(raw) }
}

/** 空いている次の番号（e1・e2…）。消した番号は使い回さない（画面やエージェントが前の番号で指していても、別の予定を直さないように） */
const nextId = (prefix: string, ids: readonly string[]) => `${prefix}${Math.max(0, ...ids.map(id => (id.startsWith(prefix) ? Number(id.slice(prefix.length)) || 0 : 0))) + 1}`

const byStart = (a: CalendarEvent, b: CalendarEvent) => a.start.localeCompare(b.start)

// ---- その日の予定（1 件ずつ） ----

async function addEventNow(dir: string, date: string, input: unknown): Promise<{ event: CalendarEvent; commit: CommitResult }> {
  const day = await readCalendarDay(dir, date)
  if (day.events.length >= MAX_EVENTS) throw new DailyInputError(t('Too many plan items (up to {max})', { max: MAX_EVENTS }))
  const event = { id: nextId('e', day.events.map(e => e.id)), ...eventInput(input, 'work', t('The event')) }
  const commit = await writeCalendarDay(dir, date, { ...day, events: [...day.events, event].sort(byStart) }, t('Add {title} to the calendar ({date} {time})', { title: event.title, date, time: event.start }))
  return { event, commit }
}

async function updateEventNow(dir: string, date: string, id: string, input: unknown): Promise<{ event: CalendarEvent; commit: CommitResult }> {
  if (!isRecord(input)) throw new DailyInputError(t('{what} must be an object', { what: t('The event') }))
  const day = await readCalendarDay(dir, date)
  const current = day.events.find(e => e.id === id)
  if (!current) throw new DailyInputError(t('No event {id} on {date}', { id, date }), 404)
  // 渡した項目だけを替える（空の文字は消す。start と title は消せない）
  const merged = { ...current, ...Object.fromEntries(Object.entries(input).filter(([, v]) => v !== undefined)) } as Record<string, unknown>
  const event = { id, ...eventInput(merged, current.kind, t('The event')) }
  const commit = await writeCalendarDay(dir, date, { ...day, events: day.events.map(e => (e.id === id ? event : e)).sort(byStart) }, t('Edit {title} in the calendar ({date})', { title: event.title, date }))
  return { event, commit }
}

async function removeEventNow(dir: string, date: string, id: string): Promise<{ commit: CommitResult }> {
  const day = await readCalendarDay(dir, date)
  const current = day.events.find(e => e.id === id)
  if (!current) throw new DailyInputError(t('No event {id} on {date}', { id, date }), 404)
  return { commit: await writeCalendarDay(dir, date, { ...day, events: day.events.filter(e => e.id !== id) }, t('Remove {title} from the calendar ({date})', { title: current.title, date })) }
}

/** その日の作業の予定（会以外）を丸ごと置き換える（空の並びで消す）。会と skip は残す */
async function setPlanNow(dir: string, date: string, input: unknown): Promise<{ plan: CalendarEvent[]; commit: CommitResult }> {
  if (!isRecord(input) || !Array.isArray(input.items)) throw new DailyInputError(t('Send the plan as items: an array of { time, text, end?, issue?, who? }'))
  if (input.items.length > MAX_EVENTS) throw new DailyInputError(t('Too many plan items (up to {max})', { max: MAX_EVENTS }))
  const items = input.items.map((raw, i) => eventInput(raw, 'work', t('Item {n} of the plan', { n: i + 1 })))
  const day = await readCalendarDay(dir, date)
  const meetings = day.events.filter(e => e.kind === 'meeting')
  const used = meetings.map(e => e.id)
  const plan = items.filter(i => i.kind !== 'meeting').sort((a, b) => a.start.localeCompare(b.start)).reduce<CalendarEvent[]>((list, item) => [...list, { id: nextId('e', [...used, ...list.map(e => e.id)]), ...item }], [])
  const message = plan.length ? t('Set the plan for {date} ({n} items)', { date, n: plan.length }) : t('Clear the plan for {date}', { date })
  return { plan, commit: await writeCalendarDay(dir, date, { ...day, events: [...meetings, ...plan].sort(byStart) }, message) }
}

// ---- 会（0.3.0 の meeting_set の渡し方：name と、曜日か日付） ----

/** 会の入力（名前と、曜日か日付のどちらか 1 つ）を読む */
function slotOf(input: unknown): { title: string; days?: string; date?: string } {
  if (!isRecord(input)) throw new DailyInputError(t('Send the meeting as an object'))
  const title = textField(input, input.title !== undefined ? 'title' : 'name')
  const days = field(input, 'days')
  const date = field(input, 'date')
  if (!days === !date) throw new DailyInputError(t('Give either days (a regular meeting) or date (one day only), not both'))
  if (date && !isDay(date)) throw new DailyInputError(t('Give date as YYYY-MM-DD'))
  if (days) {
    try {
      parseDays(days)
    } catch (error: unknown) {
      throw new DailyInputError(error instanceof Error ? error.message : String(error))
    }
  }
  return { title, ...(days ? { days } : {}), ...(date ? { date } : {}) }
}

/** 定例を足す・置き換える（同じ名前と曜日の行を置き換える） */
async function setRecurring(dir: string, title: string, days: string, body: Record<string, unknown>): Promise<{ when: string; commit: CommitResult }> {
  const start = timeField(body, body.start !== undefined ? 'start' : 'time', true)
  const end = timeField(body, 'end', false)
  checkSpan(start, end)
  const where = field(body, 'where')
  const note = field(body, 'note')
  const current = await readRecurring(dir)
  const same = current.find(r => r.title === title && r.days === days)
  if (!same && current.length >= MAX_RECURRING) throw new DailyInputError(t('Too many meetings (up to {max}). Remove meetings that have passed', { max: MAX_RECURRING }))
  const event: RecurringEvent = { id: same?.id ?? nextId('r', current.map(r => r.id)), title, days, start, ...(end ? { end } : {}), kind: kindField(body, 'meeting'), ...(where ? { where } : {}), ...(note ? { note } : {}), ...remindField(body) }
  const next = same ? current.map(r => (r.id === same.id ? event : r)) : [...current, event]
  return { when: `${days} ${start}`, commit: await writeRecurring(dir, next, t('Set meeting {name} ({when} {time})', { name: title, when: days, time: start })) }
}

/** その日だけの会を足す・置き換える。時刻が空なら、その日は同じ名前の定例を開かない（skip） */
async function setDated(dir: string, title: string, date: string, body: Record<string, unknown>): Promise<{ when: string; commit: CommitResult }> {
  const start = timeField(body, body.start !== undefined ? 'start' : 'time', false)
  const day = await readCalendarDay(dir, date)
  if (!start) {
    const skip = day.skip.includes(title) ? day.skip : [...day.skip, title]
    return { when: `${date} ${t('none that day')}`, commit: await writeCalendarDay(dir, date, { ...day, skip }, t('No {name} on {date}', { name: title, date })) }
  }
  const same = day.events.find(e => e.kind === 'meeting' && e.title === title)
  const event = { id: same?.id ?? nextId('e', day.events.map(e => e.id)), ...eventInput({ ...body, title, kind: 'meeting' }, 'meeting', t('The meeting')) }
  const events = same ? day.events.map(e => (e.id === same.id ? event : e)) : [...day.events, event]
  return { when: `${date} ${start}`, commit: await writeCalendarDay(dir, date, { ...day, events: events.sort(byStart) }, t('Set meeting {name} ({when} {time})', { name: title, when: date, time: start })) }
}

async function setMeetingNow(dir: string, input: unknown): Promise<{ title: string; when: string; commit: CommitResult }> {
  const slot = slotOf(input)
  const body = input as Record<string, unknown>
  const done = slot.days ? await setRecurring(dir, slot.title, slot.days, body) : await setDated(dir, slot.title, slot.date ?? '', body)
  return { title: slot.title, ...done }
}

async function removeMeetingNow(dir: string, input: unknown): Promise<{ commit: CommitResult }> {
  const slot = slotOf(input)
  if (slot.days) {
    const current = await readRecurring(dir)
    if (!current.some(r => r.title === slot.title && r.days === slot.days)) throw new DailyInputError(t('No meeting {name} on {when}', { name: slot.title, when: slot.days }), 404)
    return { commit: await writeRecurring(dir, current.filter(r => !(r.title === slot.title && r.days === slot.days)), t('Remove meeting {name} ({when})', { name: slot.title, when: slot.days })) }
  }
  const date = slot.date ?? ''
  const day = await readCalendarDay(dir, date)
  const hasEvent = day.events.some(e => e.kind === 'meeting' && e.title === slot.title)
  if (!hasEvent && !day.skip.includes(slot.title)) throw new DailyInputError(t('No meeting {name} on {when}', { name: slot.title, when: date }), 404)
  // その日の会を消す。休み（skip）だけなら、休みを外して定例を戻す
  const next: CalendarDay = { events: day.events.filter(e => !(e.kind === 'meeting' && e.title === slot.title)), skip: day.skip.filter(s => s !== slot.title) }
  return { commit: await writeCalendarDay(dir, date, next, t('Remove meeting {name} ({when})', { name: slot.title, when: date })) }
}

// 予定も、1 日の進行と同じ順番待ちに並べる（読んで直して書くので、重なると前の変更が消える）
export const addEvent = (dir: string, date: string, input: unknown): ReturnType<typeof addEventNow> => inTurn(dir, () => addEventNow(dir, date, input))
export const updateEvent = (dir: string, date: string, id: string, input: unknown): ReturnType<typeof updateEventNow> => inTurn(dir, () => updateEventNow(dir, date, id, input))
export const removeEvent = (dir: string, date: string, id: string): ReturnType<typeof removeEventNow> => inTurn(dir, () => removeEventNow(dir, date, id))
export const setPlan = (dir: string, date: string, input: unknown): ReturnType<typeof setPlanNow> => inTurn(dir, () => setPlanNow(dir, date, input))
export const setMeeting = (dir: string, input: unknown): ReturnType<typeof setMeetingNow> => inTurn(dir, () => setMeetingNow(dir, input))
export const removeMeeting = (dir: string, input: unknown): ReturnType<typeof removeMeetingNow> => inTurn(dir, () => removeMeetingNow(dir, input))

// ---- 読む ----

/** 週・月の画面に、日ごとの並び（定例を含む）をまとめて返す */
export async function calendarRange(dir: string, from: string, to: string, who?: string): Promise<{ days: Record<string, DayRow[]>; recurring: RecurringEvent[] }> {
  if (!isDay(from) || !isDay(to) || to < from) throw new DailyInputError(t('Give from and to as YYYY-MM-DD (from on or before to)'))
  const dates: string[] = []
  for (let d = new Date(`${from}T00:00:00Z`); d.toISOString().slice(0, 10) <= to; d.setUTCDate(d.getUTCDate() + 1)) {
    dates.push(d.toISOString().slice(0, 10))
    if (dates.length > MAX_RANGE_DAYS) throw new DailyInputError(t('Read up to {max} days at a time', { max: MAX_RANGE_DAYS }))
  }
  const recurring = await readRecurring(dir)
  const days = await Promise.all(dates.map(async date => [date, dayRows(recurring, await readCalendarDay(dir, date), date, who ? { who } : {})] as const))
  return { days: Object.fromEntries(days), recurring }
}

const meetingLine = (r: DayRow) => `${r.start}${r.end ? `–${r.end}` : ''} ${r.title}${r.where ? ` (${r.where})` : ''}${r.note ? ` (${r.note})` : ''}`

/** その日の会と、定例の全部（エージェントと定時の起動が読む文） */
export async function meetingsText(dir: string, date: string): Promise<string> {
  const recurring = await readRecurring(dir)
  const day = await readCalendarDay(dir, date)
  if (!recurring.length && !day.events.length) return t('No meetings are set. Add regular meetings with meeting_set (name, days, time)')
  const today = dayRows(recurring, day, date).filter(r => r.kind === 'meeting')
  const head = today.length ? t('Meetings on {date}:\n{lines}', { date, lines: today.map(r => `- ${meetingLine(r)}`).join('\n') }) : t('No meetings on {date}', { date })
  const skipped = day.skip.length ? `\n${t('Not held that day: {names}', { names: day.skip.join(', ') })}` : ''
  const rows = recurring.map(r => `- ${r.title} · ${r.days} · ${r.start}${r.end ? `–${r.end}` : ''} · ${r.kind}${r.where ? ` · ${r.where}` : ''}`)
  return `${head}${skipped}\n\n${t('All meetings ({file}):', { file: '.tadori/calendar/recurring.yaml' })}\n${rows.join('\n')}`
}

/** その日の会（時刻の順）。定時の起動（会の前に知らせる仕組み）が JSON で読む */
export async function meetingsOf(dir: string, date: string): Promise<Array<{ name: string; time: string; end?: string; where?: string; note?: string }>> {
  const rows = dayRows(await readRecurring(dir), await readCalendarDay(dir, date), date).filter(r => r.kind === 'meeting')
  return rows.map(r => ({ name: r.title, time: r.start, ...(r.end ? { end: r.end } : {}), ...(r.where ? { where: r.where } : {}), ...(r.note ? { note: r.note } : {}) }))
}

