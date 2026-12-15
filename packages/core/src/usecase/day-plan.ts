import { isFor, type Member } from '../domain/people.js'
import { t } from '../i18n.js'

/**
 * 1 日の予定（朝に「今日はこの順で進める」と時刻つきで並べる表）と、会のカレンダー。
 * 1 日の進行（出来事を書き足していく記録）とは別に持つ。予定を書くのはエージェントか人で、tadori は並べて見せるだけ。
 * 予定と実際のずれは、課題を結んだ予定に「その課題の行を書いた時刻」を並べて見せる（済んだか・遅れたかは決めない）。
 */

/**
 * 会の 1 行。定例は days（曜日）、臨時は date（その日だけ）。
 * date があって time が空の行は「その日は同じ名前の定例を開かない」（祝日・中止）。
 */
export interface Meeting {
  readonly name: string
  /** 曜日（mon・tue-fri・月〜水・金・平日・毎日 など）。date と一緒には書かない */
  readonly days?: string
  /** その日だけの会・休み（YYYY-MM-DD） */
  readonly date?: string
  /** 始まり（HH:MM）。date の行で空なら休み */
  readonly time: string
  /** 終わり（HH:MM）。書かなくてもよい */
  readonly end?: string
  /** 会の場所・URL・一言など */
  readonly note?: string
}

/** 予定の 1 件 */
export interface PlanItem {
  /** その日の中で一意（p1・p2…） */
  readonly id: string
  /** 始める時刻（HH:MM） */
  readonly time: string
  readonly end?: string
  readonly text: string
  /** 結ぶ課題の ID（その課題の行を書いた時刻を並べる） */
  readonly issue?: string
  /** 担当。空なら案件の全員の予定 */
  readonly who?: string
}

/** 予定の並びの 1 行（予定か会） */
export interface TimelineRow {
  readonly kind: 'plan' | 'meeting'
  /** 予定の ID（会には無い） */
  readonly id?: string
  readonly time: string
  readonly end?: string
  readonly text: string
  readonly issue?: string
  readonly who?: string
  readonly note?: string
  /** 課題を結んだ予定で、その日にその課題の 1 日の進行の行を足した・直した時刻（HH:MM・早い順） */
  readonly written?: readonly string[]
}

export const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/

const DAY_NAMES: Readonly<Record<string, number>> = {
  sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6,
  sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6,
  日: 0, 月: 1, 火: 2, 水: 3, 木: 4, 金: 5, 土: 6,
}
const DAY_WORDS: Readonly<Record<string, readonly number[]>> = {
  weekdays: [1, 2, 3, 4, 5], 平日: [1, 2, 3, 4, 5], daily: [0, 1, 2, 3, 4, 5, 6], everyday: [0, 1, 2, 3, 4, 5, 6], 毎日: [0, 1, 2, 3, 4, 5, 6],
}

function dayOf(word: string, whole: string): number {
  const day = DAY_NAMES[word.toLowerCase().replace(/曜日?$/, '')]
  if (day === undefined) throw new Error(t('Cannot read the day "{word}" in "{days}". Write days like mon, tue-fri or weekdays', { word, days: whole }))
  return day
}

/** 曜日の書き方を、曜日の番号（0＝日曜）の並びにする。読めなければ誤り（黙って会を落とさない） */
export function parseDays(days: string): number[] {
  const parts = days.split(/[,、・\s]+/).map(p => p.trim()).filter(Boolean)
  if (!parts.length) throw new Error(t('Write the days of a regular meeting (for example mon, tue-fri or weekdays)'))
  const found = new Set<number>()
  for (const part of parts) {
    const word = DAY_WORDS[part.toLowerCase()]
    if (word) { word.forEach(d => found.add(d)); continue }
    const [from, to, ...rest] = part.split(/[-〜~]/)
    if (rest.length) throw new Error(t('Cannot read the day "{word}" in "{days}". Write days like mon, tue-fri or weekdays', { word: part, days }))
    if (to === undefined) { found.add(dayOf(from ?? '', days)); continue }
    // 範囲は週をまたいでもよい（fri-mon は金・土・日・月）
    const [start, stop] = [dayOf(from ?? '', days), dayOf(to, days)]
    for (let d = start; ; d = (d + 1) % 7) { found.add(d); if (d === stop) break }
  }
  return [...found].sort((a, b) => a - b)
}

const weekdayOf = (date: string): number => new Date(`${date}T00:00:00Z`).getUTCDay()

/** その日に開く会（時刻の順）。日付の行で時刻が空のものは、その日の同じ名前の定例を休みにする */
export function meetingsOn(meetings: readonly Meeting[], date: string): Meeting[] {
  const day = weekdayOf(date)
  const dated = meetings.filter(m => m.date === date)
  const off = new Set(dated.filter(m => !m.time).map(m => m.name))
  const regular = meetings.filter(m => !m.date && m.days && !off.has(m.name) && parseDays(m.days).includes(day))
  return [...regular, ...dated.filter(m => m.time)].sort((a, b) => a.time.localeCompare(b.time))
}

/** 予定の並びに使う、1 日の進行の行（課題と、足した・直した時刻） */
export interface WrittenLine {
  readonly issue?: string
  readonly updated?: string
}

/**
 * 予定と会を、時刻の順に 1 本に並べる。who を渡すと、担当を決めた予定はその人の分だけ出す（担当の無い予定と会は誰にでも出す。人の表があれば役割でも当てる）。
 * date を渡すと、課題を結んだ予定に、その日にその課題の行を書いた時刻を並べる
 */
export function timelineOf(plan: readonly PlanItem[], meetings: readonly Meeting[], lines: readonly WrittenLine[], who?: string, date?: string, members: readonly Member[] = []): TimelineRow[] {
  // 名前でも役割でも当てる（1 日の進行の行と同じ）
  const isMine = (item: PlanItem) => !who || !item.who || isFor(item.who, who, members)
  const writtenOf = (issue: string) => lines
    .filter(l => l.issue === issue && l.updated && (!date || l.updated.startsWith(`${date}T`)))
    .map(l => (l.updated ?? '').slice(11, 16))
    .sort()
  const plans: TimelineRow[] = plan.filter(isMine).map(item => ({
    kind: 'plan', id: item.id, time: item.time, text: item.text,
    ...(item.end ? { end: item.end } : {}),
    ...(item.issue ? { issue: item.issue, written: writtenOf(item.issue) } : {}),
    ...(item.who ? { who: item.who } : {}),
  }))
  const meets: TimelineRow[] = meetings.map(m => ({ kind: 'meeting', time: m.time, text: m.name, ...(m.end ? { end: m.end } : {}), ...(m.note ? { note: m.note } : {}) }))
  // 同じ時刻なら会を先に（会の時刻は動かせないため）
  return [...meets, ...plans].sort((a, b) => a.time.localeCompare(b.time) || (a.kind === b.kind ? 0 : a.kind === 'meeting' ? -1 : 1))
}
