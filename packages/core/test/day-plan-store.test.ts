import { afterAll, describe, expect, test } from 'vitest'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readMeetings, readPlan, writeMeetings, writePlan } from '../src/infrastructure/day-plan-store.js'
import { previousDailyDate } from '../src/infrastructure/daily-store.js'

const made: string[] = []
afterAll(async () => { for (const d of made) await rm(d, { recursive: true, force: true }) })
const dirOf = async () => { const d = await mkdtemp(join(tmpdir(), 'tadori-plan-')); made.push(d); return d }

describe('会のカレンダー（.tadori/meetings.tsv）', () => {
  test('書いて読むと同じ行に戻る。無ければ空', async () => {
    const dir = await dirOf()
    expect(await readMeetings(dir)).toEqual([])
    const meetings = [
      { name: '朝会', days: 'tue-fri', time: '09:30', end: '09:45' },
      { name: '夕会', date: '2026-12-18', time: '', note: '祝日のため休み' },
    ]
    const commit = await writeMeetings(dir, meetings, '会を足した')
    expect(commit.committed).toBe(false) // git の外なので commit しない
    expect(await readFile(join(dir, '.tadori/meetings.tsv'), 'utf8')).toMatch(/^name\tdays\tdate\ttime\tend\tnote\n/)
    expect(await readMeetings(dir)).toEqual(meetings)
  })

  test('人が手で書いた読めない時刻・曜日は、どの行かを言って誤りにする', async () => {
    const dir = await dirOf()
    await mkdir(join(dir, '.tadori'), { recursive: true })
    await writeFile(join(dir, '.tadori/meetings.tsv'), 'name\tdays\tdate\ttime\n朝会\tmon\t\t9時\n')
    await expect(readMeetings(dir)).rejects.toThrow(/朝会.*9時/)
    await writeFile(join(dir, '.tadori/meetings.tsv'), 'name\tdays\tdate\ttime\n朝会\tmonday-x\t\t09:00\n')
    await expect(readMeetings(dir)).rejects.toThrow(/monday-x/)
  })
})

describe('その日の予定（.tadori/daily/YYYY-MM-DD.plan.tsv）', () => {
  test('書いて読むと同じ行に戻る。無ければ空', async () => {
    const dir = await dirOf()
    expect(await readPlan(dir, '2026-12-15')).toEqual([])
    const plan = [
      { id: 'p1', time: '09:30', text: '試験の結果を読む', issue: 'ISS-1' },
      { id: 'p2', time: '13:00', end: '15:00', text: '資料の直し', who: '検証担当' },
    ]
    await writePlan(dir, '2026-12-15', plan, '予定を置いた')
    expect(await readPlan(dir, '2026-12-15')).toEqual(plan)
  })

  test('予定のファイルは、1 日の進行の「前の作業日」に数えない', async () => {
    const dir = await dirOf()
    await writePlan(dir, '2026-12-15', [{ id: 'p1', time: '09:30', text: 'x' }], 'x')
    expect(await previousDailyDate(dir, '2026-12-16')).toBeUndefined()
  })
})
