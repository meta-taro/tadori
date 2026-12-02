import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { t } from '../i18n.js'
import { SUMMARY_RULE } from '../usecase/checkpoint.js'
import { readCheckpointLog } from './checkpoint-log.js'
import { commitFiles, type CommitResult } from './git.js'
import { WriteRefused } from './project-writer.js'
import { parseTsv, toTsv } from './tsv.js'

/**
 * 人が節目の記録の証拠を見た印（信号の青）。.tadori/checkpoint-seen.tsv に追記だけする。
 * エージェントの「確かめました」（黄）を、人が証拠を見て青にする。書く口は画面だけで、MCP には作らない
 */
export const CHECKPOINT_SEEN = '.tadori/checkpoint-seen.tsv'
export const CHECKPOINT_SEEN_COLUMNS = ['run', 'rule', 'who', 'when'] as const

export interface SeenRow {
  /** 節目の記録の回 */
  readonly run: string
  /** 見たルール（記録の行のルール。記録に無いルールは見ても青にしない） */
  readonly rule: string
  readonly who: string
  readonly when: string
}

/** 見た印を読む（まだ無ければ空）。書いた順 */
export async function readSeen(dir: string): Promise<SeenRow[]> {
  try {
    const text = await readFile(join(dir, CHECKPOINT_SEEN), 'utf8')
    return parseTsv(text).rows.map(r => ({ run: r.run ?? '', rule: r.rule ?? '', who: r.who ?? '', when: r.when ?? '' }))
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') return []
    throw error
  }
}

const pad = (n: number) => String(n).padStart(2, '0')
const stamp = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`

/** 見た印を足して commit する。記録に無い回・ルール、名前の無いものは書かずに断る。同じ人が同じ所を見た印は重ねない */
export async function appendSeen(dir: string, input: { readonly run: string; readonly rules: readonly string[]; readonly who: string }): Promise<CommitResult | null> {
  const who = input.who.trim()
  const log = (await readCheckpointLog(dir)).filter(r => r.run === input.run && r.rule !== SUMMARY_RULE)
  const problems = [
    ...(who ? [] : [t('Choose who you are before marking as seen')]),
    ...(log.length ? [] : [t('There is no checkpoint record {run}', { run: input.run })]),
    ...input.rules.filter(rule => log.length && !log.some(r => r.rule === rule)).map(rule => t('{rule} is not in the record {run}', { rule, run: input.run })),
    ...(input.rules.length ? [] : [t('Say which rules you saw')]),
  ]
  if (problems.length) throw new WriteRefused(problems)
  const seen = await readSeen(dir)
  const now = stamp(new Date())
  const rows = input.rules.filter(rule => !seen.some(s => s.run === input.run && s.rule === rule && s.who === who)).map(rule => ({ run: input.run, rule, who, when: now }))
  if (!rows.length) return null
  const file = join(dir, CHECKPOINT_SEEN)
  const body = toTsv(CHECKPOINT_SEEN_COLUMNS, rows)
  if (seen.length) await appendFile(file, body.split('\n').slice(1).join('\n'), 'utf8')
  else {
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, body, 'utf8')
  }
  return commitFiles(dir, [CHECKPOINT_SEEN], t('Mark checkpoint record {run} as seen ({who})', { run: input.run, who }))
}
