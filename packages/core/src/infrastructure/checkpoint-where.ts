import { readFile, stat } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { t } from '../i18n.js'

/**
 * 節目の記録の「どこで確かめたか（where）」を、実物で確かめる。
 * ok・fixed を自分の申告だけで通さないため、台帳か WBS にある ID か、実在するファイル（と、その中の行）を少なくとも 1 つ指させる。
 * ファイルを指したなら、ok・fixed・open のどれでも、そのファイルと行が実在するかを見る。na は当てはまらない理由の文だけでよい
 */
export interface WhereAnswer {
  readonly rule: string
  readonly result: string
  readonly where: string
}

/** 実物を指していなければならない結果 */
const NEEDS_EVIDENCE = new Set(['ok', 'fixed'])
/** ファイルを指していれば実在を確かめる結果 */
const CHECKS_FILES = new Set(['ok', 'fixed', 'open'])
/** where の中の、いくつもの場所の区切り（パスに空白が入ることがあるので、空白では切らない） */
const SEPARATORS = /[、，,;；\n]+/
/** 末尾の行の指し方（:12・:12-20・#L12・#L12-L20） */
const LINE_SUFFIX = /(?::(\d+)(?:-(\d+))?|#L(\d+)(?:-L?(\d+))?)$/
/** ファイルの指し方らしいか（区切りの / \ か、拡張子がある） */
const URL_IN = /\bhttps?:\/\/\S+/
const LOOKS_LIKE_FILE =/[\\/]|\.[A-Za-z0-9]{1,8}(?::\d|#L\d|$)/

interface Evidence {
  readonly found: boolean
  readonly problem?: string
}

export async function whereProblems(dir: string, answers: readonly WhereAnswer[], known: ReadonlySet<string>, repo?: string): Promise<string[]> {
  const problems: string[] = []
  for (const answer of answers) {
    if (!CHECKS_FILES.has(answer.result)) continue
    const pieces = answer.where.split(SEPARATORS).map(piece => piece.trim()).filter(Boolean)
    const evidence = await Promise.all(pieces.map(piece => evidenceOf(piece, dir, known, repo)))
    for (const e of evidence) if (e.problem) problems.push(`${answer.rule}: ${e.problem}`)
    if (NEEDS_EVIDENCE.has(answer.result) && !evidence.some(e => e.found)) {
      problems.push(t('{rule}: for {result}, where must point at something tadori can check (a ledger or WBS ID, or a file that exists, with :line). "{where}" points at nothing', { rule: answer.rule, result: answer.result, where: answer.where.trim() }))
    }
  }
  return problems
}

/** 1 つの場所が、台帳・WBS の ID か、実在するファイル（と行）か */
async function evidenceOf(piece: string, dir: string, known: ReadonlySet<string>, repo?: string): Promise<Evidence> {
  // 「W-01 の状態」のように ID の後ろに言葉を足しても、先頭の語が ID なら ID を指したとみなす
  const head = piece.split(/\s+/)[0] ?? ''
  if (known.has(piece) || known.has(head)) return { found: true }
  // URL（マージリクエスト・試験書など）は tadori からは開かないが、人が押して確かめられる実物として数える
  if (URL_IN.test(piece)) return { found: true }
  if (!LOOKS_LIKE_FILE.test(piece)) return { found: false }
  const line = piece.match(LINE_SUFFIX)
  const path = line ? piece.slice(0, -line[0].length) : piece
  const from = Number(line?.[1] ?? line?.[3] ?? 0)
  const to = Number(line?.[2] ?? line?.[4] ?? from)
  const file = await firstExisting(path, dir, repo)
  if (!file) return { found: false, problem: t('the file {path} does not exist', { path }) }
  if (!from) return { found: true }
  const count = (await readFile(file, 'utf8')).split('\n').length
  if (from > count || to > count || to < from) return { found: false, problem: t('{path} has no line {line} (it has {count} lines)', { path, line: from === to ? String(from) : `${from}-${to}`, count }) }
  return { found: true }
}

/** 絶対パスはそのまま、相対パスは案件の場所と repo の場所から探す */
async function firstExisting(path: string, dir: string, repo?: string): Promise<string | null> {
  const candidates = isAbsolute(path) ? [path] : [join(dir, path), ...(repo ? [join(repo, path)] : [])]
  for (const candidate of candidates) {
    const info = await stat(candidate).catch(() => null)
    if (info?.isFile()) return candidate
  }
  return null
}
