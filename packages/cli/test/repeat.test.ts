import { afterAll, describe, expect, test } from 'vitest'
import { appendFileSync, cpSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createMcpHandler } from '../src/mcp.js'

type ToolResult = { content: Array<{ type: string; text: string }>; isError?: boolean }

const GLOSSARY = resolve(import.meta.dirname, '../../ui/static/glossary.tsv')
const EXAMPLE = resolve(import.meta.dirname, '../../../examples/lend-v12')
const work = mkdtempSync(join(tmpdir(), 'tadori-repeat-'))
afterAll(() => rmSync(work, { recursive: true, force: true }))

/** 見本の案件を写し、F-02 と同じ漏れがまた出た指摘 F-09 を足した案件 */
function withRepeat(): string {
  const dir = join(work, 'with-repeat')
  cpSync(EXAMPLE, dir, { recursive: true })
  appendFileSync(join(dir, 'ledger/items.tsv'), 'F-09\tF\t延滞の翌日に借りられた（受入）\t指摘の台帳\tTC-07、F-02\t\t\n')
  return dir
}

const call = async (projectDir: string) => {
  const handle = createMcpHandler({ glossaryPath: GLOSSARY, version: '0.0.1', projectDir, today: '2026-11-05' })
  return ((await handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'repeat', arguments: {} } })) as { result: ToolResult }).result
}
const textOf = (r: ToolResult) => r.content[0]?.text ?? ''

describe('MCP の repeat（同じ漏れの繰り返し）', () => {
  test('前の指摘を refs に書いた指摘を、元の指摘の下に並べる', async () => {
    const body = textOf(await call(withRepeat()))

    expect(body).toContain('F-02')
    expect(body).toContain('F-09')
    expect(body).toContain('延滞の翌日に借りられた')
  })

  test('元の指摘に再発防止の行が無ければ、無いと書く（足りているかは判定しない）', async () => {
    const body = textOf(await call(withRepeat()))

    expect(body).toMatch(/再発防止の行はまだありません|no preventive row yet/)
  })

  test('繰り返しが無い案件では、無いと返す', async () => {
    const result = await call(EXAMPLE)

    expect(result.isError).toBeUndefined()
    expect(textOf(result)).toMatch(/繰り返した指摘はありません|No finding repeats/)
  })

  test('tools/list に repeat がある', async () => {
    const handle = createMcpHandler({ glossaryPath: GLOSSARY, version: '0.0.1', projectDir: EXAMPLE, today: '2026-11-05' })
    const res = (await handle({ jsonrpc: '2.0', id: 1, method: 'tools/list' })) as { result: { tools: Array<{ name: string }> } }

    expect(res.result.tools.map(t => t.name)).toContain('repeat')
  })
})
