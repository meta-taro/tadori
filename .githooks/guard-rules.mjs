// 公開リポジトリに、人の名前・社内の呼び名・「誰に言われたか」を残さないための判定。
// 書き込む前のフック（.claude/hooks/deny-write.mjs）と commit-msg のフックが同じ判定を使う。
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { extname, basename, join } from 'node:path'

export function parseDenyWords(text) {
  return text
    .split('\n')
    .map((line) => line.replace(/\r$/, '').trim())
    .filter((line) => line !== '' && !line.startsWith('#'))
}

// 一覧そのものが人の名前なので、リポジトリの外にだけ置く。
// CI は secrets の OSS_DENY_WORDS で渡す。手元は 2 か所のどちらに置いてもよい。
export function loadDenyWords(env = process.env) {
  if (env.OSS_DENY_WORDS !== undefined && env.OSS_DENY_WORDS.trim() !== '') {
    return parseDenyWords(env.OSS_DENY_WORDS)
  }
  const home = env.HOME || env.USERPROFILE || homedir()
  const files = env.OSS_DENY_WORDS_FILE
    ? [env.OSS_DENY_WORDS_FILE]
    : [join(home, '.claude/deny-words.txt'), join(home, '.config/oss-guard/deny-words.txt')]
  const words = files.filter((f) => existsSync(f)).flatMap((f) => parseDenyWords(readFileSync(f, 'utf8')))
  return [...new Set(words)]
}

// 英数字だけの語を部分一致にすると、lock ファイルや画像の中の偶然の並びに当たる。
// 英数字の語は前後が英数字でないことを求め、日本語を含む語は区切りが無いので部分一致にする。
function wordPattern(word) {
  const ascii = /^[\x20-\x7e]*$/.test(word)
  return new RegExp(ascii ? `(^|[^a-z0-9])(${word})($|[^a-z0-9])` : word, 'i')
}

// 語そのものではなく番号を返す。語をログに出すと、検査が漏れる道になるため。
export function findDenyWords(text, words) {
  return words.flatMap((word, i) => (wordPattern(word).test(text) ? [i + 1] : []))
}

const SLASH = new Set(['.ts', '.tsx', '.js', '.mjs', '.cjs', '.rs', '.css', '.scss', '.java', '.kt', '.swift', '.go'])
const HASH = new Set(['.sh', '.bash', '.yml', '.yaml', '.toml', '.py', '.rb'])
const HTML = new Set(['.html', '.htm', '.svg', '.xml'])

// Markdown の # は見出しなので、文書と表はコメントを持たないものとして扱う。
function commentStyle(path) {
  const ext = extname(path).toLowerCase()
  if (SLASH.has(ext)) return 'slash'
  if (HTML.has(ext)) return 'html'
  if (HASH.has(ext) || ext === '' || basename(path).startsWith('.git')) return 'hash'
  return null
}

export function isCommentLine(line, path) {
  const style = commentStyle(path)
  const t = line.trim()
  if (style === 'slash') return t.startsWith('//') || t.startsWith('/*') || t.startsWith('*')
  if (style === 'hash') return t.startsWith('#') && !t.startsWith('#!')
  if (style === 'html') return t.startsWith('<!--')
  return false
}

// 理由を残すつもりで出どころの人を書いてしまう形と、履歴を書いた日付だけの括弧。
// 「指摘」はこの製品の言葉（レビューの指摘）なので、ここには入れない。
const PROVENANCE = /の(指示|依頼|要望)/
const DATE_ONLY = /[（(]\s*\d{4}-\d{2}-\d{2}\s*[）)]/

export function hasProvenance(text) {
  return PROVENANCE.test(text)
}

export function findProvenanceComments(text, path) {
  return text
    .split('\n')
    .map((line, i) => ({ line, at: i + 1 }))
    .filter(({ line }) => isCommentLine(line, path) && (PROVENANCE.test(line) || DATE_ONLY.test(line)))
    .map(({ at }) => at)
}

export function addedCommentLines(diff) {
  const found = []
  let path = ''
  let at = 0
  for (const raw of diff.split('\n')) {
    if (raw.startsWith('+++ ')) {
      path = raw.replace(/^\+\+\+ (b\/)?/, '')
      continue
    }
    const hunk = raw.match(/^@@ -\S+ \+(\d+)/)
    if (hunk) {
      at = Number(hunk[1])
      continue
    }
    if (raw.startsWith('+')) {
      const line = raw.slice(1)
      if (isCommentLine(line, path)) found.push({ path, at, line })
      at++
    }
  }
  return found
}

// 複数行で書いた 1 つのコメントに、行の数だけ理由を求めないため、続いた行は 1 つと数える。
export function countAddedComments(diff) {
  const lines = addedCommentLines(diff)
  return lines.filter((c, i) => {
    const prev = lines[i - 1]
    return !(prev && prev.path === c.path && prev.at === c.at - 1)
  }).length
}

const INTENT_HEADER = /^コメントの意図[:：]\s*$/

export function checkCommitMessage(message, { words, addedComments }) {
  const lines = message.split('\n').map((l) => l.replace(/\r$/, '')).filter((l) => !l.startsWith('#'))
  const text = lines.join('\n')
  const problems = findDenyWords(text, words).map((i) => `deny-word #${i}`)
  if (hasProvenance(text)) problems.push('provenance')

  const subject = lines[0] ?? ''
  if (subject.startsWith('Merge ')) return problems

  const rest = lines.slice(1)
  const header = rest.findIndex((l) => INTENT_HEADER.test(l))
  const bodyLines = header === -1 ? rest : rest.slice(0, header)
  const intentLines = []
  if (header !== -1) {
    for (const l of rest.slice(header + 1)) {
      if (l.trim() === '') break
      if (l.startsWith('- ')) intentLines.push(l)
    }
  }
  if (!bodyLines.some((l) => l.trim() !== '')) problems.push('no-body')
  if (intentLines.length !== addedComments) problems.push(`comment-intent ${intentLines.length}/${addedComments}`)
  return problems
}
