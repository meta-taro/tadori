import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { execFile } from 'node:child_process'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { appendSeen, readCheckpointLog, readSeen } from '@tadori/core'
import { recordCheckpoint } from '../src/checkpoint.js'
import { createMcpHandler } from '../src/mcp.js'
import { stagedDiff } from '../src/staged-diff.js'

const run = promisify(execFile)
const GLOSSARY = resolve(import.meta.dirname, '../../ui/static/glossary.tsv')
const EXAMPLE = resolve(import.meta.dirname, '../../../examples/lend-v12')
let dir = ''
let repo = ''
let reposFile = ''
const git = (cwd: string, ...args: string[]) => run('git', args, { cwd })
const answers = [{ rule: 'N1', result: 'ok' as const, where: 'a.txt:1' }]
const lastRun = async () => (await readCheckpointLog(dir)).at(-1)?.run ?? ''

// 見本の案件（N1 をコミット前に効かせる）と、別のリポジトリ（コミットが 1 つ）を作る
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'tadori-staged-diff-'))
  await cp(EXAMPLE, dir, { recursive: true })
  repo = await mkdtemp(join(tmpdir(), 'tadori-staged-repo-'))
  reposFile = join(await mkdtemp(join(tmpdir(), 'tadori-repos-')), 'repos.tsv')
  for (const cwd of [dir, repo]) {
    await git(cwd, 'init', '-q')
    await git(cwd, 'config', 'user.email', 'test@example.invalid')
    await git(cwd, 'config', 'user.name', 'test')
  }
  await git(dir, 'add', '.')
  await git(dir, 'commit', '-q', '-m', 'init')
  const handle = createMcpHandler({ glossaryPath: GLOSSARY, version: '0.0.1', projectDir: dir, today: '2026-12-02' })
  await handle({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'rule_update', arguments: { id: 'N1', at: 'cases-written|before-commit' } } })
  await writeFile(join(repo, 'a.txt'), 'one\n')
  await git(repo, 'add', 'a.txt')
  await git(repo, 'commit', '-q', '-m', 'first')
})
afterAll(async () => {
  for (const d of [dir, repo]) await rm(d, { recursive: true, force: true })
})

describe('コミット前の記録の差分を画面で見せる', () => {
  test('記録するとリポジトリの場所をこの PC に覚え、案件の記録にはパスを残さない', async () => {
    await writeFile(join(repo, 'a.txt'), 'two\n')
    await git(repo, 'add', 'a.txt')
    const written = await recordCheckpoint(dir, { at: 'before-commit', repo, who: 'エージェント', answers }, reposFile)
    expect(await readFile(reposFile, 'utf8')).toBe(`${basename(repo)}\t${repo}\n`)
    expect(await readFile(join(dir, '.tadori/checkpoint-log.tsv'), 'utf8')).not.toContain(repo)
    const diff = await stagedDiff(dir, written.run, reposFile)
    expect(diff?.state).toBe('staged')
    expect(diff?.diff).toMatch(/-one\n\+two/)
  })

  test('記録のあとで stage が変わったら changed（差分は記録したときのもの）、そのままコミットしたら committed', async () => {
    const id = await lastRun()
    await writeFile(join(repo, 'a.txt'), 'three\n')
    await git(repo, 'add', 'a.txt')
    const changed = await stagedDiff(dir, id, reposFile)
    expect(changed?.state).toBe('changed')
    expect(changed?.diff).toContain('+two')
    await writeFile(join(repo, 'a.txt'), 'two\n')
    await git(repo, 'add', 'a.txt')
    await git(repo, 'commit', '-q', '-m', 'second')
    const committed = await stagedDiff(dir, id, reposFile)
    expect(committed?.state).toBe('committed')
    expect(committed?.diff).toMatch(/second[\s\S]*-one\n\+two/)
    // そのあとにコミットを重ねても、記録した木のコミットと親の差分を出す
    await writeFile(join(repo, 'b.txt'), 'later\n')
    await git(repo, 'add', 'b.txt')
    await git(repo, 'commit', '-q', '-m', 'third')
    const later = await stagedDiff(dir, id, reposFile)
    expect(later?.state).toBe('committed')
    expect(later?.diff).toMatch(/second[\s\S]*\+two/)
    expect(later?.diff).not.toContain('later')
  })

  test('課題を付けて記録できる（台帳か WBS にある ID だけ）。issue の列が無い古い記録は、中身を変えずに列を足す', async () => {
    const logFile = join(dir, '.tadori/checkpoint-log.tsv')
    // issue の列が無かったころの見出しに戻しておく
    const text = await readFile(logFile, 'utf8')
    const [head = '', ...body] = text.split('\n')
    await writeFile(logFile, [head.replace(/\tissue$/, ''), ...body.map(l => l.replace(/\t[^\t]*$/, ''))].join('\n'))
    await writeFile(join(repo, 'a.txt'), 'four\n')
    await git(repo, 'add', 'a.txt')
    await expect(recordCheckpoint(dir, { at: 'before-commit', repo, issue: 'NO-SUCH', who: 'エージェント', answers }, reposFile)).rejects.toThrow()
    const written = await recordCheckpoint(dir, { at: 'before-commit', repo, issue: 'F-02', who: 'エージェント', answers }, reposFile)
    const log = await readCheckpointLog(dir)
    expect(log.filter(r => r.run === written.run).every(r => r.issue === 'F-02')).toBe(true)
    expect(log.filter(r => r.run !== written.run).every(r => r.issue === '')).toBe(true)
    expect((await readFile(logFile, 'utf8')).split('\n')[0]?.endsWith('\tnote\tissue')).toBe(true)
  })

  test('人の［見た］：記録にある回とルールだけ、名前つきで残す（同じ人の同じ印は重ねない）', async () => {
    const id = await lastRun()
    await expect(appendSeen(dir, { run: id, rules: ['N1'], who: '' })).rejects.toThrow()
    await expect(appendSeen(dir, { run: 'no-such', rules: ['N1'], who: '人' })).rejects.toThrow()
    await expect(appendSeen(dir, { run: id, rules: ['N9'], who: '人' })).rejects.toThrow()
    expect(await appendSeen(dir, { run: id, rules: ['N1'], who: '人' })).not.toBeNull()
    expect(await appendSeen(dir, { run: id, rules: ['N1'], who: '人' })).toBeNull()
    expect((await readSeen(dir)).map(s => [s.run, s.rule, s.who])).toEqual([[id, 'N1', '人']])
  })

  test('この PC が場所を知らない・記録に無い回は、読まずに断る', async () => {
    const id = await lastRun()
    expect((await stagedDiff(dir, id, join(tmpdir(), 'tadori-no-such-repos.tsv')))?.state).toBe('missing')
    expect(await stagedDiff(dir, 'no-such-run', reposFile)).toBeNull()
  })
})
