import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createMcpHandler } from '../src/mcp.js'

const GLOSSARY = resolve(import.meta.dirname, '../../ui/static/glossary.tsv')
type ToolResult = { content: Array<{ type: string; text: string }>; isError?: boolean }

let dir = ''
let handle: ReturnType<typeof createMcpHandler>
const tool = async (name: string, args: Record<string, unknown> = {}) =>
  ((await handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })) as { result: ToolResult }).result
const textOf = (r: ToolResult) => r.content[0]?.text ?? ''

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'tadori-mcp-wiki-'))
  handle = createMcpHandler({ glossaryPath: GLOSSARY, version: '0.0.1', projectDir: dir, today: '2026-12-15' })
})
afterAll(async () => { await rm(dir, { recursive: true, force: true }) })

describe('MCP の wiki の道具', () => {
  test('wiki_write で書き、wiki_pages で並べて探し、wiki_read で読み、wiki_remove で消す', async () => {
    expect(textOf(await tool('wiki_pages'))).toMatch(/wiki_write/)
    expect((await tool('wiki_write', { name: 'local-env', text: '# ローカル環境\n\n- 管理者: admin-local（パスワードは共有の金庫）\n' })).isError).toBeUndefined()
    expect(textOf(await tool('wiki_pages'))).toContain('local-env: ローカル環境')
    expect(textOf(await tool('wiki_pages', { query: 'admin' }))).toContain('3: - 管理者: admin-local')
    expect(textOf(await tool('wiki_read', { name: 'local-env' }))).toContain('# ローカル環境')
    expect((await tool('wiki_remove', { name: 'local-env' })).isError).toBeUndefined()
    expect((await tool('wiki_read', { name: 'local-env' })).isError).toBe(true)
  })

  test('秘密の値を書こうとすると isError で断り、どの行かを返す', async () => {
    const result = await tool('wiki_write', { name: 'accounts', text: '# 試験用アカウント\n- password: hunter22\n' })
    expect(result.isError).toBe(true)
    expect(textOf(result)).toMatch(/2/)
    expect((await tool('wiki_read', { name: 'accounts' })).isError).toBe(true)
  })
})
