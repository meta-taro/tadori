import { describe, expect, test } from 'vitest'
import type { CheckpointRow } from '@tadori/core'
import { runReports, signalOf } from '../src/report.js'

const row = (run: string, rule: string, result: string, at = 'before-commit'): CheckpointRow =>
  ({ run, when: '2026-12-01 10:00:00', who: 'エージェント', at, target: 'app@abc', ruleset: 'v', rule, result, where: 'x', note: '' })

describe('節目の記録を信号にする（tadori report）', () => {
  test('ok と fixed はエージェントの申告なので黄、open は赤、na は灰', () => {
    expect(['ok', 'fixed', 'open', 'na'].map(r => signalOf(r))).toEqual(['yellow', 'yellow', 'red', 'gray'])
  })

  test('人が［見た］を押した ok・fixed は青。open は見ても赤のまま', () => {
    expect(['ok', 'fixed', 'open', 'na'].map(r => signalOf(r, true))).toEqual(['blue', 'blue', 'red', 'gray'])
    const log = [row('r1', 'N1', 'ok'), row('r1', 'N2', 'ok'), row('r1', '*', 'ok')]
    const reports = runReports(log, () => ['N1', 'N2'], [{ run: 'r1', rule: 'N1', who: '人', when: '2026-12-01 11:00:00' }])
    expect(reports[0]?.rules).toEqual([{ rule: 'N1', signal: 'blue' }, { rule: 'N2', signal: 'yellow' }])
  })

  test('回ごとにまとめ、いま効くのに記録に無いルールは赤で足す（まとめの行は数えない）', () => {
    const log = [row('r1', 'N1', 'ok'), row('r1', 'N2', 'na'), row('r1', '*', 'ok'), row('r2', 'N1', 'open'), row('r2', '*', 'open')]
    const reports = runReports(log, () => ['N1', 'N2', 'N3'])
    expect(reports.map(r => r.run)).toEqual(['r1', 'r2'])
    expect(reports[0]?.rules).toEqual([{ rule: 'N1', signal: 'yellow' }, { rule: 'N2', signal: 'gray' }, { rule: 'N3', signal: 'red' }])
    expect(reports[1]?.rules.filter(r => r.signal === 'red').map(r => r.rule)).toEqual(['N1', 'N2', 'N3'])
  })
})
