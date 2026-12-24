import './i18n.js'
import { readFile } from 'node:fs/promises'
import { extname, relative } from 'node:path'
import { addItems, joinList, loadProject, parseDelimited, planImport, t, WriteRefused, type CommitResult, type ImportPlan, type ImportSkip, type Project } from '@tadori/core'

/** tadori import の列の指定 */
export interface ImportColumns {
  readonly kind: string
  readonly title: string
  readonly id?: string
  readonly refs?: string
  readonly prefix?: string
}

const SKIP_TEXT: Readonly<Record<ImportSkip['reason'], (s: ImportSkip) => string>> = {
  'empty-title': s => t('line {line}: the title is empty', { line: s.line }),
  exists: s => t('line {line}: {ids} is already in the ledger', { line: s.line, ids: joinList([...s.ids]) }),
  duplicate: s => t('line {line}: {ids} appears twice in the file', { line: s.line, ids: joinList([...s.ids]) }),
  'unknown-refs': s => t('line {line}: refs name IDs that are not in the ledger: {ids}', { line: s.line, ids: joinList([...s.ids]) }),
}

function formatPlan(plan: ImportPlan): string[] {
  return [
    ...plan.rows.map(r => `- ${r.id} ${r.title}  ${r.source}${r.refs.length ? `  ← ${joinList([...r.refs], '、')}` : ''}`),
    ...(plan.skipped.length ? [t('Not imported ({count}):', { count: plan.skipped.length }), ...plan.skipped.map(s => `- ${SKIP_TEXT[s.reason](s)}`)] : []),
  ]
}

/** 区切り文字：拡張子が .csv ならカンマ、それ以外はタブ */
export const delimiterOf = (name: string): ',' | '\t' => (extname(name).toLowerCase() === '.csv' ? ',' : '\t')

/** 書き出した表の文字から、台帳に起こす行を決める（place は source に書く場所。本文は写さない） */
export function planFromText(project: Project, text: string, place: string, columns: ImportColumns): ImportPlan {
  return planImport(project, parseDelimited(text, delimiterOf(place)), {
    file: place, kind: columns.kind, titleColumn: columns.title,
    ...(columns.id ? { idColumn: columns.id } : {}),
    ...(columns.refs ? { refsColumn: columns.refs } : {}),
    ...(columns.prefix ? { prefix: columns.prefix } : {}),
  })
}

/** 決めた行を 1 回の commit で台帳に足す（形が合わなければ WriteRefused で、何も書かない） */
export function writePlan(dir: string, plan: ImportPlan, place: string): Promise<CommitResult> {
  return addItems(dir, plan.rows, t('Import {count} rows from {file} into the ledger', { count: plan.rows.length, file: place }))
}

/**
 * ほかの台帳から書き出した CSV・TSV を、台帳の行に起こす（write が false なら下見だけ）。
 * 拡張子が .csv ならカンマ区切り、それ以外はタブ区切りとして読む。
 * source には案件のフォルダからの場所と行番号を書き、本文は写さない。
 */
export async function importRecords(dir: string, file: string, columns: ImportColumns, write: boolean): Promise<string> {
  const place = relative(dir, file).replaceAll('\\', '/')
  const plan = planFromText(await loadProject(dir), await readFile(file, 'utf8'), place, columns)
  const lines = formatPlan(plan)
  if (!write || !plan.rows.length) {
    const head = t('Rows that would be added to the ledger from {file}: {count}', { file: place, count: plan.rows.length })
    return [head, ...lines, ...(plan.rows.length ? [t('Nothing was written. Check the rows, then run again with --write')] : [])].join('\n')
  }
  try {
    const result = await writePlan(dir, plan, place)
    const commit = result.committed ? t('Committed (push is for a person)') : (result.reason ?? '')
    return [t('Added {count} rows from {file} to the ledger', { file: place, count: plan.rows.length }), ...lines, commit].join('\n')
  } catch (error: unknown) {
    if (error instanceof WriteRefused) return [t('Nothing was written (the files are unchanged):\n- {problems}', { problems: error.problems.join('\n- ') })].join('\n')
    throw error
  }
}
