import { describe, expect, test } from 'vitest'
import {
  parseDenyWords,
  findDenyWords,
  findProvenanceComments,
  countAddedComments,
  checkCommitMessage,
} from '../guard-rules.mjs'

// 本物の一覧はリポジトリに置けないので、架空の語で試す。
const WORDS = parseDenyWords('# 見出し\n架空太郎\nfoo-bar\nexample[.]invalid\n\n')

describe('禁止語の一覧を読む', () => {
  test('# の行と空の行を飛ばし、改行の CR も落とす', () => {
    expect(parseDenyWords('a\r\n# b\n\nc\n')).toEqual(['a', 'c'])
  })
})

describe('禁止語を探す', () => {
  test('日本語の語は部分一致で見つける', () => {
    expect(findDenyWords('これは架空太郎さんの件', WORDS)).toEqual([1])
  })
  test('英数字の語は大文字小文字を問わず、語の区切りで見る', () => {
    expect(findDenyWords('see FOO-BAR here', WORDS)).toEqual([2])
    expect(findDenyWords('xfoo-barx', WORDS)).toEqual([])
  })
  test('一覧の語は正規表現として読む', () => {
    expect(findDenyWords('mail to a@example.invalid', WORDS)).toEqual([3])
  })
  test('当たらなければ空', () => {
    expect(findDenyWords('何もない文', WORDS)).toEqual([])
  })
})

describe('コメントに出どころや日付だけの括弧を書いていないかを見る', () => {
  const said = '// 山田' + 'の指示で足した'
  test('コメントの行に「誰かの指示」の形があれば止める', () => {
    expect(findProvenanceComments(said, 'src/a.ts')).toHaveLength(1)
  })
  test('依頼・要望の形も止める', () => {
    expect(findProvenanceComments('# 先方' + 'の依頼', 'x.sh')).toHaveLength(1)
    expect(findProvenanceComments(' * 利用者' + 'の要望', 'x.js')).toHaveLength(1)
  })
  test('日付だけの括弧を止める', () => {
    expect(findProvenanceComments('// 直した（2026-01-02）', 'a.ts')).toHaveLength(1)
    expect(findProvenanceComments('# fixed (2026-01-02)', 'a.yml')).toHaveLength(1)
  })
  test('コードの行や文書の中は見ない', () => {
    expect(findProvenanceComments("const s = '山田" + "の指示'", 'a.ts')).toEqual([])
    expect(findProvenanceComments('# 山田' + 'の指示', 'README.md')).toEqual([])
  })
})

describe('差分で足したコメントを数える', () => {
  const diff = [
    'diff --git a/src/a.ts b/src/a.ts',
    '+++ b/src/a.ts',
    '@@ -0,0 +1,5 @@',
    '+// 1 つ目の 1 行目',
    '+// 1 つ目の 2 行目',
    '+const a = 1',
    '+// 2 つ目',
    '+const b = 2',
    'diff --git a/README.md b/README.md',
    '+++ b/README.md',
    '@@ -0,0 +1 @@',
    '+# 見出しはコメントではない',
    'diff --git a/run.sh b/run.sh',
    '+++ b/run.sh',
    '@@ -0,0 +1,2 @@',
    '+#!/bin/sh',
    '+# 3 つ目',
  ].join('\n')
  test('続いたコメントの行は 1 つと数え、文書の見出しと #! は数えない', () => {
    expect(countAddedComments(diff)).toBe(3)
  })
})

describe('commit の文を見る', () => {
  const ok = 'feat: 何かを足す\n\n前は X ができず Y に困ったので、Z を足す。\n'
  test('題と、なぜ要るかの本文があれば通る', () => {
    expect(checkCommitMessage(ok, { words: WORDS, addedComments: 0 })).toEqual([])
  })
  test('本文が無ければ止める', () => {
    expect(checkCommitMessage('feat: 題だけ\n', { words: WORDS, addedComments: 0 })).toContain('no-body')
  })
  test('禁止語が入っていれば止める', () => {
    const msg = 'fix: 直す\n\n架空太郎さんに言われたので直す\n'
    expect(checkCommitMessage(msg, { words: WORDS, addedComments: 0 })).toContain('deny-word #1')
  })
  test('出どころの形が入っていれば止める', () => {
    const msg = 'fix: 直す\n\n山田' + 'の指示で直す\n'
    expect(checkCommitMessage(msg, { words: WORDS, addedComments: 0 })).toContain('provenance')
  })
  test('足したコメントがあるのに意図の節が無ければ止める', () => {
    expect(checkCommitMessage(ok, { words: WORDS, addedComments: 1 })).toContain('comment-intent 0/1')
  })
  test('意図の節の行数が足したコメントの数と合えば通る', () => {
    const msg = ok + '\nコメントの意図:\n- src/a.ts の上のコメント → 外の仕様で 0 を許すため\n- run.sh → Windows で CR が入るため\n'
    expect(checkCommitMessage(msg, { words: WORDS, addedComments: 2 })).toEqual([])
    expect(checkCommitMessage(msg, { words: WORDS, addedComments: 3 })).toContain('comment-intent 2/3')
  })
  test('意図の節だけでは本文とみなさない', () => {
    const msg = 'feat: 題\n\nコメントの意図:\n- a.ts → 理由\n'
    expect(checkCommitMessage(msg, { words: WORDS, addedComments: 1 })).toContain('no-body')
  })
  test('git が足す # の行は見ない・merge の commit は本文を求めない', () => {
    expect(checkCommitMessage('Merge branch develop\n# 架空太郎\n', { words: WORDS, addedComments: 0 })).toEqual([])
  })
})
