import { describe, expect, test } from 'vitest'
import type { Rule } from '../src/domain/model.js'
import type { DailyEntry } from '../src/usecase/daily-entries.js'
import { checkGrounded } from '../src/usecase/daily-grounded.js'

// grounded：1 日の進行の行で「できない・担当外・人に回す」と書いた行に、根拠が付いているか。
// 「できない」と言う前に、ソースの条件分岐を読み、画面で試したかを、行の中の実物（ファイル:行・画面のファイル）で確かめられる形にする
const rule = (field: string, id = 'N-CANT-1'): Rule => ({
  id, phase: '', kind: 'grounded', from: '', to: '', field, label: 'できないと書く前に確かめる', values: ['不可', '担当外', '/\\S+さんの対応/'], owner: '検証担当',
})
const entry = (over: Partial<DailyEntry>): DailyEntry => ({ id: 'm1', who: 'エージェント', section: 'today', text: '', wbs: [], origin: 'manual', ...over } as DailyEntry)
const day = (entries: DailyEntry[]) => [{ date: '2026-11-13', file: '.tadori/daily/2026-11-13.tsv', entries }]

describe('grounded（できないと書いた行の根拠）', () => {
  test('言葉が無い行は見ない', () => {
    expect(checkGrounded([rule('source')], day([entry({ text: '貸出の画面を確かめた' })]))).toEqual([])
  })

  test('source：言葉がある行に、ソースの箇所（ファイル:行）が無ければ穴。本文・補足・リンクのどこにあってもよい', () => {
    const leaks = checkGrounded([rule('source')], day([entry({ text: '実機が無いので試験は不可' })]))
    expect(leaks).toHaveLength(1)
    expect(leaks[0]).toMatchObject({ rule: 'N-CANT-1', owner: '検証担当', file: '.tadori/daily/2026-11-13.tsv' })
    expect(leaks[0]?.message).toMatch(/2026-11-13.*不可/)
    expect(checkGrounded([rule('source')], day([entry({ text: '試験は不可', note: 'src/lock/gateway.ts:120 で実機の有無を見ている' })]))).toEqual([])
    expect(checkGrounded([rule('source')], day([entry({ text: '担当外', links: [{ label: 'app/Lock.java#L42', url: 'https://git.example.com/app/Lock.java#L42' }] })]))).toEqual([])
  })

  test('screen：言葉がある行に、試した画面のファイル（画像・動画）が無ければ穴', () => {
    expect(checkGrounded([rule('screen')], day([entry({ text: '佐藤さんの対応' })]))).toHaveLength(1)
    expect(checkGrounded([rule('screen')], day([entry({ text: '佐藤さんの対応', note: '試した画面 shots/lock-305.png' })]))).toEqual([])
  })

  test('ほかの種類のルールは見ない', () => {
    expect(checkGrounded([{ ...rule('source'), kind: 'note' }], day([entry({ text: '不可' })]))).toEqual([])
  })
})
