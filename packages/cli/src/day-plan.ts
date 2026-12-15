import './i18n.js'
import { meetingsOn, parseDays, readMeetings, readPlan, t, TIME_PATTERN, writeMeetings, writePlan, type CommitResult, type Meeting, type PlanItem } from '@tadori/core'
import { DailyInputError, inTurn } from './daily.js'

/**
 * 1 日の予定（朝に置く「今日はこの順で進める」表）と、会のカレンダー（定例・臨時・休み）を書く口。
 * 画面・MCP・CLI から使う。予定を書くのはエージェントか人で、tadori は並べて見せるだけ（済んだかは決めない）。
 */

/** 1 日に置ける予定の数（読み上げられる長さに収めるため） */
const MAX_PLAN_ITEMS = 40
const MAX_TEXT = 200
/** 会のカレンダーに置ける行の数 */
const MAX_MEETINGS = 200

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

const isDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`))

/** 会の 1 行を見分ける鍵（名前と、曜日か日付） */
const sameSlot = (a: Pick<Meeting, 'name' | 'days' | 'date'>, b: Pick<Meeting, 'name' | 'days' | 'date'>) =>
  a.name === b.name && (a.days ?? '') === (b.days ?? '') && (a.date ?? '') === (b.date ?? '')

/** 会の入力（名前と、曜日か日付のどちらか 1 つ）を読む */
function slotOf(input: unknown): Pick<Meeting, 'name' | 'days' | 'date'> {
  if (!isRecord(input)) throw new DailyInputError(t('Send the meeting as an object'))
  const name = textField(input, 'name')
  const days = field(input, 'days')
  const date = field(input, 'date')
  if (!days === !date) throw new DailyInputError(t('Give either days (a regular meeting) or date (one day only), not both'))
  if (date && !isDate(date)) throw new DailyInputError(t('Give date as YYYY-MM-DD'))
  if (days) {
    try {
      parseDays(days)
    } catch (error: unknown) {
      throw new DailyInputError(error instanceof Error ? error.message : String(error))
    }
  }
  return { name, ...(days ? { days } : {}), ...(date ? { date } : {}) }
}

/**
 * 会を足す。同じ名前で同じ曜日（か日付）の行があれば置き換える。
 * 日付の行で time を空にすると、その日は同じ名前の定例を開かない（祝日・中止）
 */
async function setMeetingNow(dir: string, input: unknown): Promise<{ meeting: Meeting; commit: CommitResult }> {
  const slot = slotOf(input)
  const body = input as Record<string, unknown>
  // 定例は時刻が要る。日付の行は、空なら「その日は休み」
  const time = timeField(body, 'time', !slot.date)
  const end = timeField(body, 'end', false)
  if (end && time && end <= time) throw new DailyInputError(t('end ({end}) must be after time ({time})', { end, time }))
  const note = field(body, 'note')
  const meeting: Meeting = { ...slot, time, ...(end ? { end } : {}), ...(note ? { note } : {}) }
  const current = await readMeetings(dir)
  const replaced = current.some(m => sameSlot(m, meeting))
  if (!replaced && current.length >= MAX_MEETINGS) throw new DailyInputError(t('Too many meetings (up to {max}). Remove meetings that have passed', { max: MAX_MEETINGS }))
  const next = replaced ? current.map(m => (sameSlot(m, meeting) ? meeting : m)) : [...current, meeting]
  const when = meeting.days ?? meeting.date ?? ''
  const message = !time ? t('No {name} on {date}', { name: meeting.name, date: when }) : t('Set meeting {name} ({when} {time})', { name: meeting.name, when, time })
  return { meeting, commit: await writeMeetings(dir, next, message) }
}

/** 会の 1 行（名前と、曜日か日付）を消す */
async function removeMeetingNow(dir: string, input: unknown): Promise<{ commit: CommitResult }> {
  const slot = slotOf(input)
  const current = await readMeetings(dir)
  if (!current.some(m => sameSlot(m, slot))) throw new DailyInputError(t('No meeting {name} on {when}', { name: slot.name, when: slot.days ?? slot.date ?? '' }), 404)
  const when = slot.days ?? slot.date ?? ''
  return { commit: await writeMeetings(dir, current.filter(m => !sameSlot(m, slot)), t('Remove meeting {name} ({when})', { name: slot.name, when })) }
}

/** 予定の 1 件を読む（ID は置くときに時刻の順で p1・p2… と振る） */
function planItemOf(raw: unknown, index: number): Omit<PlanItem, 'id'> {
  if (!isRecord(raw)) throw new DailyInputError(t('Item {n} of the plan must be an object', { n: index + 1 }))
  const time = timeField(raw, 'time', true)
  const end = timeField(raw, 'end', false)
  if (end && end <= time) throw new DailyInputError(t('end ({end}) must be after time ({time})', { end, time }))
  const issue = field(raw, 'issue')
  const who = field(raw, 'who')
  return { time, ...(end ? { end } : {}), text: textField(raw, 'text'), ...(issue ? { issue } : {}), ...(who ? { who } : {}) }
}

/** その日の予定を丸ごと置き換える（空の並びで消す） */
async function setPlanNow(dir: string, date: string, input: unknown): Promise<{ plan: PlanItem[]; commit: CommitResult }> {
  if (!isRecord(input) || !Array.isArray(input.items)) throw new DailyInputError(t('Send the plan as items: an array of { time, text, end?, issue?, who? }'))
  if (input.items.length > MAX_PLAN_ITEMS) throw new DailyInputError(t('Too many plan items (up to {max})', { max: MAX_PLAN_ITEMS }))
  const items = input.items.map(planItemOf)
  // 時刻の順に並べてから ID を振る（同じ時刻は渡した順のまま）
  const plan = [...items].sort((a, b) => a.time.localeCompare(b.time)).map((item, i) => ({ id: `p${i + 1}`, ...item }))
  const message = plan.length ? t('Set the plan for {date} ({n} items)', { date, n: plan.length }) : t('Clear the plan for {date}', { date })
  return { plan, commit: await writePlan(dir, date, plan, message) }
}

// 会のカレンダーと予定も、1 日の進行と同じ順番待ちに並べる（読んで直して書くので、重なると前の変更が消える）
export const setMeeting = (dir: string, input: unknown): ReturnType<typeof setMeetingNow> => inTurn(dir, () => setMeetingNow(dir, input))
export const removeMeeting = (dir: string, input: unknown): ReturnType<typeof removeMeetingNow> => inTurn(dir, () => removeMeetingNow(dir, input))
export const setPlan = (dir: string, date: string, input: unknown): ReturnType<typeof setPlanNow> => inTurn(dir, () => setPlanNow(dir, date, input))

const meetingLine = (m: Meeting) => `${m.time}${m.end ? `–${m.end}` : ''} ${m.name}${m.note ? ` (${m.note})` : ''}`

/** その日の会と、カレンダーに置いてある行の全部（エージェントと定時の起動が読む文） */
export async function meetingsText(dir: string, date: string): Promise<string> {
  const all = await readMeetings(dir)
  if (!all.length) return t('No meetings are set. Add regular meetings with meeting_set (name, days, time)')
  const today = meetingsOn(all, date)
  const head = today.length ? t('Meetings on {date}:\n{lines}', { date, lines: today.map(m => `- ${meetingLine(m)}`).join('\n') }) : t('No meetings on {date}', { date })
  const rows = all.map(m => `- ${m.name} · ${m.days ?? m.date ?? ''} · ${m.time || t('none that day')}${m.end ? `–${m.end}` : ''}${m.note ? ` · ${m.note}` : ''}`)
  return `${head}\n\n${t('All meetings ({file}):', { file: '.tadori/meetings.tsv' })}\n${rows.join('\n')}`
}

/** その日の会（時刻の順）。定時の起動（会の前に知らせる仕組み）が JSON で読む */
export async function meetingsOf(dir: string, date: string): Promise<Meeting[]> {
  return meetingsOn(await readMeetings(dir), date)
}

