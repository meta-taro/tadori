import { describe, expect, it } from 'vitest'
import type { Item, Project } from '../src/domain/model.js'
import { parseDelimited } from '../src/infrastructure/delimited.js'
import { planImport } from '../src/usecase/import.js'

const item = (id: string, kind: string): Item => ({ id, kind, title: id, source: '', refs: [], fields: {} }) as unknown as Item
const project = (): Project => ({ items: [item('TC-07', 'TC'), item('F-02', 'F'), item('F-10', 'F')], rules: [] }) as unknown as Project

describe('parseDelimited（ほかの台帳から書き出した CSV・TSV を読む）', () => {
  it('引用符の中のカンマ・改行・二重の引用符を 1 つの値として読み、行の始まりの行番号を返す', () => {
    const table = parseDelimited('﻿件名,場所\r\n"延滞中に, 借りられた","1 行目\n2 行目"\n"""祝日""の扱い",画面\n', ',')

    expect(table.header).toEqual(['件名', '場所'])
    expect(table.rows).toEqual([
      { 件名: '延滞中に, 借りられた', 場所: '1 行目\n2 行目' },
      { 件名: '"祝日"の扱い', 場所: '画面' },
    ])
    expect(table.lineNumbers).toEqual([2, 4])
  })

  it('TSV も読み、空の行は飛ばす', () => {
    const table = parseDelimited('a\tb\n1\t2\n\n3\t4\n', '\t')

    expect(table.rows).toEqual([{ a: '1', b: '2' }, { a: '3', b: '4' }])
    expect(table.lineNumbers).toEqual([2, 4])
  })
})

describe('planImport（散らばった記録を台帳の行に起こす前の下見）', () => {
  const table = parseDelimited([
    'no,件名,元,本文',
    '1,延滞の翌日に借りられた,TC-07,長い本文',
    '2,,TC-07,件名が空',
    '3,上限を超えて借りられた,TC-99,台帳に無い元',
    '4,祝日の返却期限がずれる,"TC-07、F-02",二つにつながる',
  ].join('\n'), ',')

  it('件名の列を title に、元の場所（ファイルと行番号）を source にし、ID は種類の続き番号にする', () => {
    const plan = planImport(project(), table, { file: 'review.csv', kind: 'F', titleColumn: '件名', refsColumn: '元' })

    expect(plan.rows.map(r => [r.id, r.kind, r.title, r.source, r.refs])).toEqual([
      ['F-11', 'F', '延滞の翌日に借りられた', 'review.csv:2', ['TC-07']],
      ['F-12', 'F', '祝日の返却期限がずれる', 'review.csv:5', ['TC-07', 'F-02']],
    ])
  })

  it('本文などほかの列は写さない（正本は元の記録のまま）', () => {
    const plan = planImport(project(), table, { file: 'review.csv', kind: 'F', titleColumn: '件名', refsColumn: '元' })

    expect(plan.rows.map(r => Object.keys(r))).toEqual([['id', 'kind', 'title', 'source', 'refs'], ['id', 'kind', 'title', 'source', 'refs']])
  })

  it('件名が空の行と、台帳に無い ID を元にした行は起こさず、行番号と理由を返す（推測でつながない）', () => {
    const plan = planImport(project(), table, { file: 'review.csv', kind: 'F', titleColumn: '件名', refsColumn: '元' })

    expect(plan.skipped.map(s => [s.line, s.reason])).toEqual([[3, 'empty-title'], [4, 'unknown-refs']])
    expect(plan.skipped[1]?.ids).toEqual(['TC-99'])
  })

  it('ID の列を渡せばその値を使い、台帳に既にある ID の行は起こさない（何度流しても重ならない）', () => {
    const ids = parseDelimited('id,件名\nF-02,前に起こした指摘\nF-20,新しい指摘\n', ',')
    const plan = planImport(project(), ids, { file: 'x.csv', kind: 'F', titleColumn: '件名', idColumn: 'id' })

    expect(plan.rows.map(r => r.id)).toEqual(['F-20'])
    expect(plan.skipped.map(s => [s.line, s.reason])).toEqual([[2, 'exists']])
  })

  it('ID の頭を変えられる', () => {
    const plan = planImport(project(), parseDelimited('件名\n一つ目\n', ','), { file: 'x.csv', kind: 'F', titleColumn: '件名', prefix: 'RV-' })

    expect(plan.rows.map(r => r.id)).toEqual(['RV-1'])
  })

  it('同じ取り込みの中で先に起こした行は、後の行の元にできる', () => {
    const chain = parseDelimited('id,件名,元\nF-30,先の指摘,\nF-31,後の指摘,F-30\n', ',')
    const plan = planImport(project(), chain, { file: 'x.csv', kind: 'F', titleColumn: '件名', idColumn: 'id', refsColumn: '元' })

    expect(plan.rows.map(r => r.id)).toEqual(['F-30', 'F-31'])
  })

  it('無い列の名前を渡したら、列の一覧と一緒に断る', () => {
    expect(() => planImport(project(), table, { file: 'x.csv', kind: 'F', titleColumn: 'title' })).toThrow(/title.*no, 件名, 元, 本文/)
  })
})

describe('planImport の続き番号', () => {
  it('台帳の ID の桁に合わせて 0 を足す（F-02 の次は F-03）', () => {
    const base = { items: [item('F-02', 'F')], rules: [] } as unknown as Project
    const plan = planImport(base, parseDelimited('件名\n一つ目\n', ','), { file: 'x.csv', kind: 'F', titleColumn: '件名' })

    expect(plan.rows.map(r => r.id)).toEqual(['F-03'])
  })

  it('ID の列で渡した ID と続き番号がぶつかれば、その番号を飛ばす', () => {
    const base = { items: [item('F-1', 'F')], rules: [] } as unknown as Project
    const plan = planImport(base, parseDelimited('id,件名\nF-2,渡した\n,番号で\n', ','), { file: 'x.csv', kind: 'F', titleColumn: '件名', idColumn: 'id' })

    expect(plan.rows.map(r => r.id)).toEqual(['F-2', 'F-3'])
  })
})
