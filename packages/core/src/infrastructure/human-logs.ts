import { readFile, readdir } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { t } from '../i18n.js'
import { parseTsv } from './tsv.js'

/**
 * 人の記録（チャットに貼ったもの・投稿したこと・会議で言われたこと）を日付ごとの md に残している場所。
 * 案件の .tadori/human-logs.tsv（列 path・label）に書く。path は案件のフォルダからの場所か絶対パス。
 * tadori は記録を写さず、置いてある場所をそのまま読む（正本は記録を残している側）。
 */
export const HUMAN_LOGS_PATH = '.tadori/human-logs.tsv'

export interface HumanLogPlace {
  /** 書いたままの場所（出すときに使う） */
  readonly path: string
  readonly label: string
}

export interface HumanLogHit {
  /** ファイルの名前の日付（YYYY-MM-DD） */
  readonly date: string
  readonly label: string
  /** 書いた場所からのファイル（例：notes/people/2026-12-15.md） */
  readonly file: string
  /** 1 から数える行の番号 */
  readonly line: number
  readonly text: string
}

export interface HumanLogResult {
  readonly hits: readonly HumanLogHit[]
  /** 読めなかった場所（黙って飛ばさないように返す） */
  readonly problems: readonly string[]
}

/** 1 回に返す行の既定の上限 */
export const MAX_HUMAN_LOG_HITS = 20

const DATED_MD = /^(\d{4}-\d{2}-\d{2})\.md$/

export async function readHumanLogPlaces(dir: string): Promise<HumanLogPlace[]> {
  let text: string
  try {
    text = await readFile(join(dir, HUMAN_LOGS_PATH), 'utf8')
  } catch (error) {
    // 置いていない案件では使わない（無いのは誤りではない）
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
  return parseTsv(text).rows
    .map(row => ({ path: (row.path ?? '').trim(), label: (row.label ?? '').trim() }))
    .filter(place => place.path)
    .map(place => ({ path: place.path, label: place.label || place.path }))
}


/** 1 つの場所の、日付の名前の md の全部の行（新しい日から） */
async function linesOf(dir: string, place: HumanLogPlace): Promise<HumanLogHit[]> {
  const folder = isAbsolute(place.path) ? place.path : join(dir, place.path)
  const names = (await readdir(folder)).filter(name => DATED_MD.test(name)).sort().reverse()
  const files = await Promise.all(names.map(async name => ({ name, text: await readFile(join(folder, name), 'utf8') })))
  return files.flatMap(({ name, text }) => {
    const date = DATED_MD.exec(name)?.[1] ?? ''
    const file = `${place.path.replace(/\\/g, '/').replace(/\/$/, '')}/${name}`
    return text.split(/\r?\n/).flatMap((line, index) => (line.trim() ? [{ date, label: place.label, file, line: index + 1, text: line.trim() }] : []))
  })
}

/** 全部の場所の行のうち、合うものを新しい日から limit 件 */
async function findLines(dir: string, matches: (text: string) => boolean, limit: number): Promise<HumanLogResult> {
  const places = await readHumanLogPlaces(dir)
  const problems: string[] = []
  const all = await Promise.all(places.map(async place => {
    try {
      return await linesOf(dir, place)
    } catch (error) {
      problems.push(t('Could not read the human logs at {path}: {message}', { path: place.path, message: error instanceof Error ? error.message : String(error) }))
      return []
    }
  }))
  // 日付の新しい順。同じ日の中は、場所の順・行の順のまま（sort は安定）
  const hits = all.flat().filter(l => matches(l.text)).sort((a, b) => b.date.localeCompare(a.date)).slice(0, limit)
  return { hits, problems }
}

/** 語（小文字にして比べる）をすべて含む行 */
export function searchHumanLogs(dir: string, words: readonly string[], limit = MAX_HUMAN_LOG_HITS): Promise<HumanLogResult> {
  const lowered = words.map(w => w.toLowerCase()).filter(Boolean)
  return findLines(dir, text => lowered.length > 0 && lowered.every(w => text.toLowerCase().includes(w)), limit)
}

const escape = (word: string) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** ID が出てくる行。ID の前後が英数字・「-」・「_」なら別の ID と読む（TC-07 で TC-070 を拾わない） */
export function mentionsInHumanLogs(dir: string, id: string, limit = MAX_HUMAN_LOG_HITS): Promise<HumanLogResult> {
  const pattern = new RegExp(`(?<![\\w-])${escape(id)}(?![\\w-])`, 'i')
  return findLines(dir, text => pattern.test(text), limit)
}
