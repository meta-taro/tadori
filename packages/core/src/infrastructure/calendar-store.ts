import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { Document, parse, Scalar } from 'yaml'
import { EVENT_KINDS, MAX_REMIND_MINUTES, type CalendarDay, type CalendarEvent, type EventKind, type RecurringEvent } from '../usecase/calendar.js'
import { parseDays, TIME_PATTERN } from '../usecase/day-plan.js'
import { MEETINGS_PATH, planPath, readMeetings, readPlan } from './day-plan-store.js'
import { commitFiles, trackedPaths, type CommitResult } from './git.js'
import { t } from '../i18n.js'

/**
 * カレンダーのファイル。案件のフォルダの .tadori/calendar/ に置く。
 *   recurring.yaml        定例（曜日で繰り返す会・昼休みなど）
 *   2026/12/15.yaml       その日の予定・臨時の会・その日だけ開かない定例（skip）
 * 人が手で書いても読める YAML にし、git で残す。0.3.0 の形（.tadori/meetings.tsv・.tadori/daily/*.plan.tsv）も読み、
 * 書くときに YAML へ移して古いファイルを消す（同じ予定が 2 か所に残らないように）。
 */
export const CALENDAR_DIR = '.tadori/calendar'
export const RECURRING_PATH = `${CALENDAR_DIR}/recurring.yaml`

/** その日のファイル（年・月のフォルダの下に 1 日 1 ファイル） */
export const calendarDayPath = (date: string) => `${CALENDAR_DIR}/${date.slice(0, 4)}/${date.slice(5, 7)}/${date.slice(8, 10)}.yaml`

async function readIfExists(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8')
  } catch (error: unknown) {
    // 無いのは「まだ書いていない」だけ。ほかの失敗（権限など）は隠さない
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/** YAML を読む。壊れていれば、どのファイルかを言って誤りにする */
function parseYaml(text: string, path: string): unknown {
  try {
    return parse(text)
  } catch (error: unknown) {
    throw new Error(t('{path} is not valid YAML: {reason}', { path, reason: error instanceof Error ? error.message.split('\n')[0] ?? '' : String(error) }))
  }
}

/** 予定の 1 件の値を読む（文字でなければ文字にする。空は省く） */
const textOf = (value: unknown): string => (value === undefined || value === null ? '' : String(value).trim())

function timeOf(value: unknown, where: string, required: boolean): string {
  const time = textOf(value)
  if (!time && !required) return ''
  if (!TIME_PATTERN.test(time)) throw new Error(t('{where}: the time "{value}" must be HH:MM (24-hour)', { where, value: time }))
  return time
}

function kindOf(value: unknown, where: string): EventKind {
  const kind = textOf(value) || 'work'
  if (!(EVENT_KINDS as readonly string[]).includes(kind)) throw new Error(t('{where}: kind "{value}" must be one of {allowed}', { where, value: kind, allowed: EVENT_KINDS.join(' / ') }))
  return kind as EventKind
}

/** 知らせる分（0〜1 日の整数）。無ければ空 */
function remindOf(value: unknown, where: string): { remind?: number } {
  if (value === undefined || value === null || value === '') return {}
  const minutes = typeof value === 'number' ? value : Number(String(value).trim())
  if (!Number.isInteger(minutes) || minutes < 0 || minutes > MAX_REMIND_MINUTES) throw new Error(t('{where}: remind "{value}" must be minutes from 0 to {max}', { where, value: String(value), max: MAX_REMIND_MINUTES }))
  return { remind: minutes }
}

const optional = (key: string, value: unknown) => (textOf(value) ? { [key]: textOf(value) } : {})

function eventOf(raw: unknown, path: string, index: number): CalendarEvent {
  if (!isRecord(raw)) throw new Error(t('{path}: event {n} must be a mapping (id, start, title, …)', { path, n: index + 1 }))
  const id = textOf(raw.id) || `e${index + 1}`
  const where = `${path}, ${id}`
  const title = textOf(raw.title)
  if (!title) throw new Error(t('{where}: title is required', { where }))
  return {
    id, start: timeOf(raw.start, where, true), ...(textOf(raw.end) ? { end: timeOf(raw.end, where, false) } : {}), title, kind: kindOf(raw.kind, where),
    ...optional('issue', raw.issue), ...optional('who', raw.who), ...optional('where', raw.where), ...optional('note', raw.note), ...remindOf(raw.remind, where),
  }
}

function recurringOf(raw: unknown, path: string, index: number): RecurringEvent {
  if (!isRecord(raw)) throw new Error(t('{path}: event {n} must be a mapping (id, start, title, …)', { path, n: index + 1 }))
  const id = textOf(raw.id) || `r${index + 1}`
  const where = `${path}, ${id}`
  const title = textOf(raw.title)
  if (!title) throw new Error(t('{where}: title is required', { where }))
  const days = textOf(raw.days)
  try {
    parseDays(days)
  } catch (error: unknown) {
    throw new Error(`${where}: ${error instanceof Error ? error.message : String(error)}`)
  }
  return {
    id, title, days, start: timeOf(raw.start, where, true), ...(textOf(raw.end) ? { end: timeOf(raw.end, where, false) } : {}),
    kind: textOf(raw.kind) ? kindOf(raw.kind, where) : 'meeting', ...optional('where', raw.where), ...optional('note', raw.note), ...remindOf(raw.remind, where),
  }
}

/** 0.3.0 の meetings.tsv の、その日の行（臨時の会と休み） */
async function legacyDay(dir: string, date: string): Promise<CalendarDay> {
  const dated = (await readMeetings(dir)).filter(m => m.date === date)
  const plan = await readPlan(dir, date)
  return {
    skip: dated.filter(m => !m.time).map(m => m.name),
    events: [
      ...plan.map(p => ({ id: p.id, start: p.time, ...(p.end ? { end: p.end } : {}), title: p.text, kind: 'work' as const, ...(p.issue ? { issue: p.issue } : {}), ...(p.who ? { who: p.who } : {}) })),
      ...dated.filter(m => m.time).map((m, i) => ({ id: `m${i + 1}`, start: m.time, ...(m.end ? { end: m.end } : {}), title: m.name, kind: 'meeting' as const, ...(m.note ? { note: m.note } : {}) })),
    ],
  }
}

/** その日の予定を読む。YAML があればそれだけ、無ければ 0.3.0 の形を読む。どちらも無い日は空 */
export async function readCalendarDay(dir: string, date: string): Promise<CalendarDay> {
  const path = calendarDayPath(date)
  const text = await readIfExists(join(dir, path))
  if (text === null) return legacyDay(dir, date)
  const data = parseYaml(text, path)
  if (data === null || data === undefined) return { events: [], skip: [] }
  if (!isRecord(data)) throw new Error(t('{path} must be a mapping with events and skip', { path }))
  const events = Array.isArray(data.events) ? data.events.map((e, i) => eventOf(e, path, i)) : []
  const skip = Array.isArray(data.skip) ? data.skip.map(textOf).filter(Boolean) : []
  return { events, skip }
}

/** 定例を読む。YAML があればそれだけ、無ければ 0.3.0 の meetings.tsv の曜日の行 */
export async function readRecurring(dir: string): Promise<RecurringEvent[]> {
  const text = await readIfExists(join(dir, RECURRING_PATH))
  if (text === null) {
    return (await readMeetings(dir)).filter(m => m.days).map((m, i) => ({
      id: `r${i + 1}`, title: m.name, days: m.days ?? '', start: m.time, ...(m.end ? { end: m.end } : {}), kind: 'meeting' as const, ...(m.note ? { note: m.note } : {}),
    }))
  }
  const data = parseYaml(text, RECURRING_PATH)
  if (data === null || data === undefined) return []
  if (!isRecord(data)) throw new Error(t('{path} must be a mapping with recurring', { path: RECURRING_PATH }))
  return Array.isArray(data.recurring) ? data.recurring.map((r, i) => recurringOf(r, RECURRING_PATH, i)) : []
}

/** 時刻は引用符で書く（YAML 1.1 の読み手が 09:30 を 60 進の数として読まないように） */
const quoted = (value: string) => Object.assign(new Scalar(value), { type: Scalar.QUOTE_DOUBLE })

const eventNode = (e: CalendarEvent | RecurringEvent) => ({
  id: e.id, ...('title' in e ? { title: e.title } : {}), ...('days' in e ? { days: e.days } : {}),
  start: quoted(e.start), ...(e.end ? { end: quoted(e.end) } : {}), kind: e.kind,
  ...('issue' in e && e.issue ? { issue: e.issue } : {}), ...('who' in e && e.who ? { who: e.who } : {}),
  ...(e.where ? { where: e.where } : {}), ...(e.note ? { note: e.note } : {}), ...(e.remind !== undefined ? { remind: e.remind } : {}),
})

function yamlText(comment: string, body: Record<string, unknown>): string {
  const doc = new Document(body)
  doc.commentBefore = comment
  return doc.toString({ lineWidth: 0 })
}

async function writeYaml(dir: string, path: string, text: string): Promise<void> {
  await mkdir(dirname(join(dir, path)), { recursive: true })
  await writeFile(join(dir, path), text, 'utf8')
}

/** 古い形のファイルを消し、git が追っていたものだけを commit に入れる */
async function removeLegacy(dir: string, paths: readonly string[]): Promise<string[]> {
  const tracked = await trackedPaths(dir, paths)
  await Promise.all(paths.map(p => rm(join(dir, p), { force: true })))
  return tracked
}

const dayBody = (day: CalendarDay) => ({ ...(day.skip.length ? { skip: [...day.skip] } : {}), events: day.events.map(eventNode) })
const DAY_COMMENT = ' その日の予定（tadori のカレンダー）。エージェントか人が書く。kind: work / meeting / break / other。skip はその日だけ開かない定例の名前'

/** その日の予定を YAML で書き、案件が git リポジトリなら commit する（push はしない）。0.3.0 のその日の予定のファイルは消す */
export async function writeCalendarDay(dir: string, date: string, day: CalendarDay, message: string): Promise<CommitResult> {
  const path = calendarDayPath(date)
  await writeYaml(dir, path, yamlText(DAY_COMMENT, dayBody(day)))
  const removed = await removeLegacy(dir, [planPath(date)])
  return commitFiles(dir, [path, ...removed], message)
}

/**
 * 定例を YAML で書き、案件が git リポジトリなら commit する（push はしない）。
 * 0.3.0 の meetings.tsv があれば、日付の行（臨時の会と休み）をそれぞれの日の YAML へ移してから消す
 */
export async function writeRecurring(dir: string, recurring: readonly RecurringEvent[], message: string): Promise<CommitResult> {
  const legacyDates = [...new Set((await readMeetings(dir)).flatMap(m => (m.date ? [m.date] : [])))]
  const movedDays: string[] = []
  const movedPlans: string[] = []
  for (const date of legacyDates) {
    // その日の YAML がまだ無い日だけ移す（YAML がある日は、YAML のほうが新しい）
    if ((await readIfExists(join(dir, calendarDayPath(date)))) !== null) continue
    await writeYaml(dir, calendarDayPath(date), yamlText(DAY_COMMENT, dayBody(await legacyDay(dir, date))))
    movedDays.push(calendarDayPath(date))
    movedPlans.push(planPath(date))
  }
  await writeYaml(dir, RECURRING_PATH, yamlText(' 定例（tadori のカレンダー）。days は mon・tue-fri・weekdays・月〜水・金 など。kind: meeting / break / work / other', { recurring: recurring.map(eventNode) }))
  const removed = await removeLegacy(dir, [MEETINGS_PATH, ...movedPlans])
  return commitFiles(dir, [RECURRING_PATH, ...movedDays, ...removed], message)
}
