import { mkdir, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { findSecrets, isPageName, titleOf, type SecretLine } from '../usecase/wiki.js'
import { commitFiles, trackedPaths, type CommitResult } from './git.js'
import { t } from '../i18n.js'

/**
 * 案件の wiki。案件のフォルダの .tadori/wiki/ に 1 ページ＝1 つの md で置き、書いたら git に残す（push はしない）。
 * 人が手で書いた md もそのまま読む。秘密の値がある本文は書かない（WikiSecretError）。
 */
export const WIKI_DIR = '.tadori/wiki'

/** 1 ページの大きさの上限（文字）。覚え書きの置き場所なので、大きな文書は正本の側に置く */
export const MAX_PAGE_TEXT = 100_000

/** 並べるときの 1 ページ */
export interface WikiPageInfo {
  readonly name: string
  /** 最初の # 見出し。無ければ名前 */
  readonly title: string
  /** ファイルを最後に書いた時刻（ISO） */
  readonly updated: string
}

/** 秘密の値が書かれていたので書かなかった */
export class WikiSecretError extends Error {
  constructor(readonly page: string, readonly lines: readonly SecretLine[]) {
    super(t('Not saved: {page} has what looks like a secret on line {lines}. Write only where the value is kept (for example, the shared vault), not the value itself', { page, lines: lines.map(l => `${l.line} (${l.reason})`).join(', ') }))
    this.name = 'WikiSecretError'
  }
}

export const wikiPagePath = (name: string): string => `${WIKI_DIR}/${name}.md`

function checkName(name: string): void {
  if (!isPageName(name)) throw new Error(t('The wiki page name "{name}" can use letters, digits, - and _ only (up to 80)', { name }))
}

/** ページを並べる（名前の順） */
export async function listWikiPages(dir: string): Promise<WikiPageInfo[]> {
  const files = await readdir(join(dir, WIKI_DIR)).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return [] as string[]
    throw error
  })
  const names = files.filter(f => f.endsWith('.md')).map(f => f.slice(0, -3)).filter(isPageName).sort((a, b) => a.localeCompare(b))
  return Promise.all(names.map(async name => {
    const path = join(dir, wikiPagePath(name))
    const [text, info] = await Promise.all([readFile(path, 'utf8'), stat(path)])
    return { name, title: titleOf(name, text), updated: info.mtime.toISOString() }
  }))
}

/** ページを読む。無ければ null */
export async function readWikiPage(dir: string, name: string): Promise<{ name: string; title: string; text: string } | null> {
  checkName(name)
  try {
    const text = await readFile(join(dir, wikiPagePath(name)), 'utf8')
    return { name, title: titleOf(name, text), text }
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

/** ページを書く（無ければ作る）。秘密の値があれば書かずに WikiSecretError */
export async function writeWikiPage(dir: string, name: string, text: string, message: string): Promise<CommitResult> {
  checkName(name)
  if (text.length > MAX_PAGE_TEXT) throw new Error(t('The wiki page is too long (up to {max} characters)', { max: MAX_PAGE_TEXT }))
  const secrets = findSecrets(text)
  if (secrets.length) throw new WikiSecretError(name, secrets)
  await mkdir(join(dir, WIKI_DIR), { recursive: true })
  await writeFile(join(dir, wikiPagePath(name)), text, 'utf8')
  return commitFiles(dir, [wikiPagePath(name)], message)
}

/** ページを消す。git が追っていたページなら、消したことを commit に残す（前の版は履歴から戻せる） */
export async function removeWikiPage(dir: string, name: string, message: string): Promise<CommitResult> {
  checkName(name)
  const path = wikiPagePath(name)
  const tracked = await trackedPaths(dir, [path])
  await rm(join(dir, path))
  return tracked.length ? commitFiles(dir, tracked, message) : { committed: false, reason: t('Not committed: there are no changes') }
}
