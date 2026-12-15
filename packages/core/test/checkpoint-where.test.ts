import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { whereProblems } from '../src/infrastructure/checkpoint-where.js'

// 節目の記録の「どこで確かめたか（where）」を、tadori が実物で確かめる。
// ok を自分の申告だけで通さないため：ok・fixed には、台帳か WBS にある ID か、実在するファイル（と、その中の行）が要る
let dir = ''
let outside = ''
const known = new Set(['TC-1', 'W-01'])
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'tadori-where-'))
  outside = await mkdtemp(join(tmpdir(), 'tadori-where-out-'))
  await mkdir(join(dir, 'docs'), { recursive: true })
  await writeFile(join(dir, 'docs/spec.md'), '# 仕様\n\n貸出の上限は 3 冊\n', 'utf8')
  await writeFile(join(outside, 'screen.png'), 'png', 'utf8')
})
afterAll(async () => {
  await rm(dir, { recursive: true, force: true })
  await rm(outside, { recursive: true, force: true })
})
const check = (result: string, where: string, repo?: string) =>
  whereProblems(dir, [{ rule: 'N-1', result, where }], known, repo)

describe('ok・fixed の where は、実物を指していなければ断る', () => {
  test('案件の中のファイルと、その中の行を指していれば通す', async () => {
    expect(await check('ok', 'docs/spec.md:3')).toEqual([])
    expect(await check('ok', 'docs/spec.md:1-3')).toEqual([])
    expect(await check('ok', 'docs/spec.md#L3')).toEqual([])
    expect(await check('fixed', 'docs/spec.md')).toEqual([])
  })

  test('台帳・WBS にある ID を指していれば通す', async () => {
    expect(await check('ok', 'TC-1')).toEqual([])
    expect(await check('ok', 'W-01 の状態')).toEqual([])
  })

  test('案件の外のファイルは、絶対パスか repo からの場所で指せる', async () => {
    expect(await check('ok', join(outside, 'screen.png'))).toEqual([])
    expect(await check('ok', 'screen.png', outside)).toEqual([])
  })

  test('http・https の URL（マージリクエスト・試験書など）は、人が開いて確かめられる実物として通す', async () => {
    expect(await check('ok', 'MR https://git.example.com/mr/7')).toEqual([])
    expect(await check('ok', 'https://docs.example.com/sheet#gid=1')).toEqual([])
  })

  test('いくつも書くときは、読点・カンマで分ける。どれか 1 つが実物なら通す', async () => {
    expect(await check('ok', '画面で確かめた、docs/spec.md:3')).toEqual([])
  })

  test('実物を 1 つも指していない ok は断る（自分の申告だけでは通さない）', async () => {
    expect((await check('ok', '確認済み')).join('\n')).toMatch(/N-1.*確認済み/)
    expect((await check('fixed', '直した')).join('\n')).toMatch(/N-1/)
  })

  test('無いファイル・ファイルに無い行を指していれば断る', async () => {
    expect((await check('ok', 'docs/missing.md:1')).join('\n')).toMatch(/docs\/missing\.md/)
    expect((await check('ok', 'docs/spec.md:9')).join('\n')).toMatch(/docs\/spec\.md.*9/)
    expect((await check('ok', 'TC-1、docs/missing.md')).join('\n')).toMatch(/docs\/missing\.md/)
  })
})

describe('na・open', () => {
  test('na は、当てはまらない理由の文だけでよい', async () => {
    expect(await check('na', '試験ケースに期待結果の列が無い')).toEqual([])
  })

  test('open は実物を求めないが、ファイルを指したなら実在を確かめる', async () => {
    expect(await check('open', 'まだ見つけた所だけ')).toEqual([])
    expect((await check('open', 'docs/missing.md:2')).join('\n')).toMatch(/docs\/missing\.md/)
  })
})
