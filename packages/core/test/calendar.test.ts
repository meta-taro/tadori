import { describe, expect, test } from 'vitest'
import { dayRows, type CalendarDay, type RecurringEvent } from '../src/usecase/calendar.js'

// 架空の案件の定例（曜日で時刻が変わる会）と、1 日の予定
const recurring: RecurringEvent[] = [
  { id: 'r1', title: '朝会', days: 'mon', start: '09:45', end: '10:00', kind: 'meeting' },
  { id: 'r2', title: '朝会', days: 'tue-fri', start: '09:30', end: '09:45', kind: 'meeting' },
  { id: 'r3', title: '夕会', days: 'weekdays', start: '18:00', kind: 'meeting' },
  { id: 'r4', title: '昼休み', days: 'weekdays', start: '12:00', end: '13:00', kind: 'break' },
]
const day: CalendarDay = {
  skip: ['夕会'],
  events: [
    { id: 'e2', start: '13:00', end: '15:00', title: '画面の直し', kind: 'work', issue: 'ISS-2', who: '検証担当' },
    { id: 'e1', start: '09:00', title: '試験の結果を読む', kind: 'work', issue: 'ISS-1' },
    { id: 'e3', start: '16:00', end: '17:00', title: '設計レビュー', kind: 'meeting', where: '会議室 B' },
  ],
}

describe('dayRows（その日の並び）', () => {
  test('定例とその日の予定を時刻の順に並べる。どちらから来たかと種類を持つ', () => {
    const rows = dayRows(recurring, day, '2026-12-15') // 火曜
    expect(rows.map(r => `${r.start} ${r.kind} ${r.title} ${r.source}`)).toEqual([
      '09:00 work 試験の結果を読む day',
      '09:30 meeting 朝会 recurring',
      '12:00 break 昼休み recurring',
      '13:00 work 画面の直し day',
      '16:00 meeting 設計レビュー day',
    ])
  })

  test('skip に書いた名前の定例は、その日だけ出さない', () => {
    expect(dayRows(recurring, day, '2026-12-15').some(r => r.title === '夕会')).toBe(false)
    expect(dayRows(recurring, { events: [], skip: [] }, '2026-12-15').some(r => r.title === '夕会')).toBe(true)
  })

  test('月曜は月曜の定例の時刻になる', () => {
    expect(dayRows(recurring, { events: [], skip: [] }, '2026-12-14').map(r => `${r.start} ${r.title}`)).toEqual(['09:45 朝会', '12:00 昼休み', '18:00 夕会'])
  })

  test('担当で絞ると、担当を決めた予定はその人の分だけ（定例と担当の無い予定は誰にでも）', () => {
    const rows = dayRows(recurring, day, '2026-12-15', { who: '設計担当' })
    expect(rows.map(r => r.title)).toEqual(['試験の結果を読む', '朝会', '昼休み', '設計レビュー'])
  })

  test('課題を結んだ予定には、その日にその課題の行を書いた時刻を並べる（事実だけ）', () => {
    const lines = [
      { issue: 'ISS-1', updated: '2026-12-15T11:05' },
      { issue: 'ISS-1', updated: '2026-12-15T09:52' },
      { issue: 'ISS-1', updated: '2026-12-14T18:00' },
    ]
    const rows = dayRows(recurring, day, '2026-12-15', { lines })
    expect(rows.find(r => r.id === 'e1')?.written).toEqual(['09:52', '11:05'])
    expect(rows.find(r => r.id === 'e2')?.written).toEqual([])
    expect(rows.find(r => r.id === 'r2')).not.toHaveProperty('written')
  })

  test('同じ時刻なら会を先に置く', () => {
    const rows = dayRows(recurring, { skip: [], events: [{ id: 'e1', start: '09:30', title: '読む', kind: 'work' }] }, '2026-12-15')
    expect(rows.slice(0, 2).map(r => r.title)).toEqual(['朝会', '読む'])
  })
})
