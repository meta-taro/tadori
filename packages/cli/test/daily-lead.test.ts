import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { addDaily, DailyInputError, loadDaily, updateDaily } from '../src/daily.js'

// 架空の最小の案件。今日の一言（その日やったことを話し言葉でまとめた 1 段落）を足し、文の先頭に出るかを見る
let dir = ''
const day = '2026-11-12'
const leadText = '貸出の上限は、あと少しで確かめ終わり、いまのところ問題はありません。返却の画面はもう少し確認が要ります。'
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'tadori-lead-'))
  const put = async (path: string, text: string) => {
    await mkdir(join(dir, path, '..'), { recursive: true })
    await writeFile(join(dir, path), text, 'utf8')
  }
  await put('.tadori/project.tsv', 'name\n架空の案件\n')
  await put('.tadori/phases.tsv', 'id\tname\torder\nbd\t基本設計\t1\n')
  await put('.tadori/statuses.tsv', 'id\tname\ttone\ntodo\t未着手\tnone\ndone\t完了\tok\n')
  await put('.tadori/rulesets/basic-design.tsv', 'id\tphase\tkind\tfrom\tto\tfield\tlabel\nR1\tbd\tapproval\t\t\t\t基本設計を承認した\n')
  await put('ledger/items.tsv', 'id\tkind\ttitle\tsource\trefs\nBL-1\tBL\t貸出の上限\t\t\n')
  await addDaily(dir, day, { who: '設計担当', section: 'today', text: '設計書を直した', issue: 'BL-1' })
  await addDaily(dir, day, { who: '設計担当', section: 'remain', text: '試験シート 3 行が空' })
})
afterAll(async () => { await rm(dir, { recursive: true, force: true }) })

describe('今日の一言', () => {
  test('一言は担当を付けて足す。担当の無い一言は断る', async () => {
    await expect(addDaily(dir, day, { section: 'lead', text: '進んだ' })).rejects.toThrow(DailyInputError)
    const { entry } = await addDaily(dir, day, { who: '設計担当', section: 'lead', text: leadText, issue: 'BL-1' })
    expect(entry.section).toBe('lead')
    // 一言は話し言葉の 1 段落なので、課題番号を頭に付けない
    expect(entry.text).toBe(leadText)
  })

  test('同じ日・同じ担当の一言は 1 つだけ（2 つ目は直すように断る）。ほかの担当は足せる', async () => {
    await expect(addDaily(dir, day, { who: '設計担当', section: 'lead', text: 'もう 1 つ' })).rejects.toThrow(/設計担当/)
    await expect(addDaily(dir, day, { who: '試験担当', section: 'lead', text: '試験は予定どおりです。' })).resolves.toBeTruthy()
  })

  test('ほかの行を一言に変えて 2 つ目を作ることもできない', async () => {
    const { entry } = await addDaily(dir, day, { who: '設計担当', section: 'consult', text: '相談' })
    await expect(updateDaily(dir, day, entry.id, { section: 'lead' })).rejects.toThrow(/設計担当/)
  })

  test('担当で絞った文は、一言がいちばん先に出る（残り・今日より前）。番号を振らず、今日の件数にも数えない', async () => {
    for (const read of [false, true]) {
      const { text } = await loadDaily(dir, day, '設計担当', { read })
      expect(text.indexOf(leadText)).toBeGreaterThanOrEqual(0)
      expect(text.indexOf(leadText)).toBeLessThan(text.indexOf('試験シート 3 行が空'))
      expect(text.indexOf(leadText)).toBeLessThan(text.indexOf('設計書を直した'))
      expect(text).not.toMatch(new RegExp(`\\d+\\. ${leadText}`))
      expect(text).not.toContain('試験は予定どおりです。')
    }
  })

  test('全員の文では、一言を担当ごとに担当名を付けて並べる', async () => {
    const { text } = await loadDaily(dir, day)
    expect(text).toContain(`設計担当：${leadText}`)
    expect(text).toContain('試験担当：試験は予定どおりです。')
  })
})
