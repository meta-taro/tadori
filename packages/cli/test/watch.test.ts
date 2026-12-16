import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, test } from 'vitest'
import { isWatchedFile, projectSignature } from '../src/watch.js'

describe('projectSignature（見張りの知らせが届かない置き場所のための見比べ）', () => {
  let dir = ''
  afterEach(async () => { if (dir) await rm(dir, { recursive: true, force: true }) })

  test('TSV が書き換わると変わり、見張らないファイルや .git の中が変わっても変わらない', async () => {
    dir = await mkdtemp(join(tmpdir(), 'tadori-watch-'))
    await mkdir(join(dir, '.tadori', 'daily'), { recursive: true })
    await mkdir(join(dir, '.git'), { recursive: true })
    await writeFile(join(dir, '.tadori', 'daily', '2026-11-26.tsv'), 'id\twho\n')
    const before = await projectSignature(dir)
    await writeFile(join(dir, 'notes.md'), '# メモ')
    await writeFile(join(dir, '.git', 'x.tsv'), 'a')
    expect(await projectSignature(dir)).toBe(before)
    await writeFile(join(dir, '.tadori', 'daily', '2026-11-26.tsv'), 'id\twho\nm1\t設計担当\n')
    expect(await projectSignature(dir)).not.toBe(before)
  })

  test('予定（.tadori/calendar の YAML）と wiki（.tadori/wiki の md）が書き換わっても変わる', async () => {
    dir = await mkdtemp(join(tmpdir(), 'tadori-watch-'))
    await mkdir(join(dir, '.tadori', 'calendar', '2026', '12'), { recursive: true })
    await mkdir(join(dir, '.tadori', 'wiki'), { recursive: true })
    const before = await projectSignature(dir)
    await writeFile(join(dir, '.tadori', 'calendar', '2026', '12', '16.yaml'), 'events: []\n')
    const afterEvent = await projectSignature(dir)
    expect(afterEvent).not.toBe(before)
    await writeFile(join(dir, '.tadori', 'wiki', 'はじめに.md'), '# はじめに')
    expect(await projectSignature(dir)).not.toBe(afterEvent)
  })
})

describe('isWatchedFile（OS の見張りの知らせのうち、画面へ伝えるもの）', () => {
  test('案件の TSV・予定の YAML・wiki の md を伝え、それ以外と .git の中は伝えない', () => {
    expect(isWatchedFile('.tadori\\daily\\2026-12-16.tsv')).toBe(true)
    expect(isWatchedFile('ledger/items.tsv')).toBe(true)
    expect(isWatchedFile('.tadori\\calendar\\2026\\12\\16.yaml')).toBe(true)
    expect(isWatchedFile('.tadori/calendar/recurring.yaml')).toBe(true)
    expect(isWatchedFile('.tadori/wiki/はじめに.md')).toBe(true)
    expect(isWatchedFile('notes.md')).toBe(false)
    expect(isWatchedFile('config.yaml')).toBe(false)
    expect(isWatchedFile('.git/x.tsv')).toBe(false)
    expect(isWatchedFile(null)).toBe(true)
  })
})
