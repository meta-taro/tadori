import { describe, expect, it } from 'vitest'
import { createGitShow } from '../src/infrastructure/git-show.js'

const HASH = 'a'.repeat(40)

/** git を呼ばずに、呼ばれた回数だけ数える */
function counting(output = 'id\tstatus\n') {
  const calls: string[][] = []
  const run = async (args: readonly string[]) => {
    calls.push([...args])
    return output
  }
  return { calls, run }
}

describe('createGitShow（commit の中のファイルを読む。同じ commit は 2 度読まない）', () => {
  it('commit の hash で指した版は、2 回目から git を呼ばずに前の中身を返す', async () => {
    const { calls, run } = counting('x')
    const show = createGitShow(run)

    const first = await show('/repo', HASH, 'ledger/wbs.tsv')
    const second = await show('/repo', HASH, 'ledger/wbs.tsv')

    expect([first, second]).toEqual(['x', 'x'])
    expect(calls).toEqual([['show', `${HASH}:./ledger/wbs.tsv`]])
  })

  it('hash の親（hash^）も中身は変わらないので覚える', async () => {
    const { calls, run } = counting()
    const show = createGitShow(run)

    await show('/repo', `${HASH}^`, 'ledger/items.tsv')
    await show('/repo', `${HASH}^`, 'ledger/items.tsv')

    expect(calls).toHaveLength(1)
  })

  it('HEAD のように動く名前は覚えず、毎回読む', async () => {
    const { calls, run } = counting()
    const show = createGitShow(run)

    await show('/repo', 'HEAD', 'ledger/items.tsv')
    await show('/repo', 'HEAD', 'ledger/items.tsv')

    expect(calls).toHaveLength(2)
  })

  it('案件（フォルダ）とファイルが違えば別に読む', async () => {
    const { calls, run } = counting()
    const show = createGitShow(run)

    await show('/a', HASH, 'ledger/wbs.tsv')
    await show('/b', HASH, 'ledger/wbs.tsv')
    await show('/a', HASH, 'ledger/items.tsv')

    expect(calls).toHaveLength(3)
  })

  it('読めなかったときは覚えず、次はもう一度読む', async () => {
    let fail = true
    const calls: number[] = []
    const show = createGitShow(async () => {
      calls.push(1)
      if (fail) throw new Error('busy')
      return 'ok'
    })

    await expect(show('/repo', HASH, 'ledger/wbs.tsv')).rejects.toThrow('busy')
    fail = false

    expect(await show('/repo', HASH, 'ledger/wbs.tsv')).toBe('ok')
    expect(calls).toHaveLength(2)
  })

  it('覚える数に上限があり、古いものから忘れる', async () => {
    const { calls, run } = counting()
    const show = createGitShow(run, 2)

    await show('/repo', 'a'.repeat(40), 'f')
    await show('/repo', 'b'.repeat(40), 'f')
    await show('/repo', 'c'.repeat(40), 'f')
    await show('/repo', 'a'.repeat(40), 'f')

    expect(calls).toHaveLength(4)
  })
})
