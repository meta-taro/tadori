import { describe, expect, test } from 'vitest'
import { meetingsOn, parseDays, timelineOf, type Meeting, type PlanItem } from '../src/usecase/day-plan.js'

// 架空の案件の定例（曜日で時刻が変わる会と、臨時の会・休み）
const meetings: Meeting[] = [
  { name: '朝会', days: 'mon', time: '09:45', end: '10:00' },
  { name: '朝会', days: 'tue-fri', time: '09:30', end: '09:45' },
  { name: '夕会', days: 'mon-wed,fri', time: '18:00' },
  { name: '夕会', days: 'thu', time: '17:30' },
  { name: '設計レビュー', date: '2026-12-16', time: '14:00', end: '15:00' },
  { name: '夕会', date: '2026-12-18', time: '' },
]

describe('parseDays（曜日の書き方）', () => {
  test('英語・日本語の曜日と、範囲・並びを読む（0＝日曜）', () => {
    expect(parseDays('mon')).toEqual([1])
    expect(parseDays('tue-fri')).toEqual([2, 3, 4, 5])
    expect(parseDays('月〜水・金')).toEqual([1, 2, 3, 5])
    expect(parseDays('Sat, sun')).toEqual([0, 6])
    expect(parseDays('平日')).toEqual([1, 2, 3, 4, 5])
    expect(parseDays('毎日')).toEqual([0, 1, 2, 3, 4, 5, 6])
  })

  test('読めない書き方は誤りにする（黙って会を落とさない）', () => {
    expect(() => parseDays('mon-xyz')).toThrow(/xyz/)
    expect(() => parseDays('')).toThrow()
  })
})

describe('meetingsOn（その日の会）', () => {
  test('曜日の定例を、その日の時刻で返す（時刻の順）', () => {
    // 2026-12-14 は月曜、2026-12-17 は木曜
    expect(meetingsOn(meetings, '2026-12-14').map(m => `${m.time} ${m.name}`)).toEqual(['09:45 朝会', '18:00 夕会'])
    expect(meetingsOn(meetings, '2026-12-17').map(m => `${m.time} ${m.name}`)).toEqual(['09:30 朝会', '17:30 夕会'])
  })

  test('日付の会は、その日だけ足す。時刻の無い日付の行は、その日の同じ名前の定例を休みにする', () => {
    expect(meetingsOn(meetings, '2026-12-16').map(m => `${m.time} ${m.name}`)).toEqual(['09:30 朝会', '14:00 設計レビュー', '18:00 夕会'])
    expect(meetingsOn(meetings, '2026-12-18').map(m => `${m.time} ${m.name}`)).toEqual(['09:30 朝会'])
  })

  test('土日に定例が無ければ空', () => {
    expect(meetingsOn(meetings, '2026-12-19')).toEqual([])
  })
})

describe('timelineOf（予定の並び）', () => {
  const plan: PlanItem[] = [
    { id: 'p1', time: '09:00', text: '試験の結果を読む', issue: 'ISS-1' },
    { id: 'p2', time: '10:15', text: '画面の直し', issue: 'ISS-2' },
    { id: 'p3', time: '13:00', text: '資料の直し', who: '検証担当' },
  ]

  test('予定と会を時刻の順に並べる。会は案件の全員の予定として入る', () => {
    const rows = timelineOf(plan, meetingsOn(meetings, '2026-12-15'), [])
    expect(rows.map(r => `${r.time} ${r.kind} ${r.text}`)).toEqual([
      '09:00 plan 試験の結果を読む',
      '09:30 meeting 朝会',
      '10:15 plan 画面の直し',
      '13:00 plan 資料の直し',
      '18:00 meeting 夕会',
    ])
  })

  test('担当を決めた予定は、その人で絞ったときだけ出す（担当の無い予定と会は誰にでも出す）', () => {
    const rows = timelineOf(plan, [], [], '設計担当')
    expect(rows.map(r => r.text)).toEqual(['試験の結果を読む', '画面の直し'])
  })

  test('課題を結んだ予定には、その日にその課題の行を書いた時刻を並べる（事実だけ。済んだかは決めない）', () => {
    const entries = [
      { issue: 'ISS-1', updated: '2026-12-15T09:52' },
      { issue: 'ISS-1', updated: '2026-12-15T11:05' },
      { issue: 'ISS-2' },
      { issue: 'ISS-1', updated: '2026-12-14T18:00' },
    ]
    const rows = timelineOf(plan, [], entries, undefined, '2026-12-15')
    expect(rows.find(r => r.id === 'p1')?.written).toEqual(['09:52', '11:05'])
    expect(rows.find(r => r.id === 'p2')?.written).toEqual([])
  })
})
