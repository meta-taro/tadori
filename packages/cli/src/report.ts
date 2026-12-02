import './i18n.js'
import { createHash } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checklistOf, loadProject, readCheckpointLog, readSeen, SUMMARY_RULE, t, type CheckpointRow, type SeenRow } from '@tadori/core'

/**
 * 節目の記録を、tadori 自身が人へ知らせる（tadori report）。
 * エージェントの「確かめました」は自己申告なので、その文を通さずに、記録そのものから色ごとの件数と画面の場所を出す。
 * 人はターミナルで「どこを見ればよいか」だけを受け取り、中身は tadori の画面で見る。
 * Claude Code の Stop フックから --hook Stop で呼ぶと、人の画面に直接出る（エージェントの文脈には入らない）
 */

/** 信号の色。青は、人が画面で証拠を見て［見た］を押したもの */
export type Signal = 'red' | 'yellow' | 'blue' | 'gray'

export interface RuleSignal {
  readonly rule: string
  readonly signal: Signal
}

export interface RunReport {
  readonly run: string
  readonly when: string
  readonly who: string
  readonly at: string
  readonly target: string
  readonly rules: readonly RuleSignal[]
}

/**
 * 1 回の記録の結果を色にする。
 * ok・fixed はエージェントの申告なので黄、人が見たら青。open と「いま効くのに当てていないルール」は赤（人が見ても赤のまま）、na は灰
 */
export function signalOf(result: string, seen = false): Signal {
  if (result === 'open') return 'red'
  if (result === 'na') return 'gray'
  return seen ? 'blue' : 'yellow'
}

/** 書いた順の行を、回ごとの信号にまとめる（書いた順）。いま効くのに記録に無いルールは赤で足す */
export function runReports(log: readonly CheckpointRow[], expectedAt: (at: string) => readonly string[], seen: readonly SeenRow[] = []): RunReport[] {
  const runs = new Map<string, { head: CheckpointRow; rows: CheckpointRow[] }>()
  for (const row of log) {
    const run = runs.get(row.run) ?? { head: row, rows: [] }
    if (row.rule !== SUMMARY_RULE) run.rows.push(row)
    runs.set(row.run, run)
  }
  return [...runs.values()].map(({ head, rows }) => {
    const answered = new Set(rows.map(r => r.rule))
    const missing = expectedAt(head.at).filter(id => !answered.has(id)).map(rule => ({ rule, signal: 'red' as const }))
    return { run: head.run, when: head.when, who: head.who, at: head.at, target: head.target, rules: [...rows.map(r => ({ rule: r.rule, signal: signalOf(r.result, seen.some(x => x.run === r.run && x.rule === r.rule)) })), ...missing] }
  })
}

const SIGNAL_MARK: Record<Signal, string> = { red: '🔴', yellow: '🟡', blue: '🔵', gray: '⚪' }

/** 色ごとの件数（無い色は書かない。割合にはしない） */
function countsText(rules: readonly RuleSignal[]): string {
  const order: Signal[] = ['red', 'yellow', 'blue', 'gray']
  return order.flatMap(s => {
    const n = rules.filter(r => r.signal === s).length
    return n ? [`${SIGNAL_MARK[s]} ${n}`] : []
  }).join('  ')
}

/** 1 回の記録を、人が読む 2〜3 行にする */
function runText(report: RunReport, screen: string): string {
  const red = report.rules.filter(r => r.signal === 'red').map(r => r.rule)
  const lines = [
    t('{at} {target} ({who}, {time}): {counts}', { at: report.at, target: report.target, who: report.who, time: report.when.slice(11, 16), counts: countsText(report.rules) }),
    `  ${t('See: {url}', { url: `${screen.replace(/\/$/, '')}/#log-${encodeURIComponent(report.run)}` })}`,
  ]
  if (red.length) lines.splice(1, 0, `  ${t('Red: {ids}', { ids: red.join(', ') })}`)
  return lines.join('\n')
}

export interface ReportResult {
  /** 人へ出す文。新しい記録が無ければ空 */
  readonly text: string
  /** 最後に知らせた記録の ID（次はこの後から知らせる） */
  readonly lastRun: string
}

/**
 * afterRun より後に書かれた記録を知らせる。afterRun が記録に無ければ（初めて・記録を消した）、その日の記録を知らせる
 */
export async function reportText(dir: string, options: { readonly afterRun?: string; readonly today: string; readonly screen: string }): Promise<ReportResult> {
  const [project, log, seen] = await Promise.all([loadProject(dir), readCheckpointLog(dir), readSeen(dir)])
  const all = runReports(log, at => checklistOf(project.rules, at).map(c => c.rule), seen)
  const index = options.afterRun ? all.findIndex(r => r.run === options.afterRun) : -1
  const fresh = index >= 0 ? all.slice(index + 1) : all.filter(r => r.when.startsWith(options.today))
  const lastRun = all.at(-1)?.run ?? ''
  if (!fresh.length) return { text: '', lastRun }
  const legend = t('🟡 = the agent says it checked (not looked at by a person yet) / 🔵 = a person looked at the evidence on the screen / 🔴 = a miss not fixed, or no record / ⚪ = the agent says it does not apply')
  return { text: [t('tadori: new checkpoint records ({n})', { n: fresh.length }), ...fresh.map(r => runText(r, options.screen)), legend].join('\n'), lastRun }
}

/** 最後に知らせた記録の ID を置く場所（案件ごと。リポジトリには入れない） */
const statePath = (dir: string) => join(tmpdir(), `tadori-report-${createHash('sha256').update(dir).digest('hex').slice(0, 16)}.txt`)

export async function readLastReported(dir: string): Promise<string> {
  try {
    return (await readFile(statePath(dir), 'utf8')).trim()
  } catch (error: unknown) {
    // まだ一度も知らせていない（ファイルが無い）ときは、その日の記録から知らせる
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return ''
    throw error
  }
}

export async function writeLastReported(dir: string, run: string): Promise<void> {
  if (run) await writeFile(statePath(dir), run, 'utf8')
}
