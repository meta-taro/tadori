// 版を上げるとき、README と紹介ページ（site/）が出す版に追いついているかの検査。
// 前半は検査の決まりそのものの試験（架空の文書で）、後半はこのリポジトリの文書に当てる本番の検査。
// 本番の検査が落ちたら、出す前の検査（pnpm release:check）が止まり、版を出せない。
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterAll, describe, expect, test } from 'vitest'
import { docsProblems, readDocs, type DocsInput } from './docs-sync.js'
import { ROOT, startMcp } from './run.js'

/** 架空の、追いついている文書の一揃い（ここから 1 か所ずつ崩して確かめる） */
const base = (): DocsInput => ({
  version: '0.4.1',
  nodeMajor: 22,
  tools: ['daily', 'wiki_read'],
  screens: ['daily', 'wiki'],
  shots: ['timeline', 'calendar'],
  photosSinceMinor: true,
  files: {
    'CHANGELOG.md': '# Changelog\n\n## 0.4.1\n\nFixes.\n\n## 0.4.0\n\nA calendar.\n',
    'README.md': 'You need Node.js 22+ and pnpm.\n\n**Next — 0.5.0:** something.\n\n![x](site/img/timeline.png)\n',
    'README.ja.md': 'Node.js 22 以上と pnpm が要ります。\n\n**次の 0.5.0：** なにか。\n',
    'packages/cli/guide.md': 'Use `daily` and `wiki_read`. Screens: `#daily`, `#wiki`.',
    'packages/cli/guide.ja.md': '`daily` と `wiki_read` を使う。画面：`#daily`・`#wiki`。',
    'site/index.html': '<p>Requires Node.js 22 or later.</p><img src="img/en/timeline.png"><img src="img/en/calendar.png"><a href="https://github.com/meta-taro/tadori/releases/latest">get</a>',
    'site/ja/index.html': '<p>Node.js 22 以上が要ります。</p><img src="../img/timeline.png"><img src="../img/calendar.png">',
    'site/roadmap.html': '<h3>Done: 0.4.0 — a calendar</h3><h3>Next: 0.5.0 — more</h3>',
    'site/ja/roadmap.html': '<h3>済み：0.4.0 — カレンダー</h3><h3>次：0.5.0 — もっと</h3>',
  },
  images: ['site/img/timeline.png', 'site/img/calendar.png', 'site/img/en/timeline.png', 'site/img/en/calendar.png'],
})
const withFile = (input: DocsInput, path: string, text: string): DocsInput => ({ ...input, files: { ...input.files, [path]: text } })

describe('README・紹介ページが出す版に追いついているかの決まり', () => {
  test('追いついている一揃いには、何も言わない', () => {
    expect(docsProblems(base())).toEqual([])
  })

  test('CHANGELOG に出す版の行が無ければ止める', () => {
    const input = withFile(base(), 'CHANGELOG.md', '# Changelog\n\n## 0.4.0\n\nA calendar.\n')
    expect(docsProblems(input).join('\n')).toMatch(/CHANGELOG\.md.*0\.4\.1/)
  })

  test('README の「次」が、出す版かそれより前の版を指していれば止める（出したのに「次」のまま）', () => {
    const en = withFile(base(), 'README.md', '**Next — 0.4.0:** a calendar.\n')
    expect(docsProblems(en).join('\n')).toMatch(/README\.md.*0\.4\.0/)
    const ja = withFile(base(), 'README.ja.md', '**次の 0.4.1：** なにか。\n')
    expect(docsProblems(ja).join('\n')).toMatch(/README\.ja\.md.*0\.4\.1/)
  })

  test('ロードマップの「次」が出した版を指す・「済み」がまだ出していない版を指すと止める', () => {
    const next = withFile(base(), 'site/roadmap.html', '<h3>Next: 0.4.0 — a calendar</h3>')
    expect(docsProblems(next).join('\n')).toMatch(/site\/roadmap\.html.*0\.4\.0/)
    const done = withFile(base(), 'site/ja/roadmap.html', '<h3>済み：0.5.0 — もっと</h3>')
    expect(docsProblems(done).join('\n')).toMatch(/site\/ja\/roadmap\.html.*0\.5\.0/)
  })

  test('ダウンロードの行き先が、出す版と違う版に固定されていれば止める', () => {
    const input = withFile(base(), 'site/index.html', `${base().files['site/index.html']}<a href="https://github.com/meta-taro/tadori/releases/download/v0.3.0/tadori.msi">old</a>`)
    expect(docsProblems(input).join('\n')).toMatch(/site\/index\.html.*v0\.3\.0/)
  })

  test('入れ方に書いた Node.js の版が、package.json の engines と違えば止める', () => {
    const input = withFile(base(), 'site/ja/index.html', '<p>Node.js 20 以上が要ります。</p><img src="../img/timeline.png"><img src="../img/calendar.png">')
    expect(docsProblems(input).join('\n')).toMatch(/site\/ja\/index\.html.*Node\.js 20/)
  })

  test('MCP の道具が手引き（英語・日本語）に載っていなければ止める', () => {
    const input = { ...base(), tools: [...base().tools, 'event_add'] }
    const problems = docsProblems(input).join('\n')
    expect(problems).toMatch(/guide\.md.*event_add/)
    expect(problems).toMatch(/guide\.ja\.md.*event_add/)
  })

  test('画面（#daily のような名前）が手引き（英語・日本語）に載っていなければ止める', () => {
    const input = { ...base(), screens: [...base().screens, 'calendar'] }
    const problems = docsProblems(input).join('\n')
    expect(problems).toMatch(/guide\.md.*#calendar/)
    expect(problems).toMatch(/guide\.ja\.md.*#calendar/)
  })

  test('載せた写真のファイルが無い・写真の手順で撮れない写真を載せていれば止める', () => {
    const missing = withFile(base(), 'README.md', `${base().files['README.md']}![y](site/img/nothing.png)\n`)
    expect(docsProblems(missing).join('\n')).toMatch(/README\.md.*site\/img\/nothing\.png/)
    const notShot = { ...base(), shots: ['timeline'] }
    expect(docsProblems(notShot).join('\n')).toMatch(/calendar\.png/)
  })

  test('英語と日本語の紹介ページで、載せている写真の組が違えば止める', () => {
    const input = withFile(base(), 'site/ja/index.html', '<p>Node.js 22 以上が要ります。</p><img src="../img/timeline.png">')
    expect(docsProblems(input).join('\n')).toMatch(/calendar/)
  })

  test('MINOR の版（x.y.0）では、前の MINOR から写真を撮り直していなければ止める。PATCH では見ない', () => {
    const minor = { ...base(), version: '0.5.0', photosSinceMinor: false, files: { ...base().files, 'CHANGELOG.md': '## 0.5.0\n', 'README.md': '**Next — 0.6.0:** x\n', 'README.ja.md': '**次の 0.6.0：** x\n', 'site/roadmap.html': '<h3>Done: 0.5.0 — x</h3>', 'site/ja/roadmap.html': '<h3>済み：0.5.0 — x</h3>' } }
    expect(docsProblems(minor).join('\n')).toMatch(/写真/)
    expect(docsProblems({ ...base(), photosSinceMinor: false })).toEqual([])
  })

  test('試しの版（0.5.0-rc.1）では CHANGELOG の行を求めず、版の比べは 0.5.0 として見る', () => {
    const rc = { ...base(), version: '0.5.0-rc.1', files: { ...base().files, 'README.md': '**Next — 0.6.0:** x\n', 'README.ja.md': '**次の 0.6.0：** x\n', 'site/roadmap.html': '<h3>Done: 0.4.0 — x</h3><h3>Next: 0.5.0 — y</h3>', 'site/ja/roadmap.html': '<h3>済み：0.4.0 — x</h3><h3>次：0.5.0 — y</h3>' } }
    expect(docsProblems(rc)).toEqual([])
  })

  test('紹介ページの機能の節の囲み（feature の中に feature-text と写真）が崩れていれば止める', () => {
    const good = '<div class="features"><div class="feature"><div class="feature-text"><h3>A</h3></div><figure></figure></div><div class="feature flip"><div class="feature-text"><h3>B</h3></div></div></div>'
    expect(docsProblems(withFile(base(), 'site/about.html', good))).toEqual([])
    // 囲みが二重になった（feature の中に feature）
    const nested = '<div class="feature"><div class="feature"><div class="feature-text"><h3>A</h3></div></div></div>'
    expect(docsProblems(withFile(base(), 'site/about.html', nested)).join('\n')).toMatch(/site\/about\.html.*A/)
    // 囲みが抜けた（feature-text が feature の外）
    const bare = '<div class="features"><div class="feature-text"><h3>Dark</h3></div><figure></figure></div>'
    expect(docsProblems(withFile(base(), 'site/about.html', bare)).join('\n')).toMatch(/site\/about\.html.*Dark/)
    // 開きと閉じの数が合わない
    const unbalanced = '<div class="feature"><div class="feature-text"><h3>A</h3></div>'
    expect(docsProblems(withFile(base(), 'site/about.html', unbalanced)).join('\n')).toMatch(/site\/about\.html.*div/)
  })
})

describe('このリポジトリの README・紹介ページは、出す版に追いついている', () => {
  const mcp = startMcp([resolve(ROOT, 'examples/lend-v12')])
  afterAll(() => mcp.close())

  test('版数・入れ方・ダウンロードの行き先・機能の説明・写真', async () => {
    const version = (JSON.parse(readFileSync(resolve(ROOT, 'packages/desktop/package.json'), 'utf8')) as { version: string }).version
    const listed = await mcp.request('tools/list')
    const tools = (listed.result?.tools as Array<{ name: string }>).map(tool => tool.name)
    const git = (args: string[]): string => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' }).trim()
    const input = readDocs(ROOT, version, tools, git)
    expect(docsProblems(input), '直してから出してください').toEqual([])
  })
})
