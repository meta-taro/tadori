import { describe, expect, test } from 'vitest'
import { findSecrets, isPageName, titleOf } from '../src/usecase/wiki.js'

describe('wiki のページの名前', () => {
  test('文字・数字・- _ だけの名前を受ける（フォルダを出る名前・点の付く名前は断る）', () => {
    expect(isPageName('test-accounts')).toBe(true)
    expect(isPageName('試験用アカウント')).toBe(true)
    expect(isPageName('local_env2')).toBe(true)
    for (const bad of ['', '../secret', 'a/b', 'a.md', '.hidden', 'a b', 'x'.repeat(81)]) expect(isPageName(bad)).toBe(false)
  })

  test('題は最初の # 見出し。無ければ名前', () => {
    expect(titleOf('memo', '本文だけ')).toBe('memo')
    expect(titleOf('memo', '\n# 備忘メモ\n本文')).toBe('備忘メモ')
  })
})

describe('秘密の値を見つける（wiki に置かせない）', () => {
  test('パスワード・トークン・鍵の値が書かれた行を、行の番号と一緒に返す', () => {
    const text = [
      '# 試験用アカウント',
      '- 管理者: admin-test',
      '- パスワード: Abc12345!',
      'password = hunter22',
      'API_KEY=sk-test-0123456789abcdefghij',
      'token: ghp_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
      '-----BEGIN OPENSSH PRIVATE KEY-----',
    ].join('\n')
    expect(findSecrets(text).map(s => s.line)).toEqual([3, 4, 5, 6, 7])
  })

  test('表の「パスワード」の列に値があれば見つける', () => {
    const text = '| アカウント | 権限 | パスワード |\n|---|---|---|\n| admin-test | 管理者 | Pa55word |\n| user-test | 一般 | |\n'
    expect(findSecrets(text).map(s => s.line)).toEqual([3])
  })

  test('置き場所だけを書いた行・言葉の説明は秘密として扱わない', () => {
    const text = [
      '- パスワード: 預け物（割符）の「試験環境」に置いてある',
      '- パスワードは 1Password の共有の金庫',
      'password: (see the team vault)',
      'トークンの期限は 90 日',
      '| アカウント | パスワード |\n|---|---|\n| admin-test | 金庫にある |',
      'password: 1Password',
      '| Account | Where the password is kept |\n|---|---|\n| admin-test | Bitwarden |',
      '| アカウント | パスワードの置き場所 |\n|---|---|\n| admin-test | KeePassXC |',
    ].join('\n')
    expect(findSecrets(text)).toEqual([])
  })
})
