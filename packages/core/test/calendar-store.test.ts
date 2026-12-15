import { afterAll, describe, expect, test } from 'vitest'
import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { calendarDayPath, readCalendarDay, readRecurring, writeCalendarDay, writeRecurring } from '../src/infrastructure/calendar-store.js'

const made: string[] = []
afterAll(async () => { for (const d of made) await rm(d, { recursive: true, force: true }) })
const dirOf = async () => { const d = await mkdtemp(join(tmpdir(), 'tadori-calendar-')); made.push(d); return d }
const put = async (dir: string, path: string, text: string) => {
  await mkdir(join(dir, path, '..'), { recursive: true })
  await writeFile(join(dir, path), text, 'utf8')
}
const exists = async (path: string) => stat(path).then(() => true, () => false)

describe('カレンダーの置き場所（.tadori/calendar/）', () => {
  test('日ごとの予定は年・月のフォルダの下に 1 日 1 ファイル', () => {
    expect(calendarDayPath('2026-12-05')).toBe('.tadori/calendar/2026/12/05.yaml')
  })

  test('日ごとの予定を YAML で書いて読むと同じに戻る。無い日は空', async () => {
    const dir = await dirOf()
    expect(await readCalendarDay(dir, '2026-12-15')).toEqual({ events: [], skip: [] })
    const day = {
      skip: ['夕会'],
      events: [
        { id: 'e1', start: '09:00', end: '10:00', title: '試験の結果を読む', kind: 'work' as const, issue: 'ISS-1' },
        { id: 'e2', start: '16:00', title: '設計レビュー', kind: 'meeting' as const, where: '会議室 B', who: '設計担当・検証担当' },
      ],
    }
    const commit = await writeCalendarDay(dir, '2026-12-15', day, '予定を置いた')
    expect(commit.committed).toBe(false) // git の外なので commit しない
    const text = await readFile(join(dir, '.tadori/calendar/2026/12/15.yaml'), 'utf8')
    expect(text).toContain('title: 試験の結果を読む')
    expect(await readCalendarDay(dir, '2026-12-15')).toEqual(day)
  })

  test('人が手で書いた YAML を読む（時刻は "09:30" でも 09:30 でも、kind を省けば work）', async () => {
    const dir = await dirOf()
    await put(dir, '.tadori/calendar/2026/12/16.yaml', '# 手で書いた予定\nevents:\n  - id: e1\n    start: 09:30\n    title: 読む\n  - id: e2\n    start: "13:00"\n    end: "14:00"\n    title: 会\n    kind: meeting\n')
    expect(await readCalendarDay(dir, '2026-12-16')).toEqual({ skip: [], events: [
      { id: 'e1', start: '09:30', title: '読む', kind: 'work' },
      { id: 'e2', start: '13:00', end: '14:00', title: '会', kind: 'meeting' },
    ] })
  })

  test('読めない YAML・時刻・種類は、どのファイルのどの予定かを言って誤りにする（黙って予定を落とさない）', async () => {
    const dir = await dirOf()
    await put(dir, '.tadori/calendar/2026/12/17.yaml', 'events:\n  - id: e1\n    start: 9時\n    title: 読む\n')
    await expect(readCalendarDay(dir, '2026-12-17')).rejects.toThrow(/17\.yaml.*e1.*9時/)
    await put(dir, '.tadori/calendar/2026/12/18.yaml', 'events:\n  - id: e1\n    start: "09:00"\n    title: 読む\n    kind: party\n')
    await expect(readCalendarDay(dir, '2026-12-18')).rejects.toThrow(/party/)
    await put(dir, '.tadori/calendar/2026/12/19.yaml', 'events: [\n')
    await expect(readCalendarDay(dir, '2026-12-19')).rejects.toThrow(/19\.yaml/)
  })

  test('予定の前に知らせる分（remind）を持てる。0 は知らせない。数でない・1 日を超える分は誤り', async () => {
    const dir = await dirOf()
    const day = { skip: [], events: [
      { id: 'e1', start: '10:00', title: '設計レビュー', kind: 'meeting' as const, remind: 15 },
      { id: 'e2', start: '13:00', title: '読む', kind: 'work' as const, remind: 0 },
    ] }
    await writeCalendarDay(dir, '2026-12-20', day, '予定を置いた')
    expect(await readCalendarDay(dir, '2026-12-20')).toEqual(day)
    await writeRecurring(dir, [{ id: 'r1', title: '朝会', days: 'weekdays', start: '09:30', kind: 'meeting', remind: 5 }], '定例を置いた')
    expect((await readRecurring(dir))[0]?.remind).toBe(5)
    await put(dir, '.tadori/calendar/2026/12/21.yaml', 'events:\n  - id: e1\n    start: "09:00"\n    title: 読む\n    remind: soon\n')
    await expect(readCalendarDay(dir, '2026-12-21')).rejects.toThrow(/21\.yaml.*e1.*soon/)
    await put(dir, '.tadori/calendar/2026/12/22.yaml', 'events:\n  - id: e1\n    start: "09:00"\n    title: 読む\n    remind: 2000\n')
    await expect(readCalendarDay(dir, '2026-12-22')).rejects.toThrow(/2000/)
  })

  test('定例を YAML で書いて読むと同じに戻る。読めない曜日は誤り', async () => {
    const dir = await dirOf()
    expect(await readRecurring(dir)).toEqual([])
    const recurring = [
      { id: 'r1', title: '朝会', days: 'weekdays', start: '09:30', end: '09:45', kind: 'meeting' as const },
      { id: 'r2', title: '昼休み', days: '月〜金', start: '12:00', end: '13:00', kind: 'break' as const },
    ]
    await writeRecurring(dir, recurring, '定例を置いた')
    expect(await readRecurring(dir)).toEqual(recurring)
    await put(dir, '.tadori/calendar/recurring.yaml', 'recurring:\n  - id: r1\n    title: 朝会\n    days: someday\n    start: "09:30"\n')
    await expect(readRecurring(dir)).rejects.toThrow(/someday/)
  })
})

describe('0.3.0 の形（meetings.tsv・.plan.tsv）も読む。書くときに YAML へ移す', () => {
  test('meetings.tsv の定例は定例として、日付の行はその日の会と休みとして読む', async () => {
    const dir = await dirOf()
    await put(dir, '.tadori/meetings.tsv', 'name\tdays\tdate\ttime\tend\tnote\n朝会\tweekdays\t\t09:30\t09:45\t\n夕会\tweekdays\t\t18:00\t\t\n夕会\t\t2026-12-18\t\t\t祝日\n設計レビュー\t\t2026-12-18\t14:00\t15:00\t\n')
    expect(await readRecurring(dir)).toEqual([
      { id: 'r1', title: '朝会', days: 'weekdays', start: '09:30', end: '09:45', kind: 'meeting' },
      { id: 'r2', title: '夕会', days: 'weekdays', start: '18:00', kind: 'meeting' },
    ])
    expect(await readCalendarDay(dir, '2026-12-18')).toEqual({ skip: ['夕会'], events: [{ id: 'm1', start: '14:00', end: '15:00', title: '設計レビュー', kind: 'meeting' }] })
  })

  test('.plan.tsv の予定は作業として読む。その日を書くと YAML に移り、古いファイルは消える', async () => {
    const dir = await dirOf()
    await put(dir, '.tadori/daily/2026-12-15.plan.tsv', 'id\ttime\tend\ttext\tissue\twho\np1\t09:00\t\t試験の結果を読む\tISS-1\t\n')
    const day = await readCalendarDay(dir, '2026-12-15')
    expect(day.events).toEqual([{ id: 'p1', start: '09:00', title: '試験の結果を読む', kind: 'work', issue: 'ISS-1' }])
    await writeCalendarDay(dir, '2026-12-15', day, '移す')
    expect(await exists(join(dir, '.tadori/daily/2026-12-15.plan.tsv'))).toBe(false)
    expect(await readCalendarDay(dir, '2026-12-15')).toEqual(day)
  })

  test('定例を書くと meetings.tsv の日付の行はそれぞれの日の YAML に移り、meetings.tsv は消える', async () => {
    const dir = await dirOf()
    await put(dir, '.tadori/meetings.tsv', 'name\tdays\tdate\ttime\tend\tnote\n朝会\tweekdays\t\t09:30\t\t\n夕会\t\t2026-12-18\t\t\t\n')
    await writeRecurring(dir, await readRecurring(dir), '移す')
    expect(await exists(join(dir, '.tadori/meetings.tsv'))).toBe(false)
    expect(await readCalendarDay(dir, '2026-12-18')).toEqual({ skip: ['夕会'], events: [] })
    expect((await readRecurring(dir)).map(r => r.title)).toEqual(['朝会'])
  })
})
