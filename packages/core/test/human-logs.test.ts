import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { mentionsInHumanLogs, readHumanLogPlaces, searchHumanLogs } from '../src/infrastructure/human-logs.js'

// 人の記録（チャットに貼ったもの・会議で言われたこと）を日付ごとの md に残している場所を、写さずにそのまま読む。
// 架空の案件と架空の記録で確かめる
let dir = ''
let outside = ''
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'tadori-logs-'))
  outside = await mkdtemp(join(tmpdir(), 'tadori-logs-outside-'))
  const put = async (path: string, text: string) => {
    await mkdir(join(path, '..'), { recursive: true })
    await writeFile(path, text, 'utf8')
  }
  await put(join(dir, '.tadori/human-logs.tsv'), `path\tlabel\nnotes/people\t人の記録\n${outside.replace(/\\/g, '/')}\t会議のメモ\nnotes/missing\t無い場所\n`)
  await put(join(dir, 'notes/people/2026-12-14.md'), '# 12/14\n朝会：TC-07 は実機待ち\nチャットに貼った：貸出の上限の件\n')
  await put(join(dir, 'notes/people/2026-12-15.md'), '# 12/15\n夕会：TC-07 の実機が届いた。TC-070 は別件\n')
  await put(join(dir, 'notes/people/memo.md'), 'TC-07 日付の無いファイルは読まない\n')
  await put(join(outside, '2026-12-15.md'), '定例：F-02 の直しを確かめた\n')
})
afterAll(async () => {
  await rm(dir, { recursive: true, force: true })
  await rm(outside, { recursive: true, force: true })
})

describe('人の記録の場所', () => {
  test('.tadori/human-logs.tsv の path（案件からの場所か絶対パス）と label を読む。無ければ空', async () => {
    expect((await readHumanLogPlaces(dir)).map(p => p.label)).toEqual(['人の記録', '会議のメモ', '無い場所'])
    expect(await readHumanLogPlaces(outside)).toEqual([])
  })
})

describe('人の記録を語で探す', () => {
  test('語をすべて含む行を、新しい日から返す（日付の名前の md だけ・場所と行の番号付き）', async () => {
    const { hits } = await searchHumanLogs(dir, ['tc-07'])
    expect(hits.map(h => [h.date, h.label, h.line])).toEqual([['2026-12-15', '人の記録', 2], ['2026-12-14', '人の記録', 2]])
    expect(hits[0]?.file).toBe('notes/people/2026-12-15.md')
    expect(hits[0]?.text).toBe('夕会：TC-07 の実機が届いた。TC-070 は別件')
    expect((await searchHumanLogs(dir, ['貸出', '上限'])).hits).toHaveLength(1)
  })

  test('案件の外の場所も読む。読めない場所は、黙って飛ばさずに problems で返す', async () => {
    const { hits, problems } = await searchHumanLogs(dir, ['F-02'])
    expect(hits.map(h => h.label)).toEqual(['会議のメモ'])
    expect(problems.join('\n')).toMatch(/notes\/missing/)
  })

  test('出す数には上限がある', async () => {
    expect((await searchHumanLogs(dir, ['TC'], 1)).hits).toHaveLength(1)
  })
})

describe('ID が出てくる人の記録', () => {
  test('ID は語の切れ目で探す（TC-07 で TC-070 を拾わない）', async () => {
    const { hits } = await mentionsInHumanLogs(dir, 'TC-070')
    expect(hits.map(h => h.date)).toEqual(['2026-12-15'])
    expect((await mentionsInHumanLogs(dir, 'TC-07')).hits.map(h => h.date)).toEqual(['2026-12-15', '2026-12-14'])
  })
})
