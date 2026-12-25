import { describe, expect, test, beforeAll } from 'vitest'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const ROOT = resolve(import.meta.dirname, '../..')
const WRITE_HOOK = join(ROOT, '.claude/hooks/deny-write.mjs')
const MSG_HOOK = join(ROOT, '.githooks/commit-msg.mjs')
const env = { ...process.env, OSS_DENY_WORDS: '架空太郎\nfoo-bar' }

function writeHook(input) {
  return spawnSync('node', [WRITE_HOOK], {
    input: JSON.stringify(input),
    env: { ...env, CLAUDE_PROJECT_DIR: ROOT },
    encoding: 'utf8',
  })
}

describe('書き込む前のフック（Edit / Write / MultiEdit）', () => {
  test('禁止語を含む書き込みは exit 2 で止め、語そのものは出さない', () => {
    const r = writeHook({ tool_name: 'Write', tool_input: { file_path: join(ROOT, 'x.ts'), content: 'a 架空太郎 b' } })
    expect(r.status).toBe(2)
    expect(r.stderr).not.toContain('架空太郎')
  })
  test('出どころを書いたコメントは止める', () => {
    const r = writeHook({ tool_name: 'Edit', tool_input: { file_path: join(ROOT, 'x.ts'), new_string: '// 山田' + 'の指示' } })
    expect(r.status).toBe(2)
  })
  test('MultiEdit の各編集も見る', () => {
    const edits = [{ new_string: 'ok' }, { new_string: 'FOO-BAR' }]
    const r = writeHook({ tool_name: 'MultiEdit', tool_input: { file_path: join(ROOT, 'x.ts'), edits } })
    expect(r.status).toBe(2)
  })
  test('問題の無い書き込みは exit 0', () => {
    const r = writeHook({ tool_name: 'Write', tool_input: { file_path: join(ROOT, 'x.ts'), content: 'const a = 1' } })
    expect(r.status).toBe(0)
  })
  test('リポジトリの外のファイルは見ない', () => {
    const r = writeHook({ tool_name: 'Write', tool_input: { file_path: join(tmpdir(), 'x.ts'), content: '架空太郎' } })
    expect(r.status).toBe(0)
  })
  test('一覧が空ならリポジトリの中への書き込みを止める', () => {
    const r = spawnSync('node', [WRITE_HOOK], {
      input: JSON.stringify({ tool_name: 'Write', tool_input: { file_path: join(ROOT, 'x.ts'), content: 'a' } }),
      env: { ...process.env, CLAUDE_PROJECT_DIR: ROOT, OSS_DENY_WORDS: '', OSS_DENY_WORDS_FILE: join(tmpdir(), 'none.txt'), HOME: tmpdir(), USERPROFILE: tmpdir() },
      encoding: 'utf8',
    })
    expect(r.status).toBe(2)
  })
})

describe('commit-msg のフック', () => {
  let repo
  beforeAll(() => {
    repo = mkdtempSync(join(tmpdir(), 'guard-'))
    const git = (...a) => spawnSync('git', a, { cwd: repo, encoding: 'utf8' })
    git('init', '-q')
    mkdirSync(join(repo, 'src'))
    writeFileSync(join(repo, 'src/a.ts'), '// 外の仕様で 0 を許す\nconst a = 0\n')
    git('add', '.')
  })
  function run(message) {
    const file = join(repo, 'MSG')
    writeFileSync(file, message)
    return spawnSync('node', [MSG_HOOK, file], { cwd: repo, env, encoding: 'utf8' })
  }
  test('足したコメントの意図の節が無ければ止める', () => {
    expect(run('feat: 足す\n\n0 を許す必要があるため\n').status).toBe(1)
  })
  test('意図の節があれば通る', () => {
    const r = run('feat: 足す\n\n0 を許す必要があるため\n\nコメントの意図:\n- src/a.ts の頭 → 外の仕様で 0 を許すため\n')
    expect(r.stderr).toBe('')
    expect(r.status).toBe(0)
  })
  test('禁止語が入れば止め、語そのものは出さない', () => {
    const r = run('feat: 足す\n\n架空太郎の件\n\nコメントの意図:\n- src/a.ts → 理由\n')
    expect(r.status).toBe(1)
    expect(r.stderr).not.toContain('架空太郎')
  })
  test('出どころの形が入れば止める', () => {
    expect(run('feat: 足す\n\n山田' + 'の依頼のため\n\nコメントの意図:\n- src/a.ts → 理由\n').status).toBe(1)
  })
})

describe('公開リポの個人情報の検査（oss-privacy-check.sh）', () => {
  const SCRIPT = process.env.PRIVACY_SCRIPT ?? join(ROOT, '.github/scripts/oss-privacy-check.sh')
  let repo
  beforeAll(() => {
    repo = mkdtempSync(join(tmpdir(), 'privacy-'))
    const git = (...a) => spawnSync('git', a, { cwd: repo, encoding: 'utf8' })
    git('init', '-q')
    git('-c', 'user.name=t', '-c', 'user.email=t@users.noreply.github.com', 'commit', '-q', '--allow-empty', '-m', 'init')
    writeFileSync(join(repo, 'a.txt'), 'see mail.example.invalid here\n')
    git('add', 'a.txt')
  })
  const run = (extra) =>
    spawnSync('bash', [SCRIPT], { cwd: repo, env: { ...process.env, ...extra }, encoding: 'utf8' })

  test('自分のリポジトリで一覧が空なら、スキップで緑にせず失敗にする', () => {
    expect(run({ OSS_DENY_WORDS: '', OSS_REQUIRE_DENY_WORDS: '1' }).status).toBe(1)
  })
  test('一覧の語を正規表現として読む', () => {
    expect(run({ OSS_DENY_WORDS: 'mail[.]example[.]invalid' }).status).toBe(1)
  })
  test('当たらなければ通る', () => {
    expect(run({ OSS_DENY_WORDS: 'nothing-here' }).status).toBe(0)
  })
})
