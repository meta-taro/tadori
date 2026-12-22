import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

const exec = promisify(execFile)
/** 台帳や WBS は大きくなることがあるので、git の出力の上限を広げておく */
const MAX_BUFFER = 64 * 1024 * 1024
/** 覚えておく版の数。1 版は台帳 1 枚分なので、数千でも手元の PC には軽い */
const DEFAULT_LIMIT = 4000
/** commit の hash（とその親 hash^）は中身が変わらない。HEAD や枝の名前は動くので覚えない */
const FIXED_REV = /^[0-9a-f]{40}\^?$/

export type GitRunner = (args: readonly string[], cwd: string) => Promise<string>
export type GitShow = (dir: string, rev: string, path: string) => Promise<string>

const runGit: GitRunner = async (args, cwd) => (await exec('git', [...args], { cwd, maxBuffer: MAX_BUFFER })).stdout

/**
 * `git show <rev>:./<path>` を読む。commit の hash で指した版は覚えておき、2 度目からは git を呼ばない。
 * 1 日の進行は開くたびに履歴の commit を全部読み直すため、覚えないと commit の数だけ git が起き続ける。
 */
export function createGitShow(run: GitRunner = runGit, limit = DEFAULT_LIMIT): GitShow {
  const cache = new Map<string, Promise<string>>()
  return (dir, rev, path) => {
    const args = ['show', `${rev}:./${path}`]
    if (!FIXED_REV.test(rev)) return run(args, dir)
    const key = `${dir}\n${rev}\n${path}`
    const known = cache.get(key)
    if (known) return known
    const reading = run(args, dir)
    cache.set(key, reading)
    // 読めなかったもの（git が一時的に使えない等）は覚えず、次にもう一度読む
    reading.catch(() => cache.delete(key))
    if (cache.size > limit) cache.delete(cache.keys().next().value as string)
    return reading
  }
}

/** server と CLI が共有する読み手 */
export const gitShow: GitShow = createGitShow()
