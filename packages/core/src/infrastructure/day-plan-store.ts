import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { parseDays, TIME_PATTERN, type Meeting, type PlanItem } from '../usecase/day-plan.js'
import { DAILY_DIR } from './daily-store.js'
import { commitFiles, type CommitResult } from './git.js'
import { t } from '../i18n.js'
import { parseTsv, toTsv } from './tsv.js'

/** 会のカレンダー（定例と臨時）。案件ごとに 1 つ。人が手で書いてもよい */
export const MEETINGS_PATH = '.tadori/meetings.tsv'
export const MEETING_COLUMNS = ['name', 'days', 'date', 'time', 'end', 'note'] as const
export const PLAN_COLUMNS = ['id', 'time', 'end', 'text', 'issue', 'who'] as const

/** その日の予定のファイル（1 日の進行のファイルの隣。.plan.tsv なので、1 日の進行の日には数えない） */
export const planPath = (date: string) => `${DAILY_DIR}/${date}.plan.tsv`

async function readIfExists(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8')
  } catch (error: unknown) {
    // 無いのは「まだ書いていない」だけ。ほかの失敗（権限など）は隠さない
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

const optional = (key: string, value: string | undefined) => (value ? { [key]: value } : {})

function checkTime(where: string, name: string, value: string | undefined): void {
  if (value && !TIME_PATTERN.test(value)) throw new Error(t('{path}, {name}: the time "{value}" must be HH:MM (24-hour)', { path: where, name, value }))
}

function toMeeting(row: Record<string, string>): Meeting {
  const name = row.name ?? ''
  checkTime(MEETINGS_PATH, name, row.time)
  checkTime(MEETINGS_PATH, name, row.end)
  if (row.days) {
    try {
      parseDays(row.days)
    } catch (error: unknown) {
      throw new Error(`${MEETINGS_PATH}, ${name}: ${error instanceof Error ? error.message : String(error)}`)
    }
  }
  return { name, ...optional('days', row.days), ...optional('date', row.date), time: row.time ?? '', ...optional('end', row.end), ...optional('note', row.note) }
}

/** 会のカレンダーを読む。無ければ空。読めない時刻・曜日は、どの会かを言って誤りにする（黙って会を落とさない） */
export async function readMeetings(dir: string): Promise<Meeting[]> {
  const text = await readIfExists(join(dir, MEETINGS_PATH))
  if (text === null) return []
  return parseTsv(text).rows.filter(r => r.name).map(toMeeting)
}

/** 会のカレンダーを書き、案件が git リポジトリなら commit する（push はしない） */
export async function writeMeetings(dir: string, meetings: readonly Meeting[], message: string): Promise<CommitResult> {
  await mkdir(dirname(join(dir, MEETINGS_PATH)), { recursive: true })
  const rows = meetings.map(m => ({ name: m.name, days: m.days ?? '', date: m.date ?? '', time: m.time, end: m.end ?? '', note: m.note ?? '' }))
  await writeFile(join(dir, MEETINGS_PATH), toTsv(MEETING_COLUMNS, rows), 'utf8')
  return commitFiles(dir, [MEETINGS_PATH], message)
}

/** その日の予定を読む。まだ書いていない日は空 */
export async function readPlan(dir: string, date: string): Promise<PlanItem[]> {
  const path = planPath(date)
  const text = await readIfExists(join(dir, path))
  if (text === null) return []
  return parseTsv(text).rows.filter(r => r.id).map(r => {
    checkTime(path, r.id ?? '', r.time)
    checkTime(path, r.id ?? '', r.end)
    return { id: r.id ?? '', time: r.time ?? '', ...optional('end', r.end), text: r.text ?? '', ...optional('issue', r.issue), ...optional('who', r.who) }
  })
}

/** その日の予定を書き、案件が git リポジトリなら commit する（push はしない） */
export async function writePlan(dir: string, date: string, plan: readonly PlanItem[], message: string): Promise<CommitResult> {
  const path = planPath(date)
  await mkdir(dirname(join(dir, path)), { recursive: true })
  const rows = plan.map(p => ({ id: p.id, time: p.time, end: p.end ?? '', text: p.text, issue: p.issue ?? '', who: p.who ?? '' }))
  await writeFile(join(dir, path), toTsv(PLAN_COLUMNS, rows), 'utf8')
  return commitFiles(dir, [path], message)
}
