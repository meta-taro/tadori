import { describe, expect, it } from 'vitest'
import type { Item, Project, Rule } from '../src/domain/model.js'
import { repeatedFindings } from '../src/usecase/repeat.js'

const item = (id: string, kind: string, refs: string[] = [], title = id): Item => ({ id, kind, title, source: '', refs, fields: {} }) as unknown as Item
const rule = (id: string, source: string): Rule => ({ id, kind: 'note', source }) as unknown as Rule

/**
 * 架空の案件：
 *   F-1（最初の指摘）← R-1（再発防止の行）   F-1 から生まれたルール L-1
 *   F-3 は refs に F-1 を書いた（同じ漏れがまた出た）
 *   F-4 は refs に R-1 を書いた（再発防止があったのに出た）
 *   F-5 は refs に L-1 を書いた（ルールがあったのに出た）
 *   F-6 は refs に F-3 を書いた（繰り返しの繰り返し → 元は F-1）
 *   F-2 は別の指摘で、繰り返しは無い。TC-1 は指摘でない行
 */
function project(): Project {
  return {
    items: [
      item('TC-1', 'TC'),
      item('F-1', 'F', ['TC-1'], '延滞中なのに借りられた'),
      item('F-2', 'F', ['TC-1']),
      item('R-1', 'R', ['F-1'], '延滞の境目の試験を足す'),
      item('F-3', 'F', ['TC-1', 'F-1']),
      item('F-4', 'FL', ['R-1']),
      item('F-5', 'F', ['L-1']),
      item('F-6', 'F', ['F-3']),
    ],
    rules: [rule('L-1', 'F-1')],
  } as unknown as Project
}

describe('repeatedFindings（同じ漏れの繰り返し）', () => {
  it('人が refs で前の指摘・その再発防止・そこから生まれたルールにつないだ指摘を、元の指摘ごとに束ねる', () => {
    const groups = repeatedFindings(project())

    expect(groups.map(g => g.origin.id)).toEqual(['F-1'])
    expect(groups[0]?.repeats.map(r => r.item.id)).toEqual(['F-3', 'F-4', 'F-5', 'F-6'])
  })

  it('繰り返しごとに、何につないだか（前の指摘・再発防止の行・ルール）を付ける', () => {
    const repeats = repeatedFindings(project())[0]?.repeats ?? []

    expect(repeats.map(r => r.via)).toEqual([['F-1'], ['R-1'], ['L-1'], ['F-3']])
  })

  it('元の指摘の再発防止の行と、そこから生まれたルールを付ける（足りているかは判定しない）', () => {
    const [group] = repeatedFindings(project())

    expect(group?.preventions.map(p => p.id)).toEqual(['R-1'])
    expect(group?.rules.map(r => r.id)).toEqual(['L-1'])
  })

  it('同じ場所（同じ試験ケース）から出ただけの指摘は、繰り返しとみなさない', () => {
    const ids = repeatedFindings(project()).flatMap(g => g.repeats.map(r => r.item.id))

    expect(ids).not.toContain('F-2')
  })

  it('繰り返しが 1 件も無ければ空を返す', () => {
    const base = project()
    const only = { ...base, items: base.items.filter(i => ['TC-1', 'F-1', 'F-2', 'R-1'].includes(i.id)) } as Project

    expect(repeatedFindings(only)).toEqual([])
  })

  it('refs が輪になっていても止まる', () => {
    const looped = { items: [item('F-1', 'F', ['F-2']), item('F-2', 'F', ['F-1'])], rules: [] } as unknown as Project

    expect(() => repeatedFindings(looped)).not.toThrow()
  })
})
