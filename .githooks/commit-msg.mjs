// commit の文を見る。禁止語・出どころの形・本文なし・足したコメントの意図の節の数の不一致で止める。
// 公開リポジトリの commit の文は誰でも読めて、履歴を書き換えない限り消えないため。
//
//   node .githooks/commit-msg.mjs <文のファイル>      … commit-msg のフック（いま commit する差分を見る）
//   node .githooks/commit-msg.mjs --range <BASE> <HEAD> … CI。GitHub の画面で merge した commit は手元のフックを通らないため
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import {
  loadDenyWords,
  checkCommitMessage,
  addedCommentLines,
  countAddedComments,
  findProvenanceComments,
} from './guard-rules.mjs'

// この検査を入れる前の commit には、意図の節も本文も求めない（履歴は書き換えないため）。
const RULES_SINCE = '2026-12-25T00:00:00+09:00'

const REASONS = {
  'no-body': '本文がありません。題の下に 1 行空けて、なぜ要るかを書いてください',
  provenance: '誰に言われたかの形があります。誰が言ったかではなく、なぜ要るかを書いてください',
}

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 28 })

function problemsOf(message, diff, words) {
  const problems = checkCommitMessage(message, { words, addedComments: countAddedComments(diff) })
  // シェルから書いたファイルは書き込む前のフックを通らないので、足したコメントもここで見る。
  for (const c of addedCommentLines(diff)) {
    if (findProvenanceComments(c.line, c.path).length > 0) problems.push(`comment-provenance ${c.path}:${c.at}`)
  }
  return problems
}

function reasonOf(p) {
  if (REASONS[p]) return REASONS[p]
  if (p.startsWith('deny-word')) return `${p} に当たりました。書き直してください`
  if (p.startsWith('comment-intent')) {
    return `足したコメントの意図の節が合いません（書いた行/足したコメント = ${p.split(' ')[1]}）。「コメントの意図:」の下に、コメント 1 つにつき「- ファイルとコメント → なぜ要るか」を 1 行書いてください`
  }
  return `${p}：コメントに誰に言われたかか、日付だけの括弧があります`
}

const words = loadDenyWords()
const report = []

if (process.argv[2] === '--range') {
  const [base, head] = process.argv.slice(3)
  const since = Date.parse(RULES_SINCE)
  for (const sha of git('rev-list', '--no-merges', `${base}..${head}`).split('\n').filter(Boolean)) {
    if (Date.parse(git('log', '-1', '--format=%cI', sha).trim()) < since) continue
    const diff = git('show', '--format=', '-U0', '--no-color', sha)
    for (const p of problemsOf(git('log', '-1', '--format=%B', sha), diff, words)) report.push(`${sha.slice(0, 8)} ${reasonOf(p)}`)
  }
} else {
  const diff = git('diff', '--cached', '-U0', '--no-color')
  for (const p of problemsOf(readFileSync(process.argv[2], 'utf8'), diff, words)) report.push(reasonOf(p))
}

for (const line of report) console.error(`NG ${line}`)
process.exit(report.length === 0 ? 0 : 1)
