import { execFile } from 'node:child_process'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import './i18n.js'
import { readCheckpointLog, STAGED_CHECKPOINT, t } from '@tadori/core'
import { appConfigDir } from './projects.js'

/**
 * コミット前の記録（別のリポジトリの stage。対象は「フォルダ名@tree」）の差分を、記録の画面で人に見せる。
 * 差分は保存しない。押されたときに、その PC のリポジトリから git で読む。
 * どのフォルダ名がどこにあるかは、記録したときにこの PC だけに覚える（案件のリポジトリにはパスを残さない）
 */

const run = promisify(execFile)
/** 画面に出す差分の長さの上限（文字） */
const MAX_DIFF_CHARS = 200_000
const TARGET = /^(.+)@([0-9a-f]{40,64})$/

/** 記録したリポジトリの場所の一覧（この PC だけ。フォルダ名 TAB 絶対パス） */
export const reposFile = (): string => join(appConfigDir(), 'repos.tsv')

async function readRepos(file: string): Promise<Map<string, string>> {
  try {
    const lines = (await readFile(file, 'utf8')).split(/\r?\n/).filter(Boolean)
    return new Map(lines.flatMap(line => {
      const [name, path] = line.split('\t')
      return name && path ? [[name, path] as const] : []
    }))
  } catch {
    // 一覧がまだ無い（この PC で別のリポジトリを記録したことが無い）
    return new Map()
  }
}

/** 記録の対象（フォルダ名@tree）のフォルダ名と、そのリポジトリの場所を覚える。同じ名前は新しい場所で上書きする */
export async function rememberRepo(target: string, repo: string, file = reposFile()): Promise<void> {
  const name = target.match(TARGET)?.[1]
  if (!name) return
  const repos = await readRepos(file)
  repos.set(name, repo)
  await mkdir(dirname(file), { recursive: true })
  await writeFile(file, [...repos].map(([n, p]) => `${n}\t${p}`).join('\n') + '\n', 'utf8')
}

export interface StagedDiff {
  /** staged：記録した変更がまだ stage にある／changed：記録のあとで stage が変わった／committed：記録した変更がコミットされた */
  readonly state: 'staged' | 'changed' | 'committed' | 'missing'
  readonly target: string
  readonly commit?: string
  readonly diff: string
  readonly message: string
}

const git = async (repo: string, args: readonly string[]) => (await run('git', ['-C', repo, ...args], { maxBuffer: 32 * 1024 * 1024 })).stdout
const cut = (diff: string) => (diff.length > MAX_DIFF_CHARS ? `${diff.slice(0, MAX_DIFF_CHARS)}\n${t('(the diff is too long; the rest is cut)')}` : diff)

/** 記録の回（run）の、コミット前の変更の差分。記録に無い回・コミット前でない回は null（画面から任意のパスを読ませない） */
export async function stagedDiff(dir: string, runId: string, file = reposFile()): Promise<StagedDiff | null> {
  const row = (await readCheckpointLog(dir)).find(r => r.run === runId && r.at === STAGED_CHECKPOINT)
  if (!row) return null
  const match = row.target.match(TARGET)
  const missing = (message: string): StagedDiff => ({ state: 'missing', target: row.target, diff: '', message })
  if (!match) return missing(t('This record is of the project folder itself. Look at it with git in the project folder'))
  const [, name = '', tree = ''] = match
  const repo = (await readRepos(file)).get(name)
  if (!repo) return missing(t('This PC does not know where {name} is. Open the screen on the PC that recorded it', { name }))
  try {
    await git(repo, ['cat-file', '-e', `${tree}^{tree}`])
  } catch {
    return missing(t('The recorded change is no longer in {repo}', { repo }))
  }
  const headTree = (await git(repo, ['rev-parse', '--verify', 'HEAD^{tree}']).catch(() => '')).trim()
  if (headTree === tree) {
    // 記録した変更がそのままコミットされた。そのコミットの差分を出す
    const commit = (await git(repo, ['rev-parse', '--short', 'HEAD'])).trim()
    const diff = await git(repo, ['show', '--format=%H%n%s%n', '--stat', '--patch', 'HEAD'])
    return { state: 'committed', target: row.target, commit, diff: cut(diff), message: t('Committed as {commit}', { commit }) }
  }
  const diff = await git(repo, ['diff', '--stat', '--patch', 'HEAD', tree])
  // write-tree は今の stage の木を作るだけで、作業ツリーも stage も変えない
  const now = (await git(repo, ['write-tree']).catch(() => '')).trim()
  return now === tree
    ? { state: 'staged', target: row.target, diff: cut(diff), message: t('Still staged in {repo}, not committed yet', { repo }) }
    : { state: 'changed', target: row.target, diff: cut(diff), message: t('The stage in {repo} changed after this record. Below is the change as recorded', { repo }) }
}
