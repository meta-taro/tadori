import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createMcpHandler } from '../src/mcp.js'

// 架空の見本を写し、人の記録（日付ごとの md）を置いて、find_items と trace で引けるかを見る
const GLOSSARY = resolve(import.meta.dirname, '../../ui/static/glossary.tsv')
const EXAMPLE = resolve(import.meta.dirname, '../../../examples/lend-v12')
type ToolResult = { content: Array<{ type: string; text: string }>; isError?: boolean }
let dir = ''
let tool: (name: string, args: Record<string, unknown>) => Promise<string>
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'tadori-human-logs-'))
  await cp(EXAMPLE, dir, { recursive: true })
  await writeFile(join(dir, '.tadori/human-logs.tsv'), 'path\tlabel\nnotes/people\t人の記録\nnotes/missing\t無い場所\n', 'utf8')
  await mkdir(join(dir, 'notes/people'), { recursive: true })
  await writeFile(join(dir, 'notes/people/2026-11-04.md'), '# 11/4\n朝会：F-02 の直しは明日\nチャットに貼った：返却の締め時刻の相談\n', 'utf8')
  const handle = createMcpHandler({ glossaryPath: GLOSSARY, version: '0.0.1', projectDir: dir, today: '2026-11-05' })
  tool = async (name, args) => {
    const res = await handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) as { result: ToolResult }
    return res.result.content.at(0)?.text ?? ''
  }
})
afterAll(async () => { await rm(dir, { recursive: true, force: true }) })

describe('人の記録を MCP で引く', () => {
  test('find_items：台帳の行に加えて、語を含む人の記録の行を、日付・場所・行の番号付きで返す', async () => {
    const text = await tool('find_items', { query: 'F-02' })
    expect(text).toMatch(/F-02/)
    expect(text).toContain('2026-11-04 人の記録 notes/people/2026-11-04.md:2 朝会：F-02 の直しは明日')
  })

  test('find_items：台帳に無く、人の記録にだけある語も引ける。読めない場所は知らせる', async () => {
    const text = await tool('find_items', { query: '締め時刻' })
    expect(text).toContain('notes/people/2026-11-04.md:3')
    expect(text).toMatch(/notes\/missing/)
  })

  test('trace：その ID が出てくる人の記録の行を、つながりのあとに出す', async () => {
    const text = await tool('trace', { id: 'F-02' })
    expect(text).toMatch(/✗/)
    expect(text).toContain('notes/people/2026-11-04.md:2')
  })
})
