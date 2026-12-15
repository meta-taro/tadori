import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadState } from '../src/state.js'
import { formatCheck } from '../src/format.js'

// 1 日の進行で「不可・担当外」と書いた行に根拠が無ければ、check の漏れに出す（grounded のルール）。
// 見るのは今日を含む直近 7 日の 1 日の進行（古い行まで掘り返さない）
let dir = ''
async function put(path: string, text: string): Promise<void> {
  await mkdir(join(dir, path, '..'), { recursive: true })
  await writeFile(join(dir, path), text, 'utf8')
}
const DAILY_HEAD = 'id\twho\tsection\ttext\twbs\tissue\tnote\torigin\n'
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'tadori-grounded-'))
  await put('.tadori/project.tsv', 'name\n架空の案件\n')
  await put('.tadori/phases.tsv', 'id\tname\torder\nit\t結合試験\t1\n')
  await put('.tadori/statuses.tsv', 'id\tname\ttone\ntodo\t未着手\tnone\n')
  await put('.tadori/rulesets/agreements.tsv', 'id\tphase\tkind\tfrom\tto\tfield\tvalues\tlabel\towner\nN-CANT-1\t\tgrounded\t\t\tsource\t不可|担当外\tできないと書く前にソースを読む\t検証担当\n')
  await put('ledger/items.tsv', 'id\tkind\ttitle\tsource\trefs\n')
  await put('.tadori/daily/2026-11-13.tsv', `${DAILY_HEAD}m1\tエージェント\ttoday\t実機が無いので No.21 は不可\t\t\t\tmanual\nm2\tエージェント\ttoday\t担当外\t\t\tsrc/gateway.ts:120 を読んだ\tmanual\n`)
  // 7 日より前の行は見ない
  await put('.tadori/daily/2026-11-01.tsv', `${DAILY_HEAD}m1\tエージェント\ttoday\t古い行も不可\t\t\t\tmanual\n`)
})
afterAll(async () => { await rm(dir, { recursive: true, force: true }) })

describe('grounded の漏れ', () => {
  test('直近 7 日の 1 日の進行で、根拠の無い「不可」の行だけを漏れに出し、check の文に載せる', async () => {
    const { state } = await loadState(dir, '2026-11-13')
    const grounded = state.leaks.filter(l => l.rule === 'N-CANT-1')
    expect(grounded.map(l => l.itemId)).toEqual(['2026-11-13#m1'])
    expect(grounded[0]).toMatchObject({ file: '.tadori/daily/2026-11-13.tsv', line: 2, owner: '検証担当' })
    expect(formatCheck(state)).toMatch(/2026-11-13.*m1.*不可/)
  })
})
