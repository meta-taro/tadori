import { firstForbidden } from '../domain/forbidden.js'
import type { Leak, Rule } from '../domain/model.js'
import { t } from '../i18n.js'
import type { DailyEntry } from './daily-entries.js'

/**
 * grounded：1 日の進行の行で「できない・担当外・人に回す」と書いた行（ルールの values の語に当たる行）に、根拠の実物が付いているか。
 * 「できない」と書く前に、ソースの条件分岐を読み（source：ファイル:行）、画面で試した（screen：画像・動画のファイル）ことを、
 * 行の本文・補足・リンクのどこかに書かせる。tadori は判定しない。根拠が書いてあるかだけを見て、無い行を漏れとして出す
 */
export interface DailyDay {
  readonly date: string
  /** その日の 1 日の進行のファイル（リポジトリの中の場所） */
  readonly file: string
  readonly entries: readonly DailyEntry[]
}

/** ソースの箇所：拡張子のあるファイルに :行 か #L行 */
const SOURCE_AT = /[\w./\\-]+\.[A-Za-z0-9]{1,8}(?::\d+|#L\d+)/
/** 試した画面のファイル：画像か動画 */
const SCREEN_FILE = /[\w./\\-]+\.(?:png|jpe?g|gif|webp|bmp|mp4|webm|mov)\b/i
const EVIDENCE: Readonly<Record<string, RegExp>> = { source: SOURCE_AT, screen: SCREEN_FILE }

/** 行の中で、根拠を探す所（本文・補足・リンクの名前と URL） */
const groundsOf = (entry: DailyEntry): string =>
  [entry.text, entry.note ?? '', ...(entry.links ?? []).flatMap(link => [link.label, link.url])].join('\n')

export function checkGrounded(rules: readonly Rule[], days: readonly DailyDay[]): Leak[] {
  return rules.filter(rule => rule.kind === 'grounded').flatMap(rule => {
    const evidence = EVIDENCE[rule.field]
    if (!evidence) return []
    return days.flatMap(day => day.entries.flatMap((entry, index) => {
      const word = firstForbidden(entry.text, rule.values ?? [])
      if (word === undefined || evidence.test(groundsOf(entry))) return []
      const vars = { date: day.date, id: entry.id, word, text: entry.text, rule: rule.label }
      const need = rule.field === 'source' ? t('the place in the source (file:line) you read') : t('the file of the screen you tried (an image or video)')
      return [{
        rule: rule.id,
        itemId: `${day.date}#${entry.id}`,
        message: t('{date} line {id} says "{word}" without grounds: {text} ({rule})', vars),
        fix: t('Add {need} to the line (text, note or link), or rewrite the line once you have tried', { need }),
        ...(rule.owner ? { owner: rule.owner } : {}),
        file: day.file,
        // 1 行目は列の名前なので、行の番号は 2 から
        line: index + 2,
      }]
    }))
  })
}
