// 版を上げるとき、README と紹介ページ（site/）が出す版に追いついているかを見る決まり。
// 「覚えていたら見る」にせず、出す前の検査（pnpm release:check のハーネス）で外れを見つけて止めるため。
// 見るもの：版数（CHANGELOG・README とロードマップの「次」「済み」）・入れ方（Node.js の版）・
// ダウンロードの行き先（古い版に固定したリンク）・機能の説明（MCP の道具と画面が手引きに載っているか）・画面の写真。
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, posix, relative } from 'node:path'

export interface DocsInput {
  /** 出す版（packages/desktop/package.json） */
  readonly version: string
  /** 要る Node.js の版（package.json の engines の数） */
  readonly nodeMajor: number
  /** MCP の道具の名前（組んだ CLI の tools/list） */
  readonly tools: readonly string[]
  /** 画面の名前（packages/ui/static/app.js の VIEWS。URL の #名前） */
  readonly screens: readonly string[]
  /** 写真の手順（packages/ui/e2e/shots.spec.ts）で撮れる写真の名前 */
  readonly shots: readonly string[]
  /** MINOR の版で、前の MINOR から写真を撮り直したか（PATCH の版や、前の MINOR のタグが無いときは true） */
  readonly photosSinceMinor: boolean
  /** リポジトリの中の場所 → 中身（README・CHANGELOG・手引き・紹介ページ） */
  readonly files: Readonly<Record<string, string>>
  /** site/img の中にある写真のファイル（リポジトリの中の場所） */
  readonly images: readonly string[]
}

/** 写真の手順がまだ無い写真（エージェントの専用カーソルを写したもの）。手順を足したら、ここから外す */
const SHOTS_WITHOUT_STEPS = new Set(['agent', 'daily', 'daily-text'])
/** 過去の版を並べる頁。古い版へのリンクがあって当たり前なので、版の固定は見ない */
const HISTORY_PAGES = /(^|\/)releases\.html$/

type Version = readonly [number, number, number]
const parse = (text: string): Version => {
  // 試しの版（0.5.0-rc.1）は、元の版（0.5.0）として比べる
  const [major = 0, minor = 0, patch = 0] = (text.split('-')[0] ?? '').split('.').map(Number)
  return [major, minor, patch]
}
/** a が b より後の版なら正、同じなら 0 */
const compare = (a: string, b: string): number => {
  const [x, y] = [parse(a), parse(b)]
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]
}
/** 試しの版（0.5.0-rc.1 のように - の付いた版）か */
const isTrial = (version: string): boolean => version.includes('-')
const VERSION = String.raw`(\d+\.\d+\.\d+)`

export function docsProblems(input: DocsInput): string[] {
  return [
    ...changelogProblems(input),
    ...nextAndDoneProblems(input),
    ...pinnedLinkProblems(input),
    ...nodeProblems(input),
    ...toolProblems(input),
    ...screenProblems(input),
    ...photoProblems(input),
    ...featureLayoutProblems(input),
  ]
}

/** 紹介ページの機能の節：feature（左右に文と写真）の中に feature-text を 1 段で置く。囲みの二重・抜け・閉じ忘れは、PC の幅で段組みが崩れる */
function featureLayoutProblems({ files }: DocsInput): string[] {
  const problems: string[] = []
  for (const [path, text] of Object.entries(files)) {
    if (!path.startsWith('site/') || !path.endsWith('.html')) continue
    const stack: string[][] = []
    for (const match of text.matchAll(/<div\b([^>]*)>|<\/div>/g)) {
      if (match[0] === '</div>') { stack.pop(); continue }
      const classes = (match[1] ?? '').match(/class="([^"]*)"/)?.[1]?.split(/\s+/) ?? []
      const parent = stack.at(-1) ?? []
      const heading = text.slice(match.index).match(/<h3[^>]*>([^<]*)/)?.[1] ?? ''
      if (classes.includes('feature') && parent.includes('feature')) problems.push(`${path}：機能の節「${heading}」の囲み（feature）が二重になっています`)
      if (classes.includes('feature-text') && !parent.includes('feature')) problems.push(`${path}：機能の節「${heading}」の文（feature-text）が囲み（feature）の外にあります`)
      stack.push(classes)
    }
    const opens = (text.match(/<div\b/g) ?? []).length
    const closes = (text.match(/<\/div>/g) ?? []).length
    if (opens !== closes) problems.push(`${path}：<div> の開き ${opens} と閉じ ${closes} の数が合いません`)
  }
  return problems
}

function changelogProblems({ version, files }: DocsInput): string[] {
  // 試しの版は CHANGELOG に載せない（載せるのは出す版だけ）
  if (isTrial(version)) return []
  const changelog = files['CHANGELOG.md'] ?? ''
  return new RegExp(`^## ${version.replace(/\./g, '\\.')}\\s*$`, 'm').test(changelog) ? [] : [`CHANGELOG.md に「## ${version}」の行がありません`]
}

/** README の「次の版」と、ロードマップの「次」「済み」 */
function nextAndDoneProblems({ version, files }: DocsInput): string[] {
  const problems: string[] = []
  const nextPatterns: Array<[string, RegExp]> = [
    ['README.md', new RegExp(String.raw`\*\*Next — ${VERSION}`, 'g')],
    ['README.ja.md', new RegExp(String.raw`\*\*次の ${VERSION}`, 'g')],
  ]
  for (const path of Object.keys(files).filter(each => each.endsWith('roadmap.html'))) {
    nextPatterns.push([path, new RegExp(String.raw`<h3>(?:Next|次)[:：]\s*${VERSION}`, 'g')])
    for (const match of (files[path] ?? '').matchAll(new RegExp(String.raw`<h3>(?:Done|済み)[:：]\s*${VERSION}`, 'g'))) {
      const done = compare(match[1] ?? '', version)
      if (done > 0 || (done === 0 && isTrial(version))) problems.push(`${path}：まだ出していない ${match[1]} が「済み」になっています（出す版は ${version}）`)
    }
  }
  for (const [path, pattern] of nextPatterns) {
    for (const match of (files[path] ?? '').matchAll(pattern)) {
      // 試しの版のあいだは、その版がまだ「次」でよい
      const next = compare(match[1] ?? '', version)
      if (next < 0 || (next === 0 && !isTrial(version))) problems.push(`${path}：「次」が ${match[1]} のままです。${version} を出すので、済みにして次の版の主題を書いてください`)
    }
  }
  return problems
}

/** ダウンロードの行き先が、出す版と違う版に固定されていないか（releases/latest か、出す版を指すこと） */
function pinnedLinkProblems({ version, files }: DocsInput): string[] {
  const problems: string[] = []
  for (const [path, text] of Object.entries(files)) {
    if (HISTORY_PAGES.test(path)) continue
    for (const match of text.matchAll(/releases\/(?:download|tag)\/v(\d+\.\d+\.\d+[^/"'\s)<]*)/g)) {
      if (match[1] !== version) problems.push(`${path}：ダウンロードの行き先が v${match[1]} に固定されています（出す版は ${version}。releases/latest を使ってください）`)
    }
  }
  return problems
}

function nodeProblems({ nodeMajor, files }: DocsInput): string[] {
  const problems: string[] = []
  for (const [path, text] of Object.entries(files)) {
    if (path.startsWith('packages/') || path === 'CHANGELOG.md') continue
    for (const match of new Set([...text.matchAll(/Node\.js (\d+)/g)].map(each => each[1]))) {
      if (Number(match) !== nodeMajor) problems.push(`${path}：Node.js ${match} と書いてありますが、要るのは Node.js ${nodeMajor}（package.json の engines）です`)
    }
  }
  return problems
}

function toolProblems({ tools, files }: DocsInput): string[] {
  const problems: string[] = []
  for (const guide of ['packages/cli/guide.md', 'packages/cli/guide.ja.md']) {
    const text = files[guide] ?? ''
    for (const tool of tools) {
      if (!new RegExp(`\\b${tool}\\b`).test(text)) problems.push(`${guide}：MCP の道具 ${tool} の説明がありません`)
    }
  }
  return problems
}

/** どの画面も、手引き（英語・日本語）に `#名前` の形で書いてあるか（画面を足したのに説明を忘れないように） */
function screenProblems({ screens, files }: DocsInput): string[] {
  return ['packages/cli/guide.md', 'packages/cli/guide.ja.md'].flatMap(guide =>
    screens.filter(screen => !(files[guide] ?? '').includes(`\`#${screen}\``)).map(screen => `${guide}：画面 #${screen} の説明がありません`))
}

/** 文書が載せている写真を、リポジトリの中の場所（site/img/...）にして返す */
export function photosOf(path: string, text: string): string[] {
  const found: string[] = []
  const dir = posix.dirname(path)
  for (const match of text.matchAll(/(?:src="|\]\()([^"\s)]*?img\/[^"\s)]+\.png)/g)) {
    const ref = match[1] ?? ''
    const absolute = ref.match(/^https:\/\/meta-taro\.github\.io\/tadori\/(img\/.+)$/)
    if (absolute) { found.push(`site/${absolute[1]}`); continue }
    if (/^https?:/.test(ref)) continue
    found.push(posix.normalize(path.endsWith('.md') ? ref : posix.join(dir, ref)))
  }
  return found
}
const shotName = (photo: string): string => posix.basename(photo, '.png')

function photoProblems({ version, shots, photosSinceMinor, files, images }: DocsInput): string[] {
  const problems: string[] = []
  const have = new Set(images)
  const shot = new Set(shots)
  for (const [path, text] of Object.entries(files)) {
    for (const photo of new Set(photosOf(path, text))) {
      if (!have.has(photo)) problems.push(`${path}：載せている写真 ${photo} がありません`)
      else if (!shot.has(shotName(photo)) && !SHOTS_WITHOUT_STEPS.has(shotName(photo))) problems.push(`${path}：写真 ${photo} は写真の手順（packages/ui/e2e/shots.spec.ts）で撮れません。撮り直せるように手順を足してください`)
    }
  }
  // 英語と日本語の紹介ページは、同じ写真の組を載せる（片方だけ新しい画面にならないように）
  const names = (path: string): Set<string> => new Set(photosOf(path, files[path] ?? '').map(shotName))
  const [en, ja] = [names('site/index.html'), names('site/ja/index.html')]
  for (const name of en) if (!ja.has(name)) problems.push(`site/ja/index.html：英語の紹介ページにある写真 ${name} がありません`)
  for (const name of ja) if (!en.has(name)) problems.push(`site/index.html：日本語の紹介ページにある写真 ${name} がありません`)
  if (parse(version)[2] === 0 && !photosSinceMinor) {
    problems.push(`${version} は主題の版なので、前の主題の版から画面の写真を撮り直してください（TADORI_SHOTS=ja / en で shots.spec.ts を流して site/img へ）`)
  }
  return problems
}

/** このリポジトリから、検査に渡す一揃いを読む。git は前の MINOR のタグからの写真の変化を見るのに使う */
export function readDocs(root: string, version: string, tools: readonly string[], git: (args: string[]) => string): DocsInput {
  const walk = (dir: string): string[] => readdirSync(join(root, dir), { withFileTypes: true }).flatMap(entry => {
    const path = posix.join(dir, entry.name)
    return entry.isDirectory() ? walk(path) : [path]
  })
  const read = (path: string): string => readFileSync(join(root, path), 'utf8')
  const fixed = ['CHANGELOG.md', 'README.md', 'README.ja.md', 'packages/cli/guide.md', 'packages/cli/guide.ja.md']
  const pages = walk('site').filter(path => path.endsWith('.html'))
  const files = Object.fromEntries([...fixed, ...pages].filter(path => existsSync(join(root, path))).map(path => [path, read(path)]))
  const engines = (JSON.parse(read('package.json')) as { engines?: { node?: string } }).engines?.node ?? ''
  // 画面の一覧は app.js の VIEWS の鍵（「  名前: { label:」の行）
  const views = read('packages/ui/static/app.js')
  const screens = [...(views.slice(views.indexOf('const VIEWS = {'), views.indexOf('\n}\n', views.indexOf('const VIEWS = {'))).matchAll(/^ {2}(\w+): \{ label:/gm))].map(match => match[1] ?? '')
  const shots = [...read('packages/ui/e2e/shots.spec.ts').matchAll(/out\('([^']+)'\)/g)].map(match => match[1] ?? '')
  const [major, minor, patch] = parse(version)
  const previous = `v${major}.${minor - 1}.0`
  const photosSinceMinor = patch !== 0 || minor === 0 || git(['tag', '-l', previous]) === ''
    || git(['log', '--format=%H', `${previous}..HEAD`, '--', 'site/img']) !== ''
  return {
    version,
    nodeMajor: Number(engines.match(/\d+/)?.[0] ?? 0),
    tools,
    screens,
    shots,
    photosSinceMinor,
    files,
    images: walk('site/img').map(path => relative('.', path).replace(/\\/g, '/')),
  }
}
