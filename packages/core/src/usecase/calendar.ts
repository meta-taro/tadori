import { isFor, type Member } from '../domain/people.js'
import { parseDays } from './day-plan.js'

/**
 * 案件のカレンダー：定例（曜日で繰り返す会・昼休みなど）と、日ごとの予定（作業の順・臨時の会・休み）。
 * 置き場所は案件のフォルダの .tadori/calendar/（定例は recurring.yaml、日ごとは YYYY/MM/DD.yaml）。
 * 書くのはエージェントか人。tadori は並べて見せるだけで、予定が済んだか・遅れたかは決めない。
 */

/** 予定の種類（画面の札と色に使う）。work＝作業 / meeting＝会 / break＝休み / other＝そのほか */
export const EVENT_KINDS = ['work', 'meeting', 'break', 'other'] as const
export type EventKind = (typeof EVENT_KINDS)[number]

/** 日ごとの予定の 1 件 */
export interface CalendarEvent {
  /** その日の中で一意（e1・e2…） */
  readonly id: string
  /** 始まり（HH:MM） */
  readonly start: string
  readonly end?: string
  readonly title: string
  readonly kind: EventKind
  /** 結ぶ課題の ID（その課題の行を書いた時刻を並べる） */
  readonly issue?: string
  /** 担当。空なら案件の全員の予定 */
  readonly who?: string
  /** 場所・会議の URL */
  readonly where?: string
  readonly note?: string
  /** 始まりの何分前に知らせるか（0 は知らせない）。無ければ画面の設定の分 */
  readonly remind?: number
}

/** 予定の前に知らせる分の上限（1 日） */
export const MAX_REMIND_MINUTES = 1440

/** 定例の 1 件（曜日で繰り返す） */
export interface RecurringEvent {
  /** カレンダーの中で一意（r1・r2…） */
  readonly id: string
  readonly title: string
  /** 曜日（mon・tue-fri・weekdays・月〜水・金 など） */
  readonly days: string
  readonly start: string
  readonly end?: string
  readonly kind: EventKind
  readonly where?: string
  readonly note?: string
  /** 始まりの何分前に知らせるか（0 は知らせない）。無ければ画面の設定の分 */
  readonly remind?: number
}

/** 1 日分（その日の予定と、その日だけ開かない定例の名前） */
export interface CalendarDay {
  readonly events: readonly CalendarEvent[]
  /** その日は開かない定例の名前（祝日・中止） */
  readonly skip: readonly string[]
}

/** その日の並びの 1 行 */
export interface DayRow {
  /** recurring＝定例から / day＝その日の予定から */
  readonly source: 'recurring' | 'day'
  readonly id: string
  readonly start: string
  readonly end?: string
  readonly title: string
  readonly kind: EventKind
  readonly issue?: string
  readonly who?: string
  readonly where?: string
  readonly note?: string
  /** 始まりの何分前に知らせるか（0 は知らせない）。無ければ画面の設定の分 */
  readonly remind?: number
  /** 課題を結んだ予定で、その日にその課題の 1 日の進行の行を足した・直した時刻（HH:MM・早い順） */
  readonly written?: readonly string[]
}

/** 予定の並びに使う、1 日の進行の行（課題と、足した・直した時刻） */
export interface WrittenLine {
  readonly issue?: string
  readonly updated?: string
}

export interface DayRowsOptions {
  /** 担当で絞る（担当を決めた予定はその人の分だけ。定例と担当の無い予定は誰にでも出す） */
  readonly who?: string
  readonly members?: readonly Member[]
  /** その日の 1 日の進行の行（課題を結んだ予定に、行を書いた時刻を並べる） */
  readonly lines?: readonly WrittenLine[]
}

const weekdayOf = (date: string): number => new Date(`${date}T00:00:00Z`).getUTCDay()
const optional = <K extends string>(key: K, value: string | undefined) => (value ? { [key]: value } as Record<K, string> : {})

/** その日に開く定例（skip の名前は除く） */
export function recurringOn(recurring: readonly RecurringEvent[], date: string, skip: readonly string[] = []): RecurringEvent[] {
  const day = weekdayOf(date)
  return recurring.filter(r => !skip.includes(r.title) && parseDays(r.days).includes(day))
}

/** 定例とその日の予定を、時刻の順に 1 本に並べる（同じ時刻なら会を先に。会の時刻は動かせないため） */
export function dayRows(recurring: readonly RecurringEvent[], day: CalendarDay, date: string, options: DayRowsOptions = {}): DayRow[] {
  const { who, members = [], lines = [] } = options
  const writtenOf = (issue: string) => lines
    .filter(l => l.issue === issue && l.updated?.startsWith(`${date}T`))
    .map(l => (l.updated ?? '').slice(11, 16))
    .sort()
  const fromRecurring: DayRow[] = recurringOn(recurring, date, day.skip).map(r => ({
    source: 'recurring', id: r.id, start: r.start, title: r.title, kind: r.kind,
    ...optional('end', r.end), ...optional('where', r.where), ...optional('note', r.note), ...(r.remind !== undefined ? { remind: r.remind } : {}),
  }))
  const isMine = (e: CalendarEvent) => !who || !e.who || isFor(e.who, who, members)
  const fromDay: DayRow[] = day.events.filter(isMine).map(e => ({
    source: 'day', id: e.id, start: e.start, title: e.title, kind: e.kind,
    ...optional('end', e.end), ...optional('who', e.who), ...optional('where', e.where), ...optional('note', e.note), ...(e.remind !== undefined ? { remind: e.remind } : {}),
    ...(e.issue ? { issue: e.issue, written: writtenOf(e.issue) } : {}),
  }))
  const order = (row: DayRow) => (row.kind === 'meeting' ? 0 : 1)
  return [...fromRecurring, ...fromDay].sort((a, b) => a.start.localeCompare(b.start) || order(a) - order(b))
}
