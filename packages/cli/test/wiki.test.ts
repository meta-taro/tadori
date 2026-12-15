import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DailyInputError } from '../src/daily.js'
import { readPage, removePage, wikiPages, writePage } from '../src/wiki.js'

// 架空の案件の wiki。試験用アカウントの一覧・ローカル環境・備忘メモのような覚え書きを、人とエージェントが読み書きする
let dir = ''
beforeAll(async () => { dir = await mkdtemp(join(tmpdir(), 'tadori-wiki-')) })
afterAll(async () => { await rm(dir, { recursive: true, force: true }) })

describe('wiki の口（画面・MCP が使う）', () => {
  test('書く・読む・並べる・言葉で探す・消す', async () => {
    await writePage(dir, 'test-accounts', { text: '# 試験用アカウント\n\n| アカウント | 権限 | パスワード |\n|---|---|---|\n| admin-test | 管理者 | 共有の金庫 |\n| user-test | 一般 | 共有の金庫 |\n' })
    await writePage(dir, 'memo', { text: '# 備忘メモ\n\n- 試験の環境は 18 時に止まる\n' })
    expect((await wikiPages(dir)).map(p => p.title)).toEqual(['備忘メモ', '試験用アカウント'])
    expect((await readPage(dir, 'test-accounts')).text).toContain('admin-test')
    const found = await wikiPages(dir, '管理者')
    expect(found.map(p => p.name)).toEqual(['test-accounts'])
    expect(found[0]?.matches).toEqual([{ line: 5, text: '| admin-test | 管理者 | 共有の金庫 |' }])
    await removePage(dir, 'memo')
    expect((await wikiPages(dir)).map(p => p.name)).toEqual(['test-accounts'])
  })

  test('無いページは 404、秘密の値・読めない名前・文字でない本文は入力の誤り', async () => {
    await expect(readPage(dir, 'none')).rejects.toMatchObject({ status: 404 })
    await expect(removePage(dir, 'none')).rejects.toMatchObject({ status: 404 })
    await expect(writePage(dir, 'test-accounts', { text: '- password: hunter22\n' })).rejects.toBeInstanceOf(DailyInputError)
    await expect(writePage(dir, '../x', { text: 'x' })).rejects.toBeInstanceOf(DailyInputError)
    await expect(writePage(dir, 'x', { text: 3 })).rejects.toBeInstanceOf(DailyInputError)
    expect((await readPage(dir, 'test-accounts')).text).not.toContain('hunter22')
  })
})
