import { describe, expect, it } from 'vitest'
import type { Item, Project, Rule } from '../src/domain/model.js'
import { beforeChange } from '../src/usecase/before.js'

const item = (id: string, kind: string, refs: string[] = [], title = id): Item => ({ id, kind, title, source: '', refs, fields: {} }) as unknown as Item
const rule = (id: string, source: string): Rule => ({ id, kind: 'note', source }) as unknown as Rule

/**
 * 架空の案件：
 *   DD-1 ← TC-1 ← F-1 ← R-1（再発防止の行）     F-1 から生まれたルール L-1
 *   DD-1 ← W-1（これから手を付ける改修）
 *   DD-2 ← TC-2 ← F-2                           別の節の指摘
 */
function project(): Project {
  return {
    items: [
      item('DD-1', 'DD'), item('DD-2', 'DD'),
      item('TC-1', 'TC', ['DD-1']), item('TC-2', 'TC', ['DD-2']),
      item('F-1', 'F', ['TC-1'], '貸出の期限の判定が 1 日ずれる'), item('F-2', 'F', ['TC-2']),
      item('R-1', 'R', ['F-1'], '期限の境目の試験を足す'),
      item('W-1', 'W', ['DD-1']),
    ],
    rules: [rule('L-1', 'F-1'), rule('L-2', 'F-2')],
  } as unknown as Project
}

describe('beforeChange（改修に手を付ける前に読む、過去の指摘と再発防止）', () => {
  it('改修が元にしている行（DD-1）につながる指摘だけを返し、別の節の指摘は返さない', () => {
    const result = beforeChange(project(), ['W-1'])

    expect(result.findings.map(f => f.item.id)).toEqual(['F-1'])
  })

  it('指摘ごとに、つながった行（なぜ出したか）と、再発防止の行と、その指摘から生まれたルールを付ける', () => {
    const [finding] = beforeChange(project(), ['W-1']).findings

    expect(finding?.via).toEqual(['DD-1'])
    expect(finding?.preventions.map(p => p.id)).toEqual(['R-1'])
    expect(finding?.rules.map(r => r.id)).toEqual(['L-1'])
  })

  it('設計の行を直接渡しても、その行につながる指摘を返す', () => {
    expect(beforeChange(project(), ['DD-2']).findings.map(f => f.item.id)).toEqual(['F-2'])
  })

  it('いくつも渡せば、どれかにつながる指摘を台帳の順に返し、同じ指摘を重ねない', () => {
    const result = beforeChange(project(), ['W-1', 'DD-1', 'DD-2'])

    expect(result.findings.map(f => f.item.id)).toEqual(['F-1', 'F-2'])
  })

  it('台帳に無い ID は missing に返す', () => {
    const result = beforeChange(project(), ['W-9'])

    expect(result.missing).toEqual(['W-9'])
    expect(result.findings).toEqual([])
  })

  it('指摘として見る種類と、再発防止として見る種類を変えられる（lesson_add が足す FL など）', () => {
    const base = project()
    const withFl = { ...base, items: [...base.items, item('FL-1', 'FL', ['DD-1'])] } as Project

    expect(beforeChange(withFl, ['W-1'], { findingKinds: ['FL'] }).findings.map(f => f.item.id)).toEqual(['FL-1'])
    expect(beforeChange(base, ['W-1'], { preventionKinds: ['X'] }).findings[0]?.preventions).toEqual([])
  })

  it('改修の行そのものから下流に出た指摘も返す（同じ改修の、前の回の指摘）', () => {
    const base = project()
    const again = { ...base, items: [...base.items, item('F-3', 'F', ['W-1'])] } as Project

    const ids = beforeChange(again, ['W-1']).findings.map(f => f.item.id)

    expect(ids).toEqual(['F-1', 'F-3'])
  })
})
