import { describe, expect, test } from 'vitest'
import { carriedOver, type DailyEntry } from '../src/usecase/daily-entries.js'
import { remainingProblems } from '../src/usecase/daily-remaining.js'

// 残り：試験の正本（シート）にまだ空の欄がある分を、エージェントが 1 日の進行に書いた行。
// tadori は空の欄を数えない（正本はシート）。書いた行に、理由・完了の見込み・今日の更新・シートへのリンクがそろっているかだけを見る
const words = { reason: ['理由'], due: ['見込'] }
const entry = (over: Partial<DailyEntry>): DailyEntry => ({
  id: 'm1', who: 'エージェント', section: 'remain', text: '', wbs: [], origin: 'manual', ...over,
} as DailyEntry)
const full = entry({
  text: '貸出の試験シート No.12〜15 理由：実機の予約待ち 見込：12/18',
  links: [{ label: '貸出の試験シート', url: 'https://sheets.example.com/lend' }],
  updated: '2026-12-16T09:10',
})

describe('残りの行（remainingProblems）', () => {
  test('理由・見込み・今日の更新・リンクがそろっていれば印は無い', () => {
    expect(remainingProblems([full], '2026-12-16', words)).toEqual([])
  })

  test('残り以外の見出しの行は見ない', () => {
    expect(remainingProblems([entry({ section: 'today', text: '試験' })], '2026-12-16', words)).toEqual([])
  })

  test('理由・見込みは「語：中身」の形で本文か補足にあればよい。語だけで中身が空なら無いのと同じ', () => {
    const noted = entry({ ...full, text: '貸出の試験シート No.12〜15', note: '理由: 実機の予約待ち / 見込： 12/18' })
    expect(remainingProblems([noted], '2026-12-16', words)).toEqual([])
    const empty = entry({ ...full, text: '貸出の試験シート No.12〜15 理由： 見込：' })
    expect(remainingProblems([empty], '2026-12-16', words)).toEqual([{ id: 'm1', problems: ['reason', 'due'] }])
  })

  test('今日に直していない行（前の日の時刻・時刻が無い）は stale', () => {
    expect(remainingProblems([entry({ ...full, updated: '2026-12-15T18:00' })], '2026-12-16', words)).toEqual([{ id: 'm1', problems: ['stale'] }])
    const { updated: _u, ...withoutTime } = full
    expect(remainingProblems([withoutTime as DailyEntry], '2026-12-16', words)).toEqual([{ id: 'm1', problems: ['stale'] }])
    expect(remainingProblems([entry({ ...full, updated: '2026-12-17T08:00' })], '2026-12-16', words)).toEqual([])
  })

  test('http(s) のリンクが 1 つも無ければ link', () => {
    expect(remainingProblems([entry({ ...full, links: [] })], '2026-12-16', words)).toEqual([{ id: 'm1', problems: ['link'] }])
  })

  test('語は案件が決められる（複数可）', () => {
    const en = entry({ ...full, text: 'Lending sheet No.12-15 reason: waiting for a device due: 12/18' })
    expect(remainingProblems([en], '2026-12-16', { reason: ['理由', 'reason'], due: ['見込', 'due'] })).toEqual([])
  })
})

describe('残りの行の持ち越し', () => {
  test('前の日の残りの行は、足した行でも持ち越した行でも、残りのまま次の日へ持ち越す（時刻・リンク・補足もそのまま）', () => {
    const carried = carriedOver([full, entry({ ...full, id: 'a1', origin: 'auto' }), entry({ ...full, id: 'm2', origin: 'removed' })], '2026-12-15')
    expect(carried).toHaveLength(2)
    expect(carried[0]).toMatchObject({ section: 'remain', updated: '2026-12-16T09:10', links: full.links, key: 'carry:2026-12-15:m1' })
  })
})
