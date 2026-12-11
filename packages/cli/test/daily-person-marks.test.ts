import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { addDaily, DailyInputError, loadDaily, markDaily, updateDaily } from '../src/daily.js'

// 架空の最小の案件。人が画面で引いた印（by: person）が、エージェントの印と分かれて残り、エージェントが本文を直しても黙ってずれないこと
let dir = ''
const day = '2026-11-12'
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'tadori-person-marks-'))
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

const lineOf = async (id: string) => (await loadDaily(dir, day)).entries.find(e => e.id === id)

describe('人が画面で引く印（マーカー・下線）', () => {
  test('人の印は by: person で残り、日ごとのファイルにも人の印と分かる形で書く', async () => {
    const { entry } = await addDaily(dir, day, { section: 'today', text: '結合試験を始めた。期限は明日。結果は夕方に共有', highlights: [{ anchor: '結合試験' }] })
    await markDaily(dir, day, entry.id, { add: { kind: 'key', anchor: '期限は明日' } })
    expect((await lineOf(entry.id))?.highlights).toEqual([{ kind: 'key', anchor: '結合試験' }, { kind: 'key', anchor: '期限は明日', by: 'person' }])
    expect(await readFile(join(dir, `.tadori/daily/${day}.tsv`), 'utf8')).toContain('key 結合試験 | key+person 期限は明日')
  })

  test('重なる印は新しく引いたほうに替え、外すときはエージェントの印も外せる', async () => {
    const { entry } = await addDaily(dir, day, { section: 'today', text: '画面の設計を直した。明日レビュー', highlights: [{ kind: 'note', anchor: '画面の設計' }] })
    await markDaily(dir, day, entry.id, { add: { kind: 'note', anchor: '設計を直した' } })
    expect((await lineOf(entry.id))?.highlights).toEqual([{ kind: 'note', anchor: '設計を直した', by: 'person' }])
    await markDaily(dir, day, entry.id, { remove: { anchor: '設計を直した' } })
    expect(await lineOf(entry.id)).not.toHaveProperty('highlights')
  })

  test('本文に無い語・同じ語の何回目かが合わない語は断る', async () => {
    const { entry } = await addDaily(dir, day, { section: 'today', text: '試験を回した' })
    await expect(markDaily(dir, day, entry.id, { add: { anchor: '設計' } })).rejects.toThrow(DailyInputError)
    await expect(markDaily(dir, day, entry.id, { add: { anchor: '試験', nth: 2 } })).rejects.toThrow(DailyInputError)
    await expect(markDaily(dir, day, entry.id, {})).rejects.toThrow(DailyInputError)
  })

  test('エージェントが印を渡し直しても、人の印は残る（エージェントは人の印を消さない）', async () => {
    const { entry } = await addDaily(dir, day, { section: 'today', text: 'API の結合を始めた。担当は設計担当', highlights: [{ anchor: 'API' }] })
    await markDaily(dir, day, entry.id, { add: { kind: 'key', anchor: '担当は設計担当' } })
    await updateDaily(dir, day, entry.id, { highlights: [] })
    expect((await lineOf(entry.id))?.highlights).toEqual([{ kind: 'key', anchor: '担当は設計担当', by: 'person' }])
  })

  test('エージェントが本文を直して人の印の語が無くなったら、その印は外し、外したことを返事で知らせる', async () => {
    const { entry } = await addDaily(dir, day, { section: 'today', text: '性能試験は来週。環境待ち' })
    await markDaily(dir, day, entry.id, { add: { kind: 'key', anchor: '来週' } })
    await markDaily(dir, day, entry.id, { add: { kind: 'note', anchor: '環境待ち' } })
    const { warnings } = await updateDaily(dir, day, entry.id, { text: '性能試験は今週。環境待ち' })
    expect((await lineOf(entry.id))?.highlights).toEqual([{ kind: 'note', anchor: '環境待ち', by: 'person' }])
    expect(warnings.join('\n')).toContain('来週')
  })

  test('エージェントの道具からは人の印を作れない（by を渡しても受けない）', async () => {
    await expect(addDaily(dir, day, { section: 'today', text: 'x', highlights: [{ anchor: 'x', by: 'person' }] })).rejects.toThrow(DailyInputError)
  })
})
