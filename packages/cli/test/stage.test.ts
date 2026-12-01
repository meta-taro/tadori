import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { execFile } from 'node:child_process'
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { howTo } from '../src/guide.js'
import { createMcpHandler } from '../src/mcp.js'
import { commandOfHookInput, stageHookJson, stageText } from '../src/stage.js'

const run = promisify(execFile)
const GLOSSARY = resolve(import.meta.dirname, '../../ui/static/glossary.tsv')
const GUIDE = resolve(import.meta.dirname, '../guide.md')
const EXAMPLE = resolve(import.meta.dirname, '../../../examples/lend-v12')
const TODAY = '2026-12-01'

let dir = ''
let handle: ReturnType<typeof createMcpHandler>
const tool = async (name: string, args: Record<string, unknown>) =>
  ((await handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } })) as { result: { isError?: boolean } }).result

// 架空の案件に、MR を作った段と push した段を足し、それぞれに手順のルールを付ける
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'tadori-stage-'))
  await cp(EXAMPLE, dir, { recursive: true })
  await writeFile(join(dir, '.tadori/checkpoints.tsv'), 'id\tname\tnudge\tenter\ncases-written\t試験ケースを書き終えた\t\t\nbefore-post\t外へ投稿する前\t\t\nafter-mr\tMR を作った\t\tgh pr create\nafter-push\tpush した\t\t^git push\\b\n')
  await run('git', ['init', '-q'], { cwd: dir })
  await run('git', ['config', 'user.email', 'test@example.invalid'], { cwd: dir })
  await run('git', ['config', 'user.name', 'test'], { cwd: dir })
  await run('git', ['add', '.'], { cwd: dir })
  await run('git', ['commit', '-q', '-m', 'init'], { cwd: dir })
  handle = createMcpHandler({ glossaryPath: GLOSSARY, version: '0.0.1', projectDir: dir, today: TODAY })
  expect((await tool('rule_update', { id: 'N1', at: 'after-push', check: 'レビューを回し直す（howto:review）' })).isError).toBeFalsy()
  expect((await tool('rule_update', { id: 'N2', at: 'after-mr', check: 'MR を課題の行に貼る' })).isError).toBeFalsy()
})
afterAll(async () => { await rm(dir, { recursive: true, force: true }) })

describe('段に入った瞬間に手順を出す（tadori stage）', () => {
  test('合図に合わないコマンドでは何も出さない', async () => {
    const result = await stageText(dir, 'git status', TODAY)
    expect(result.text).toBe('')
    expect(stageHookJson(result, 'PostToolUse')).toBe('')
  })

  test('合図に合えば、その段の手順を出し、前の段の記録が今日無ければそれも出す', async () => {
    const result = await stageText(dir, 'git push origin feature', TODAY)
    expect(result.text).toMatch(/段 after-push（push した）に入りました/)
    expect(result.text).toContain('レビューを回し直す（howto:review）')
    expect(result.text).toMatch(/前の段 after-mr（MR を作った）の今日の記録がありません/)
    const json = JSON.parse(stageHookJson(result, 'PostToolUse')) as { systemMessage: string; hookSpecificOutput: { hookEventName: string; additionalContext: string } }
    expect(json.systemMessage).toMatch(/push した（手順 1 件）/)
    expect(json.hookSpecificOutput).toMatchObject({ hookEventName: 'PostToolUse', additionalContext: result.text })
  })

  test('最初の段には前の段が無い', async () => {
    expect((await stageText(dir, 'gh pr create --fill', TODAY)).text).not.toMatch(/前の段/)
  })

  test('フックの入力の JSON からコマンドを取り出す（壊れていれば空）', () => {
    expect(commandOfHookInput(JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git push' } }))).toBe('git push')
    expect(commandOfHookInput('not json')).toBe('')
  })

  test('読めない合図は、読み込みで断る', async () => {
    await writeFile(join(dir, '.tadori/checkpoints.tsv'), 'id\tname\tnudge\tenter\ncases-written\t試験ケースを書き終えた\t\t\nbefore-post\t外へ投稿する前\t\t\nafter-mr\tMR を作った\t\t(\nafter-push\tpush した\t\t^git push\n')
    await expect(stageText(dir, 'git push', TODAY)).rejects.toThrow(/正規表現として読めません/)
    await writeFile(join(dir, '.tadori/checkpoints.tsv'), 'id\tname\tnudge\tenter\ncases-written\t試験ケースを書き終えた\t\t\nbefore-post\t外へ投稿する前\t\t\nafter-mr\tMR を作った\t\tgh pr create\nafter-push\tpush した\t\t^git push\\b\n')
  })
})

describe('案件の手順を how_to で引く（.tadori/howto/）', () => {
  test('案件の話題を一覧に並べ、名前でも howto:名前 でも引ける', async () => {
    await mkdir(join(dir, '.tadori/howto'), { recursive: true })
    await writeFile(join(dir, '.tadori/howto/review.md'), '# レビューの回し方\n\n1. 回し直す\n')
    const list = await howTo(GUIDE, '', dir)
    expect(list.text).toMatch(/この案件の話題/)
    expect(list.text).toMatch(/review：レビューの回し方/)
    expect((await howTo(GUIDE, 'review', dir)).text).toContain('1. 回し直す')
    expect((await howTo(GUIDE, 'howto:review', dir)).text).toContain('1. 回し直す')
  })

  test('案件のフォルダが無ければ製品の話題だけ', async () => {
    expect((await howTo(GUIDE, '')).text).not.toMatch(/この案件の話題/)
  })
})
