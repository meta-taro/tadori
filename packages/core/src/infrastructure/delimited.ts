import type { Tsv } from './tsv.js'

const BOM = '﻿'
const QUOTE = '"'

/** 1 つの記録（行）。値と、その記録が始まった行番号 */
interface Record_ {
  readonly cells: string[]
  readonly line: number
}

/**
 * 表計算や課題票から書き出した CSV・TSV を読む（引用符の中の区切り・改行・二重の引用符 "" を 1 つの値として読む）。
 * 台帳の TSV（parseTsv）と違い、# の行を注釈とみなさない。ほかの道具の書き出しには # で始まる値があるため。
 * 1 行目が見出し。値の加工はしない。全部が空の記録は飛ばす。
 */
export function parseDelimited(text: string, separator: ',' | '\t'): Tsv {
  const body = text.startsWith(BOM) ? text.slice(1) : text
  const records = splitRecords(body, separator).filter(r => r.cells.some(c => c !== ''))
  const [head, ...rest] = records
  if (!head) return { header: [], rows: [], lineNumbers: [] }
  const header = head.cells
  return {
    header,
    rows: rest.map(r => Object.fromEntries(header.map((name, i) => [name, r.cells[i] ?? '']))),
    lineNumbers: rest.map(r => r.line),
  }
}

/** 文字を 1 つずつ読み、引用符の内と外を分けて記録に切る */
function splitRecords(body: string, separator: string): Record_[] {
  const records: Record_[] = []
  let cells: string[] = []
  let cell = ''
  let quoted = false
  let line = 1
  let start = 1
  for (let i = 0; i < body.length; i++) {
    const ch = body[i] as string
    if (quoted) {
      if (ch === QUOTE && body[i + 1] === QUOTE) { cell += QUOTE; i++ }
      else if (ch === QUOTE) quoted = false
      else { cell += ch; if (ch === '\n') line++ }
      continue
    }
    if (ch === QUOTE && cell === '') quoted = true
    else if (ch === separator) { cells.push(cell); cell = '' }
    else if (ch === '\r' && body[i + 1] === '\n') continue
    else if (ch === '\n' || ch === '\r') {
      records.push({ cells: [...cells, cell], line: start })
      cells = []; cell = ''; line++; start = line
    } else cell += ch
  }
  if (cell !== '' || cells.length) records.push({ cells: [...cells, cell], line: start })
  return records
}
