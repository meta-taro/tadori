import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { addDaily, DailyInputError, loadDaily } from '../src/daily.js'
import { addEvent, calendarRange, meetingsText, removeEvent, removeMeeting, setMeeting, setPlan, updateEvent } from '../src/day-plan.js'

// 架空の最小の案件。朝に置いた予定と、会のカレンダーの会が、1 日の進行の「予定の並び」に時刻の順で出ること
let dir = ''
const day = '2026-12-15' // 火曜
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'tadori-day-plan-'))
  const put = async (path: string, text: string) => {
    await mkdir(join(dir, path, '..'), { recursive: true })
    await writeFile(join(dir, path), text, 'utf8')
  }
  await put('.tadori/project.tsv', 'name\n架空の案件\n')
  await put('.tadori/phases.tsv', 'id\tname\torder\nbd\t基本設計\t1\n')
  await put('.tadori/statuses.tsv', 'id\tname\ttone\ntodo\t未着手\tnone\ndone\t完了\tok\n')
  await put('.tadori/rulesets/basic-design.tsv', 'id\tphase\tkind\tfrom\tto\tfield\tlabel\nR1\tbd\tapproval\t\t\t\t基本設計を承認した\n')
  await put('ledger/items.tsv', 'id\tkind\ttitle\tsource\trefs\n')
})
afterAll(async () => { await rm(dir, { recursive: true, force: true }) })

describe('会のカレンダー', () => {
  test('定例を足し、同じ名前と曜日なら置き換える。臨時の会と休みは日付で足す', async () => {
    await setMeeting(dir, { name: '朝会', days: 'tue-fri', time: '09:30', end: '09:45' })
    await setMeeting(dir, { name: '朝会', days: 'mon', time: '09:45' })
    await setMeeting(dir, { name: '夕会', days: '平日', time: '18:00' })
    await setMeeting(dir, { name: '朝会', days: 'tue-fri', time: '09:15' })
    await setMeeting(dir, { name: '夕会', date: '2026-12-18' })
    // 頭の段落がその日の会（後ろはカレンダーの全部の行）
    const text = (await meetingsText(dir, day)).split('\n\n')[0] ?? ''
    expect(text).toContain('09:15 朝会')
    expect(text).toContain('18:00 夕会')
    expect(text).not.toContain('09:45')
    expect((await meetingsText(dir, '2026-12-18')).split('\n\n')[0]).not.toContain('18:00 夕会')
  })

  test('曜日と日付のどちらも無い・両方ある・読めない曜日や時刻は、入力の誤りにする', async () => {
    await expect(setMeeting(dir, { name: '朝会', time: '10:00' })).rejects.toBeInstanceOf(DailyInputError)
    await expect(setMeeting(dir, { name: '朝会', days: 'mon', date: day, time: '10:00' })).rejects.toBeInstanceOf(DailyInputError)
    await expect(setMeeting(dir, { name: '朝会', days: 'someday', time: '10:00' })).rejects.toThrow(/someday/)
    await expect(setMeeting(dir, { name: '朝会', days: 'mon', time: '25:00' })).rejects.toThrow(/25:00/)
    await expect(setMeeting(dir, { name: '朝会', days: 'mon' })).rejects.toBeInstanceOf(DailyInputError)
  })

  test('名前と曜日（か日付）で 1 行を消す。無ければ 404', async () => {
    await setMeeting(dir, { name: '勉強会', days: 'wed', time: '12:00' })
    await removeMeeting(dir, { name: '勉強会', days: 'wed' })
    expect(await meetingsText(dir, '2026-12-16')).not.toContain('勉強会')
    await expect(removeMeeting(dir, { name: '勉強会', days: 'wed' })).rejects.toMatchObject({ status: 404 })
  })
})

describe('その日の予定', () => {
  test('予定を置くと、会と一緒に時刻の順で 1 日の進行に並ぶ。課題を結んだ予定には、その課題の行を書いた時刻が付く', async () => {
    await setPlan(dir, day, { items: [
      { time: '13:00', text: '資料の直し', who: '検証担当' },
      { time: '09:30', text: '試験の結果を読む', issue: 'ISS-1' },
    ] })
    await addDaily(dir, day, { section: 'today', text: '試験の結果を読み始めた', issue: 'ISS-1' })
    const daily = await loadDaily(dir, day)
    expect(daily.timeline.map(r => `${r.start} ${r.title}`)).toEqual(['09:15 朝会', '09:30 試験の結果を読む', '13:00 資料の直し', '18:00 夕会'])
    expect(daily.timeline[1]?.id).toBe('e1')
    // 行を書いた時刻は、その PC の今の時刻で付く（試験の日と同じ日に走れば 1 件）。時刻の拾い方は core の試験で確かめる
    expect(daily.timeline[1]?.written).toBeInstanceOf(Array)
    expect((await loadDaily(dir, day, '設計担当')).timeline.map(r => r.title)).toEqual(['朝会', '試験の結果を読む', '夕会'])
  })

  test('置き直すと前の予定は消える（予定は丸ごと置き換える）。空の並びで消せる', async () => {
    await setPlan(dir, day, { items: [{ time: '11:00', text: '結合試験' }] })
    expect((await loadDaily(dir, day)).timeline.filter(r => r.kind === 'work').map(r => r.title)).toEqual(['結合試験'])
    await setPlan(dir, day, { items: [] })
    expect((await loadDaily(dir, day)).timeline.filter(r => r.kind === 'work')).toEqual([])
  })

  test('時刻・文の無い予定や、多すぎる予定は入力の誤りにする', async () => {
    await expect(setPlan(dir, day, { items: [{ time: '9:30', text: 'x' }] })).rejects.toThrow(/9:30/)
    await expect(setPlan(dir, day, { items: [{ time: '09:30', text: '' }] })).rejects.toBeInstanceOf(DailyInputError)
    await expect(setPlan(dir, day, { items: 'x' })).rejects.toBeInstanceOf(DailyInputError)
    await expect(setPlan(dir, day, { items: Array.from({ length: 41 }, () => ({ time: '09:00', text: 'x' })) })).rejects.toBeInstanceOf(DailyInputError)
  })
})

describe('カレンダーのファイルと、1 件ずつの予定', () => {
  const other = '2026-12-22' // 火曜

  test('定例は .tadori/calendar/recurring.yaml、その日の予定は .tadori/calendar/年/月/日.yaml に書く', async () => {
    expect(await readFile(join(dir, '.tadori/calendar/recurring.yaml'), 'utf8')).toContain('title: 朝会')
    await addEvent(dir, other, { start: '10:00', title: '画面の直し', kind: 'work' })
    expect(await readFile(join(dir, '.tadori/calendar/2026/12/22.yaml'), 'utf8')).toContain('title: 画面の直し')
  })

  test('1 件ずつ足す・直す・消す。足すと空いた番号が付き、置き直した予定（daily_plan）でも会は残る', async () => {
    const { event } = await addEvent(dir, other, { start: '15:00', end: '16:00', title: '設計レビュー', kind: 'meeting', where: '会議室 B' })
    expect(event.id).toBe('e2')
    await updateEvent(dir, other, event.id, { start: '15:30', title: '設計レビュー（延期）' })
    await setPlan(dir, other, { items: [{ time: '09:00', text: '結合試験' }] })
    const titles = (await loadDaily(dir, other)).timeline.map(r => `${r.start} ${r.title}`)
    expect(titles).toContain('15:30 設計レビュー（延期）')
    expect(titles).toContain('09:00 結合試験')
    expect(titles).not.toContain('10:00 画面の直し') // 作業の予定は置き直しで替わる
    await removeEvent(dir, other, event.id)
    expect((await loadDaily(dir, other)).timeline.map(r => r.title)).not.toContain('設計レビュー（延期）')
    await expect(removeEvent(dir, other, event.id)).rejects.toMatchObject({ status: 404 })
  })

  test('読めない種類・時刻・逆さまの時刻は入力の誤り', async () => {
    await expect(addEvent(dir, other, { start: '10:00', title: 'x', kind: 'party' })).rejects.toBeInstanceOf(DailyInputError)
    await expect(addEvent(dir, other, { start: '10:00', end: '09:00', title: 'x' })).rejects.toBeInstanceOf(DailyInputError)
    await expect(updateEvent(dir, other, 'e3', { start: '7時' })).rejects.toThrow(/7時/)
  })

  test('予定と定例に、前に知らせる分（remind）を置ける。空の文字で消し、分でないものは断る', async () => {
    const { event } = await addEvent(dir, other, { start: '11:00', title: '顧客との打ち合わせ', kind: 'meeting', remind: 15 })
    expect(event.remind).toBe(15)
    const edited = await updateEvent(dir, other, event.id, { remind: '' })
    expect(edited.event.remind).toBeUndefined()
    await expect(updateEvent(dir, other, event.id, { remind: 'soon' })).rejects.toBeInstanceOf(DailyInputError)
    await expect(addEvent(dir, other, { start: '11:00', title: 'x', remind: 5000 })).rejects.toBeInstanceOf(DailyInputError)
    await setMeeting(dir, { name: '朝会', days: 'tue-fri', time: '09:15', remind: 5 })
    expect((await calendarRange(dir, other, other)).days[other]?.find(r => r.title === '朝会')?.remind).toBe(5)
    await removeEvent(dir, other, event.id)
  })

  test('週・月の画面に、日ごとの並びをまとめて返す（定例も入る）。長すぎる範囲は断る', async () => {
    const range = await calendarRange(dir, '2026-12-21', '2026-12-27')
    expect(Object.keys(range.days)).toEqual(['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27'])
    expect(range.days['2026-12-22']?.map(r => r.title)).toContain('結合試験')
    expect(range.days['2026-12-26']).toEqual([]) // 土曜は定例が無い
    expect(range.recurring.map(r => r.title)).toContain('朝会')
    await expect(calendarRange(dir, '2026-01-01', '2026-12-31')).rejects.toBeInstanceOf(DailyInputError)
  })
})
