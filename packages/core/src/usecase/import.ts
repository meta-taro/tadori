import type { Project } from '../domain/model.js'
import { joinList, t } from '../i18n.js'
import type { Tsv } from '../infrastructure/tsv.js'

export interface ImportOptions {
  /** 取り込む記録のある場所（source に「場所:行番号」で書く。中身は写さない） */
  readonly file: string
  /** 起こす行の種類（例：F） */
  readonly kind: string
  /** title にする列 */
  readonly titleColumn: string
  /** ID にする列。無ければ「頭 + 続き番号」 */
  readonly idColumn?: string
  /** 元にした行の ID を書いた列（、 , 空白で区切る） */
  readonly refsColumn?: string
  /** 続き番号の頭。既定は「種類-」 */
  readonly prefix?: string
}

/** 起こす 1 行。ほかの列は写さない（正本は元の記録のまま） */
export interface ImportRow {
  readonly id: string
  readonly kind: string
  readonly title: string
  readonly source: string
  readonly refs: readonly string[]
}

export type ImportSkipReason = 'empty-title' | 'exists' | 'unknown-refs' | 'duplicate'

export interface ImportSkip {
  readonly line: number
  readonly reason: ImportSkipReason
  /** exists・duplicate なら その ID、unknown-refs なら台帳に無い ID */
  readonly ids: readonly string[]
}

export interface ImportPlan {
  readonly rows: readonly ImportRow[]
  readonly skipped: readonly ImportSkip[]
}

const splitIds = (value: string): string[] => value.split(/[、,\s]+/).map(x => x.trim()).filter(Boolean)
const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** 頭が prefix の ID のうち、いちばん大きい続き番号と、その桁数（F-02 なら 2 桁。次も 0 で桁をそろえる） */
function lastNumber(ids: Iterable<string>, prefix: string): { readonly max: number; readonly width: number } {
  const pattern = new RegExp(`^${escapeRegExp(prefix)}(\\d+)$`)
  let max = 0
  let width = 1
  for (const id of ids) {
    const digits = pattern.exec(id)?.[1]
    if (digits === undefined || Number(digits) < max) continue
    max = Number(digits)
    width = digits.length
  }
  return { max, width }
}

/**
 * ほかの台帳（レビュー記録・指摘メモ・課題票）から書き出した表を、台帳の行に起こす前の下見。
 * 起こすのは ID・種類・件名・元の場所・元にした行だけ。本文などは写さない（正本を 2 つにしない）。
 * 台帳に無い ID を元にした行は起こさない（推測でつながない）。台帳に既にある ID は飛ばすので、何度流しても重ならない。
 */
export function planImport(project: Project, table: Tsv, options: ImportOptions): ImportPlan {
  const columns = [options.titleColumn, options.idColumn, options.refsColumn].filter((c): c is string => c !== undefined)
  const unknown = columns.filter(c => !table.header.includes(c))
  if (unknown.length) throw new Error(t('No such column: {columns} (columns: {header})', { columns: joinList(unknown), header: table.header.join(', ') }))

  const known = new Set(project.items.map(i => i.id))
  const prefix = options.prefix ?? `${options.kind}-`
  const last = lastNumber(known, prefix)
  let next = last.max
  const numbered = (n: number): string => `${prefix}${String(n).padStart(last.width, '0')}`
  const rows: ImportRow[] = []
  const skipped: ImportSkip[] = []

  table.rows.forEach((row, index) => {
    const line = table.lineNumbers[index] ?? 0
    const title = (row[options.titleColumn] ?? '').trim()
    if (!title) return void skipped.push({ line, reason: 'empty-title', ids: [] })
    const given = options.idColumn ? (row[options.idColumn] ?? '').trim() : ''
    if (given && known.has(given)) return void skipped.push({ line, reason: rows.some(r => r.id === given) ? 'duplicate' : 'exists', ids: [given] })
    const refs = options.refsColumn ? splitIds(row[options.refsColumn] ?? '') : []
    const missing = refs.filter(id => !known.has(id))
    if (missing.length) return void skipped.push({ line, reason: 'unknown-refs', ids: missing })
    while (!given && known.has(numbered(next + 1))) next++
    const id = given || numbered(++next)
    known.add(id)
    rows.push({ id, kind: options.kind, title, source: `${options.file}:${line}`, refs })
  })
  return { rows, skipped }
}
