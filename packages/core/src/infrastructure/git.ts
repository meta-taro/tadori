import { execFile } from 'node:child_process'
import { realpath } from 'node:fs/promises'
import { promisify } from 'node:util'
import { t } from '../i18n.js'

const run = promisify(execFile)

export interface CommitResult {
  readonly committed: boolean
  /** commit しなかった理由（画面とエージェントにそのまま見せる） */
  readonly reason?: string
  /** commit したあと、push していない commit の数。push 先が設定されていなければ null */
  readonly unpushed?: number | null
}

/** push していない commit の数（push 先が無ければ null）。tadori は push しない。人に知らせるためだけに数える */
async function unpushedCount(dir: string): Promise<number | null> {
  try {
    const { stdout } = await run('git', ['rev-list', '--count', '@{upstream}..HEAD'], { cwd: dir })
    return Number(stdout.trim())
  } catch {
    // push 先（upstream）が設定されていないクローン・ブランチ
    return null
  }
}

/**
 * 案件のフォルダが git リポジトリの最上位から見てどこにあるか（例：`examples/lend/`）。
 * 最上位そのもの・git の外なら空。ほかの道具に「リポジトリの中のどのファイルか」を渡すために使う。
 */
export async function repositoryPrefix(dir: string): Promise<string> {
  try {
    const { stdout } = await run('git', ['rev-parse', '--show-prefix'], { cwd: dir })
    return stdout.trim()
  } catch {
    // git が無い・git 管理外：案件のフォルダを最上位とみなす
    return ''
  }
}

/**
 * ファイルごとに、最後に変えた commit（短い ID と commit の日時）。commit の無いファイルは入れない。
 * 承認のあとに文書が変わったかを見るためだけに使う（読むだけ）
 */
export async function lastCommits(dir: string, files: readonly string[]): Promise<Record<string, { commit: string; date: string }>> {
  const entries = await Promise.all(files.map(async file => {
    try {
      const { stdout } = await run('git', ['log', '-1', '--format=%h%x09%cI', '--', file], { cwd: dir })
      const [commit, date] = stdout.trim().split('\t')
      return commit && date ? [[file, { commit, date }] as const] : []
    } catch {
      // git が無い・git 管理外：比べる commit が無いので、承認はそのまま（承認の記録だけで決める）
      return []
    }
  }))
  return Object.fromEntries(entries.flat())
}

const RULESETS_DIR = '.tadori/rulesets'
const DATE_MARK = '\u0001'
const RULE_LOG_BUFFER = 64 * 1024 * 1024

/**
 * ルールごとに、ルールセット（.tadori/rulesets/*.tsv）にその ID の行が最初に入った commit の日（YYYY-MM-DD）。
 * 古い commit から順に差分を読み、足された行の先頭の列（ID）を最初に見た日を取る。
 * 直した・別のファイルへ移したルールも、最初に入った日のまま。commit していないルール（手元だけのルールセットなど）は入れない
 */
export async function ruleAddedDates(dir: string): Promise<Record<string, string>> {
  let stdout = ''
  try {
    ({ stdout } = await run('git', ['log', '--reverse', '--no-renames', `--format=${DATE_MARK}%cs`, '-p', '--unified=0', '--', RULESETS_DIR], { cwd: dir, maxBuffer: RULE_LOG_BUFFER }))
  } catch {
    // git が無い・git 管理外：足した日は分からない
    return {}
  }
  const added: Record<string, string> = {}
  let date = ''
  for (const line of stdout.split('\n')) {
    if (line.startsWith(DATE_MARK)) { date = line.slice(1).trim(); continue }
    if (!line.startsWith('+') || line.startsWith('+++')) continue
    const id = line.slice(1).split('\t')[0]?.trim() ?? ''
    // 説明の行（#）と見出しの行（id）はルールではない
    if (!id || id.startsWith('#') || id === 'id' || added[id]) continue
    added[id] = date
  }
  return added
}

/** 案件のフォルダが、それ自身の git リポジトリの最上位か */
async function isOwnRepository(dir: string): Promise<boolean> {
  try {
    const { stdout } = await run('git', ['rev-parse', '--show-toplevel'], { cwd: dir })
    return (await realpath(stdout.trim())) === (await realpath(dir))
  } catch {
    // git が無い・git 管理外のどちらでも「自分のリポジトリではない」として扱う
    return false
  }
}

/**
 * paths のうち、git が追っているもの（消したファイルを commit に入れるとき、追っていないものを渡すと git が断るため）。
 * 案件が自分の git リポジトリでなければ空
 */
export async function trackedPaths(dir: string, paths: readonly string[]): Promise<string[]> {
  if (!paths.length || !(await isOwnRepository(dir))) return []
  const { stdout } = await run('git', ['ls-files', '--', ...paths], { cwd: dir })
  const tracked = new Set(stdout.split('\n').map(s => s.trim()).filter(Boolean))
  return paths.filter(p => tracked.has(p))
}

/**
 * 変えたファイルだけを commit する。push はしない（人が中身を確かめてから push するため）。
 * 案件がそれ自身の git リポジトリでなければ commit しない（別のリポジトリに記録が混ざるのを防ぐ）。
 */
export async function commitFiles(dir: string, files: readonly string[], message: string): Promise<CommitResult> {
  if (!(await isOwnRepository(dir))) {
    return { committed: false, reason: t('Not committed: this project folder is not its own git repository') }
  }
  try {
    await run('git', ['add', '--', ...files], { cwd: dir })
    const { stdout } = await run('git', ['diff', '--cached', '--name-only', '--', ...files], { cwd: dir })
    if (!stdout.trim()) return { committed: false, reason: t('Not committed: there are no changes') }
    await run('git', ['commit', '-q', '-m', `chore(tadori): ${message}`, '--', ...files], { cwd: dir })
    return { committed: true, unpushed: await unpushedCount(dir) }
  } catch (error: unknown) {
    // ほかの席や人が同じ案件で git を使っている途中（index.lock がある）。生の誤りではなく、何が起きたかを返す
    if (error instanceof Error && /index\.lock/.test(error.message)) {
      return { committed: false, reason: t('Not committed: another agent or a person is using git in this project right now. The change is written to the file and goes into the next commit of that file') }
    }
    const detail = error instanceof Error ? error.message.split('\n').at(0) : String(error)
    return { committed: false, reason: t('git commit failed: {detail}', { detail: String(detail) }) }
  }
}
