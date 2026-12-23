import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { execFile } from 'node:child_process'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { importRecords } from '../src/import.js'

const run = promisify(execFile)
const EXAMPLE = resolve(import.meta.dirname, '../../../examples/lend-v12')
let dir = ''

// 見本の案件を git のリポジトリにし、ほかの台帳から書き出した指摘メモ（架空）を置く
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'tadori-import-'))
  await cp(EXAMPLE, dir, { recursive: true })
  await writeFile(join(dir, 'review.csv'), '件名,元,本文\n延滞の翌日に借りられた,TC-07,長い本文は写さない\n上限を超えた,TC-99,台帳に無い元\n', 'utf8')
  await run('git', ['init', '-q'], { cwd: dir })
  await run('git', ['config', 'user.email', 'test@example.invalid'], { cwd: dir })
  await run('git', ['config', 'user.name', 'test'], { cwd: dir })
  await run('git', ['add', '.'], { cwd: dir })
  await run('git', ['commit', '-q', '-m', 'init'], { cwd: dir })
})
afterAll(async () => { await rm(dir, { recursive: true, force: true }) })

describe('tadori import（散らばった記録を台帳の行に起こす）', () => {
  test('--write が無ければ下見だけで、台帳は変えない', async () => {
    const before = await readFile(join(dir, 'ledger/items.tsv'), 'utf8')
    const text = await importRecords(dir, join(dir, 'review.csv'), { kind: 'F', title: '件名', refs: '元' }, false)

    expect(text).toContain('F-03')
    expect(text).toContain('延滞の翌日に借りられた')
    expect(text).toContain('review.csv:2')
    expect(text).toMatch(/3 行目.*TC-99|line 3.*TC-99/)
    expect(text).toMatch(/--write/)
    expect(await readFile(join(dir, 'ledger/items.tsv'), 'utf8')).toBe(before)
  })

  test('--write で起こせる行だけを台帳に足し、1 回で commit する。本文は写さない', async () => {
    const text = await importRecords(dir, join(dir, 'review.csv'), { kind: 'F', title: '件名', refs: '元' }, true)
    const ledger = await readFile(join(dir, 'ledger/items.tsv'), 'utf8')
    const { stdout } = await run('git', ['log', '-1', '--format=%s'], { cwd: dir })

    expect(ledger).toMatch(/F-03\tF\t延滞の翌日に借りられた\treview\.csv:2\tTC-07/)
    expect(ledger).not.toContain('長い本文')
    expect(ledger).not.toContain('上限を超えた')
    expect(stdout).toMatch(/review\.csv/)
    expect(text).toMatch(/1/)
  })

  test('もう一度流しても重ならない（ID の列があれば、その ID で見分ける）', async () => {
    await writeFile(join(dir, 'ids.tsv'), 'id\t件名\nF-03\t前に起こした\n', 'utf8')
    const text = await importRecords(dir, join(dir, 'ids.tsv'), { kind: 'F', title: '件名', id: 'id' }, true)

    expect(text).toMatch(/F-03/)
    expect(text).toMatch(/もうあります|already in the ledger/)
  })
})
