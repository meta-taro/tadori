import { describe, expect, test } from 'vitest'
import { resolve } from 'node:path'
import { createMcpHandler } from '../src/mcp.js'

type ToolResult = { content: Array<{ type: string; text: string }>; isError?: boolean }

const GLOSSARY = resolve(import.meta.dirname, '../../ui/static/glossary.tsv')
const EXAMPLE = resolve(import.meta.dirname, '../../../examples/lend-v12')
const handle = createMcpHandler({ glossaryPath: GLOSSARY, version: '0.0.1', projectDir: EXAMPLE, today: '2026-11-05' })
const tool = async (args: Record<string, unknown>) =>
  ((await handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'before', arguments: args } })) as { result: ToolResult }).result
const textOf = (r: ToolResult) => r.content[0]?.text ?? ''

describe('MCP の before（改修に手を付ける前に読む、過去の指摘と再発防止）', () => {
  test('改修の行（延滞の節 DD-3.2）につながる過去の指摘と、つながった行を返す', async () => {
    const result = await tool({ ids: ['DD-3.2'] })

    expect(result.isError).toBeUndefined()
    expect(textOf(result)).toContain('F-02')
    expect(textOf(result)).toContain('延滞中なのに借りられた')
    expect(textOf(result)).toMatch(/DD-3\.2/)
  })

  test('再発防止もルールも無い指摘には、無いことを書く（足りているとは判定しない）', async () => {
    const body = textOf(await tool({ ids: ['DD-3.2'] }))

    expect(body).toMatch(/再発防止の行はまだありません|no preventive row yet/)
  })

  test('つながる指摘が無ければ、無いと返す（別の節 DD-2.3 には F-02 を出さない）', async () => {
    const body = textOf(await tool({ ids: ['DD-2.3'] }))

    expect(body).not.toContain('F-02')
    expect(body).toMatch(/過去の指摘はありません|No past finding/)
  })

  test('台帳に無い ID は isError で返す', async () => {
    const result = await tool({ ids: ['W-99'] })

    expect(result.isError).toBe(true)
    expect(textOf(result)).toContain('W-99')
  })

  test('tools/list に before がある', async () => {
    const res = (await handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' })) as { result: { tools: Array<{ name: string }> } }

    expect(res.result.tools.map(t => t.name)).toContain('before')
  })
})
