// Claude Code の PreToolUse フック。Edit / Write / MultiEdit / NotebookEdit で書き込む中身を見て、
// 禁止語か、出どころの人を書いたコメントがあれば exit 2 で止める（Claude Code は exit 2 を「止めて理由を返す」と読む）。
// シェルから書いたファイルはここを通らないので、commit-msg のフックでも同じ判定をする。
import { readFileSync } from 'node:fs'
import { relative, resolve, isAbsolute } from 'node:path'
import { loadDenyWords, findDenyWords, findProvenanceComments } from '../../.githooks/guard-rules.mjs'

const input = JSON.parse(readFileSync(0, 'utf8') || '{}')
const tool = input.tool_input ?? {}
const root = resolve(process.env.CLAUDE_PROJECT_DIR ?? process.cwd())
const file = tool.file_path ?? tool.notebook_path ?? ''
const rel = file ? relative(root, resolve(root, file)) : ''

// このリポジトリの外（手元の記録など）は公開されないので見ない。
if (!file || rel.startsWith('..') || isAbsolute(rel)) process.exit(0)

const texts = [tool.content, tool.new_string, tool.new_source, ...(tool.edits ?? []).map((e) => e.new_string)]
const text = texts.filter((t) => typeof t === 'string').join('\n')

const words = loadDenyWords()
if (words.length === 0) {
  console.error('禁止語の一覧が空です。~/.claude/deny-words.txt を置いてから書いてください（空のまま通すと検査をしたことになりません）')
  process.exit(2)
}

const hits = findDenyWords(text, words)
if (hits.length > 0) {
  console.error(`禁止語 #${hits.join(', #')} に当たりました（${rel}）。人の名前や社内の呼び名ではなく、なぜそうしたかを書いてください`)
  process.exit(2)
}

const lines = findProvenanceComments(text, rel)
if (lines.length > 0) {
  console.error(`コメントに、誰に言われたかか、日付だけの括弧があります（${rel} の書き込みの ${lines.join(', ')} 行目）。コードから読めない「なぜ」だけを書き、履歴は commit の文へ`)
  process.exit(2)
}
