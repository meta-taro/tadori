import type { DailyEntry } from './daily-entries.js'

/**
 * 残りの行（section が remain）の書き漏れ。
 * reason＝理由が無い / due＝完了の見込みが無い / stale＝今日に直していない / link＝シートへのリンク（http・https）が無い
 */
export type RemainingProblem = 'reason' | 'due' | 'stale' | 'link'
export const REMAINING_PROBLEMS: readonly RemainingProblem[] = ['reason', 'due', 'stale', 'link']

export interface RemainingMark {
  readonly id: string
  readonly problems: readonly RemainingProblem[]
}

/** 理由・見込みと読む語（「語：中身」の形で本文か補足に書く）。案件の daily-format.tsv で決める */
export interface RemainingWords {
  readonly reason: readonly string[]
  readonly due: readonly string[]
}

const escape = (word: string) => word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** 「語：中身」が本文か補足にあるか。語だけで中身が空なら無いのと同じ（次の語がすぐ続く形も空と読む） */
function hasLabeled(entry: DailyEntry, words: readonly string[], others: readonly string[]): boolean {
  const body = `${entry.text} ${entry.note ?? ''}`
  const stops = others.filter(Boolean).map(escape)
  const next = stops.length ? `(?!(?:${stops.join('|')})\\s*[:：])` : ''
  return words.filter(Boolean).some(w => new RegExp(`${escape(w)}\\s*[:：]\\s*${next}[^\\s/]`, 'i').test(body))
}

// その日か、それより後に直していればよい（過ぎた日を開いたとき、あとで直した行を「直していない」と出さない）
const updatedOn = (entry: DailyEntry, date: string) => (entry.updated ?? '').slice(0, 10) >= date
const hasWebLink = (entry: DailyEntry) => (entry.links ?? []).some(l => /^https?:\/\//i.test(l.url))

/**
 * 残りの行ごとに、そろっていないものを返す（そろっている行は入れない）。
 * tadori はシートの空の欄を数えない（正本はシート）。行に書いてあるかだけを見る。
 */
export function remainingProblems(entries: readonly DailyEntry[], date: string, words: RemainingWords): RemainingMark[] {
  // 理由の中身を読むときは見込みの語で止め、見込みの中身を読むときは理由の語で止める
  const missing: Record<RemainingProblem, (e: DailyEntry) => boolean> = {
    reason: e => !hasLabeled(e, words.reason, words.due),
    due: e => !hasLabeled(e, words.due, words.reason),
    stale: e => !updatedOn(e, date),
    link: e => !hasWebLink(e),
  }
  return entries
    .filter(e => e.section === 'remain' && e.origin !== 'removed')
    .map(e => ({ id: e.id, problems: REMAINING_PROBLEMS.filter(p => missing[p](e)) }))
    .filter(m => m.problems.length > 0)
}
