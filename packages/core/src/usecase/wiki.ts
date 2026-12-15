/**
 * 案件の wiki（.tadori/wiki/ の md）。試験用アカウントの一覧・開発環境の覚え書きなど、人とエージェントが読み書きする。
 * 秘密の値（パスワード・トークン・鍵）は置かせない。値は「どこに置いてあるか」だけを書く（git に入り、消しても履歴に残るため）。
 */

/** ページの名前の長さの上限 */
export const MAX_PAGE_NAME = 80

/** ページの名前：文字・数字・- _ だけ（フォルダを出る名前・拡張子・隠しファイルを作らせない） */
export const isPageName = (name: string): boolean => name.length > 0 && name.length <= MAX_PAGE_NAME && /^[\p{L}\p{N}_-]+$/u.test(name)

/** ページの題：最初の # 見出し。無ければ名前 */
export function titleOf(name: string, text: string): string {
  const heading = text.split(/\r?\n/).find(line => /^#\s+\S/.test(line))
  return heading ? heading.replace(/^#\s+/, '').trim() : name
}

/** 見つけた秘密の値の行 */
export interface SecretLine {
  /** 1 から数えた行の番号 */
  readonly line: number
  /** 何に見えたか（password・token・private key など） */
  readonly reason: string
}

/** 名前に付いていたら、その値は秘密として扱う言葉 */
const SECRET_KEY = /(password|passwd|passphrase|pwd|パスワード|暗証番号|secret|シークレット|token|トークン|api[_ -]?key|access[_ -]?key|private[_ -]?key|秘密鍵|credential)/i

/** 置き場所の名前（金庫・鍵束）。値として書かれていても、置き場所を書いたものとして通す */
const VAULT_NAMES = /^(1password|bitwarden|lastpass|keepass(xc)?|dashlane|keychain|vault|\.env|env|secrets?\.?\w*)$/i

/** 見出しがこれを含む列は、置き場所を書く列（パスワードの置き場所・where the password is kept） */
const LOCATION_HEADER = /(置き場所|保管|在り処|ありか|where|location|kept|stored)/i

/** 名前を問わず、それだけで秘密と分かる形（よくあるトークン・鍵） */
const SECRET_FORMATS: ReadonlyArray<readonly [RegExp, string]> = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----/, 'private key'],
  [/\b(gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})\b/, 'GitHub token'],
  [/\bsk-[A-Za-z0-9_-]{16,}/, 'API key'],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}/, 'Slack token'],
  [/\bAKIA[0-9A-Z]{16}\b/, 'AWS access key'],
  [/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\./, 'JWT'],
]

/**
 * 値が秘密らしいか。空白の無い 1 語で、日本語やかっこの説明でないもの（「金庫にある」「(see the vault)」「1Password の共有の金庫」は置き場所の説明として通す）
 */
function looksLikeValue(raw: string): boolean {
  const value = raw.trim().replace(/^[`"']|[`"']$/g, '')
  if (value.length < 4 || /\s/.test(value)) return false
  if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(value)) return false
  if (/^[([{<（「]/.test(value)) return false
  if (VAULT_NAMES.test(value)) return false
  return true
}

/** 「名前: 値」「名前 = 値」の行 */
function keyValueSecret(line: string): string | null {
  const match = line.match(/^\s*(?:[-*+]\s+)?([^:=：\n]{1,40}?)\s*[:=：]\s*(.+)$/)
  if (!match) return null
  const [, name = '', value = ''] = match
  // 「パスワードの置き場所: …」のように、置き場所を書く行は通す
  if (LOCATION_HEADER.test(name)) return null
  const key = name.replace(/[*`_]{2,}/g, '').match(SECRET_KEY)
  return key && looksLikeValue(value) ? (key[1] ?? 'secret').toLowerCase() : null
}

const cellsOf = (line: string) => line.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim())
const isTableRow = (line: string) => /^\s*\|.*\|\s*$/.test(line)
const isDivider = (line: string) => /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/.test(line)

/** 表の見出しに秘密の名前の列があれば、その列に値が入った行を返す（行の番号は 0 から） */
function tableSecrets(lines: readonly string[]): Map<number, string> {
  const found = new Map<number, string>()
  for (let i = 0; i + 1 < lines.length; i++) {
    if (!isTableRow(lines[i] ?? '') || !isDivider(lines[i + 1] ?? '')) continue
    const columns = cellsOf(lines[i] ?? '').map((cell, index) => ({ index, key: LOCATION_HEADER.test(cell) ? undefined : cell.match(SECRET_KEY)?.[1] })).filter(c => c.key)
    for (let row = i + 2; row < lines.length && isTableRow(lines[row] ?? ''); row++) {
      const cells = cellsOf(lines[row] ?? '')
      const hit = columns.find(c => looksLikeValue(cells[c.index] ?? ''))
      if (hit) found.set(row, (hit.key ?? 'secret').toLowerCase())
    }
  }
  return found
}

/** 秘密の値が書かれていそうな行（無ければ空）。見つけたら、wiki へは書かせない */
export function findSecrets(text: string): SecretLine[] {
  const lines = text.split(/\r?\n/)
  const inTables = tableSecrets(lines)
  return lines.flatMap((line, index) => {
    const format = SECRET_FORMATS.find(([pattern]) => pattern.test(line))
    const reason = format?.[1] ?? inTables.get(index) ?? keyValueSecret(line)
    return reason ? [{ line: index + 1, reason }] : []
  })
}
