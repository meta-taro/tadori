import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { addDaily, loadDaily } from '../src/daily.js'

// 架空の最小の案件。課題は台帳に無い ID も混ぜる（課題の並びは台帳の有無に関わらず決められること）
let dir = ''
const day = '2026-11-13'
const put = async (path: string, text: string) => {
  await mkdir(join(dir, path, '..'), { recursive: true })
  await writeFile(join(dir, path), text, 'utf8')
}
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'tadori-daily-order-'))
  await put('.tadori/project.tsv', 'name\n架空の案件\n')
  await put('.tadori/phases.tsv', 'id\tname\torder\nit\t結合試験\t1\n')
  await put('.tadori/statuses.tsv', 'id\tname\ttone\ntodo\t未着手\tnone\ndone\t完了\tok\n')
  await put('.tadori/rulesets/integration.tsv', 'id\tphase\tkind\tfrom\tto\tfield\tlabel\nR1\tit\tapproval\t\t\t\t結合試験を承認した\n')
  await put('ledger/items.tsv', 'id\tkind\ttitle\tsource\trefs\nISS-1\tQ\t止まっている課題\t\t\n')
  // 書いた順：止まっている課題 → 課題 B → 課題 C → 課題 D
  for (const [issue, text] of [['ISS-1', '確認を待っている'], ['ISS-B', '画面を直した'], ['ISS-C', '名前を直した'], ['ISS-D', '表を足した']]) {
    await addDaily(dir, day, { section: 'today', issue, text })
  }
})
afterAll(async () => { await rm(dir, { recursive: true, force: true }) })

const issuesOf = async () => [...new Set((await loadDaily(dir, day)).entries.map(e => e.issue))]

describe('1 日の進行の課題の並びは、案件の issue_order で決められる', () => {
  test('書かなければ、書いた順のまま', async () => {
    expect(await issuesOf()).toEqual(['ISS-1', 'ISS-B', 'ISS-C', 'ISS-D'])
  })

  test('並べた課題がその順で先に出て、並べていない課題はそのあと（書いた順）', async () => {
    await put('.tadori/daily-format.tsv', 'key\tvalue\nissue_order\tISS-D、ISS-C\n')
    expect(await issuesOf()).toEqual(['ISS-D', 'ISS-C', 'ISS-1', 'ISS-B'])
  })

  test('「*」の位置に並べていない課題が入る（止まっている課題をいちばん下に置ける）', async () => {
    await put('.tadori/daily-format.tsv', 'key\tvalue\nissue_order\tISS-D, ISS-C, *, ISS-1\n')
    expect(await issuesOf()).toEqual(['ISS-D', 'ISS-C', 'ISS-B', 'ISS-1'])
  })
})
