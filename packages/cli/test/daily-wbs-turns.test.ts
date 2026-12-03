import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { addDaily, loadDaily, updateDaily } from '../src/daily.js'

// 架空の最小の案件。WBS の ID は頭に W が付く形（W2597-228）
let dir = ''
const day = '2026-11-12'
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'tadori-daily-wbs-'))
  const put = async (path: string, text: string) => {
    await mkdir(join(dir, path, '..'), { recursive: true })
    await writeFile(join(dir, path), text, 'utf8')
  }
  await put('.tadori/project.tsv', 'name\n架空の案件\n')
  await put('.tadori/phases.tsv', 'id\tname\torder\nit\t結合試験\t1\n')
  await put('.tadori/statuses.tsv', 'id\tname\ttone\ntodo\t未着手\tnone\ndone\t完了\tok\n')
  await put('.tadori/rulesets/integration.tsv', 'id\tphase\tkind\tfrom\tto\tfield\tlabel\nR1\tit\tapproval\t\t\t\t結合試験を承認した\n')
  await put('ledger/items.tsv', 'id\tkind\ttitle\tsource\trefs\n')
  await put('ledger/wbs.tsv', 'id\tphase\tname\tstart\tend\tstatus\towner\tlinks\nW2597-228\tit\t結合試験実施\t2026-11-10\t2026-11-20\ttodo\t試験担当\t\n')
})
afterAll(async () => { await rm(dir, { recursive: true, force: true }) })

describe('1 日の進行の行の WBS 番号は、頭の W の有無で別の作業にならない', () => {
  test('W なし・WBS 付きで渡しても、WBS にある作業の ID にそろえて残す', async () => {
    const bare = await addDaily(dir, day, { section: 'today', text: '結合試験を流した', wbs: '2597-228' })
    expect(bare.entry.wbs).toEqual(['W2597-228'])
    const spelled = await addDaily(dir, day, { section: 'today', text: '結合試験の結果をまとめた', wbs: ['WBS2597-228'] })
    expect(spelled.entry.wbs).toEqual(['W2597-228'])
    const fixed = await updateDaily(dir, day, bare.entry.id, { wbs: 'w2597-228' })
    expect(fixed.entry.wbs).toEqual(['W2597-228'])
  })

  test('WBS に無い番号は渡されたまま（想定の作業として残す）', async () => {
    const { entry } = await addDaily(dir, day, { section: 'today', text: '別の作業', wbs: 'X-1' })
    expect(entry.wbs).toEqual(['X-1'])
  })
})

describe('同じ日の書き込みが重なっても、前の変更を消さない', () => {
  test('4 本の直しを同時に送っても、4 本とも残る', async () => {
    const ids = (await loadDaily(dir, day)).entries.slice(0, 3).map(e => e.id)
    const added = await addDaily(dir, day, { section: 'today', text: '4 本目' })
    const all = [...ids, added.entry.id]
    await Promise.all(all.map((id, i) => updateDaily(dir, day, id, { text: `直した ${i + 1}` })))
    const texts = (await loadDaily(dir, day)).entries.filter(e => all.includes(e.id)).map(e => e.text).sort()
    expect(texts).toEqual(['直した 1', '直した 2', '直した 3', '直した 4'])
  })
})
