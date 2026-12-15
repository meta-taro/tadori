import { afterAll, describe, expect, test } from 'vitest'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { listWikiPages, readWikiPage, removeWikiPage, WikiSecretError, writeWikiPage } from '../src/infrastructure/wiki-store.js'

const made: string[] = []
afterAll(async () => { for (const d of made) await rm(d, { recursive: true, force: true }) })
const dirOf = async () => { const d = await mkdtemp(join(tmpdir(), 'tadori-wiki-')); made.push(d); return d }

describe('案件の wiki（.tadori/wiki/ の md）', () => {
  test('1 ページ＝1 つの md。書く・読む・並べる（題は最初の見出し）・消す', async () => {
    const dir = await dirOf()
    expect(await listWikiPages(dir)).toEqual([])
    expect(await readWikiPage(dir, 'local-env')).toBeNull()
    await writeWikiPage(dir, 'local-env', '# ローカル環境\n\n- 起動: pnpm dev\n', 'wiki を書いた')
    await writeWikiPage(dir, 'memo', '覚え書き\n', 'wiki を書いた')
    expect(await readFile(join(dir, '.tadori/wiki/local-env.md'), 'utf8')).toContain('pnpm dev')
    expect((await readWikiPage(dir, 'local-env'))?.text).toContain('# ローカル環境')
    const pages = await listWikiPages(dir)
    expect(pages.map(p => [p.name, p.title])).toEqual([['local-env', 'ローカル環境'], ['memo', 'memo']])
    expect(pages[0]?.updated).toMatch(/^\d{4}-\d{2}-\d{2}T/)
    await removeWikiPage(dir, 'memo', 'wiki のページを消した')
    expect((await listWikiPages(dir)).map(p => p.name)).toEqual(['local-env'])
  })

  test('秘密の値がある本文は書かず、どの行かを言って断る（ファイルは前のまま）', async () => {
    const dir = await dirOf()
    await writeWikiPage(dir, 'accounts', '# 試験用アカウント\n', '置いた')
    const error = await writeWikiPage(dir, 'accounts', '# 試験用アカウント\n- パスワード: Abc12345!\n', '直した').catch((e: unknown) => e)
    expect(error).toBeInstanceOf(WikiSecretError)
    expect((error as WikiSecretError).lines.map(l => l.line)).toEqual([2])
    expect((await readWikiPage(dir, 'accounts'))?.text).toBe('# 試験用アカウント\n')
  })

  test('読めない名前は断る（フォルダの外へ出られない）', async () => {
    const dir = await dirOf()
    await expect(writeWikiPage(dir, '../escape', 'x', 'x')).rejects.toThrow(/escape/)
    await expect(readWikiPage(dir, '../../etc/passwd')).rejects.toThrow(/passwd/)
  })
})
