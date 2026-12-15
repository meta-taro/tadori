// 紹介ページ（site/）と画面（packages/ui/static/index.html）の HTML の検査（html-validate・設定は .htmlvalidate.json）。
// 囲みの閉じ忘れ・二重の id・代わりの文の無い写真のような崩れは、ブラウザが黙って直して描くので、
// 見た目が崩れて人が気づくまで残る。それを commit の前（pnpm verify の lint:html）と出す前に止めるため。
// 前半は設定が崩れを見つけられるかの試験（架空の頁で）、後半はこのリポジトリの頁に当てる本番の検査。
import { readdirSync } from 'node:fs'
import { join, posix } from 'node:path'
import { FileSystemConfigLoader, HtmlValidate } from 'html-validate'
import { describe, expect, test } from 'vitest'
import { ROOT } from './run.js'

const validator = new HtmlValidate(new FileSystemConfigLoader())
/** 頁の中身を、このリポジトリの設定で検査して、見つかった規則の名前を返す */
const rulesHit = async (html: string): Promise<string[]> => {
  const report = await validator.validateString(html, join(ROOT, 'site/sample.html'))
  return report.results.flatMap(result => result.messages.map(message => message.ruleId))
}
const page = (body: string): string => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>t</title></head><body>${body}</body></html>`

describe('HTML の検査の設定は、崩れを見つける', () => {
  test('整った頁には、何も言わない', async () => {
    expect(await rulesHit(page('<main><div class="feature"><div class="feature-text"><h3>A</h3></div><img src="a.png" alt="A"></div></main>'))).toEqual([])
  })

  test('閉じ忘れ・閉じすぎた div を見つける', async () => {
    expect((await rulesHit(page('<main><div class="feature"><div class="feature-text"><h3>A</h3></div></main>'))).length).toBeGreaterThan(0)
    expect((await rulesHit(page('<main><div><p>A</p></div></div></main>'))).length).toBeGreaterThan(0)
  })

  test('同じ id が 2 つあれば見つける', async () => {
    expect(await rulesHit(page('<main><h2 id="a">A</h2><h2 id="a">B</h2></main>'))).toContain('no-dup-id')
  })

  test('代わりの文（alt）の無い写真を見つける', async () => {
    expect(await rulesHit(page('<main><img src="a.png"></main>'))).toContain('wcag/h37')
  })
})

describe('このリポジトリの HTML は、検査を通る', () => {
  const walk = (dir: string): string[] => readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap(entry => {
    const path = posix.join(dir, entry.name)
    return entry.isDirectory() ? walk(path) : [path]
  })
  const pages = [...walk('site').filter(path => path.endsWith('.html')), 'packages/ui/static/index.html']

  test.each(pages)('%s', async path => {
    const report = await validator.validateFile(join(ROOT, path))
    const problems = report.results.flatMap(result => result.messages.map(message => `${path}:${message.line}:${message.column} ${message.ruleId} ${message.message}`))
    expect(problems, '直してから出してください').toEqual([])
  })
})
