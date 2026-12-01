import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { cp, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { briefText } from '../src/brief.js'

const EXAMPLE = resolve(import.meta.dirname, '../../../examples/lend-v12')
const TODAY = '2026-12-01'
let dir = ''

// 架空の案件の WBS を、期限を過ぎた・近い・遠いタスクと、備考の列と課題の列を持つ形に差し替える
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'tadori-brief-'))
  await cp(EXAMPLE, dir, { recursive: true })
  await writeFile(join(dir, '.tadori/project.tsv'), 'name\tbrief_columns\n見本\tnote\n')
  await writeFile(join(dir, 'ledger/wbs.tsv'), [
    'id\tphase\tname\tstart\tend\tstatus\towner\tissue\tnote',
    'W-01\tbd\t済んだ作業\t2026-11-01\t2026-11-20\tdone\tA\tBD-2\t',
    'W-02\tbd\t遅れている作業\t2026-11-01\t2026-11-28\tdoing\tA\tBD-2\t試験は 11/26 版で',
    'W-03\tbd\t今日まで\t2026-11-25\t2026-12-01\ttodo\tB\tBD-2\t',
    'W-04\tbd\t明後日まで\t2026-11-25\t2026-12-03\ttodo\tB\tBD-3\t',
    'W-05\tbd\t遠い作業\t2026-12-10\t2026-12-20\ttodo\tB\tBD-3\t',
  ].join('\n'))
})
afterAll(async () => { await rm(dir, { recursive: true, force: true }) })

describe('朝のまとめ（tadori brief）', () => {
  test('期限を過ぎた・近いタスクと、課題ごとの残り。案件が選んだ列を添える', async () => {
    const { text, notice } = await briefText(dir, { today: TODAY })
    expect(text).toMatch(/終了予定を過ぎたタスク（1 件）：\n- W-02 遅れている作業（A・3 日遅れ・note: 試験は 11\/26 版で）/)
    expect(text).toMatch(/2026-12-03 までに終了予定のタスク（2 件）：\n- W-03 今日まで（B・終了予定 2026-12-01）\n- W-04/)
    expect(text).not.toContain('W-05 遠い作業（')
    expect(text).not.toContain('W-01')
    expect(text).toMatch(/- BD-2 .*残り 2 件・いちばん近い終了予定 2026-11-28/)
    expect(text).toMatch(/- BD-3 .*残り 2 件/)
    expect(notice).toBe('tadori 朝のまとめ：終了予定を過ぎた 1 件・3 日以内に終了予定 2 件')
  })

  test('--at の節目の手順を添える（決めていない節目なら、そう言う）', async () => {
    const withSteps = await briefText(dir, { today: TODAY, at: 'cases-written' })
    expect(withSteps.text).toContain('N1')
    expect(withSteps.notice).toMatch(/朝の手順 2 件/)
    expect((await briefText(dir, { today: TODAY, at: 'morning' })).text).toMatch(/「morning」/)
  })
})
