import './i18n.js'
import { isPageName, listWikiPages, readWikiPage, removeWikiPage, t, WikiSecretError, writeWikiPage, type CommitResult, type WikiPageInfo } from '@tadori/core'
import { DailyInputError, inTurn } from './daily.js'

/**
 * 案件の wiki を読み書きする口。画面・MCP から使う。置き場所は .tadori/wiki/（1 ページ＝1 つの md）。
 * 秘密の値（パスワード・トークン・鍵）がある本文は書かない。値は置き場所だけを書いてもらう。
 */

/** 探したときに、ページごとに返す合った行の数 */
const MAX_MATCHES = 5

/** 並べるときの 1 ページ（探したときは、合った行も付ける） */
export interface WikiListItem extends WikiPageInfo {
  readonly matches?: ReadonlyArray<{ line: number; text: string }>
}

function checkName(name: string): void {
  if (!isPageName(name)) throw new DailyInputError(t('The wiki page name "{name}" can use letters, digits, - and _ only (up to 80)', { name }))
}

/** 名前の順に並べる。query があれば、題か本文にその言葉があるページだけを、合った行と一緒に返す（大文字・小文字は区別しない） */
export async function wikiPages(dir: string, query?: string): Promise<WikiListItem[]> {
  const pages = await listWikiPages(dir)
  const word = query?.trim().toLowerCase()
  if (!word) return pages
  const found = await Promise.all(pages.map(async page => {
    const text = (await readWikiPage(dir, page.name))?.text ?? ''
    const matches = text.split(/\r?\n/).map((line, i) => ({ line: i + 1, text: line })).filter(l => l.text.toLowerCase().includes(word)).slice(0, MAX_MATCHES)
    return matches.length || page.title.toLowerCase().includes(word) ? [{ ...page, matches }] : []
  }))
  return found.flat()
}

/** ページを読む。無ければ 404 */
export async function readPage(dir: string, name: string): Promise<{ name: string; title: string; text: string }> {
  checkName(name)
  const page = await readWikiPage(dir, name)
  if (!page) throw new DailyInputError(t('No wiki page {name}', { name }), 404)
  return page
}

async function writePageNow(dir: string, name: string, input: unknown): Promise<{ name: string; commit: CommitResult }> {
  checkName(name)
  const text = typeof input === 'object' && input !== null ? (input as Record<string, unknown>).text : undefined
  if (typeof text !== 'string') throw new DailyInputError(t('Send the page as text: the Markdown of the page'))
  const isNew = !(await readWikiPage(dir, name))
  try {
    const message = isNew ? t('Add wiki page {name}', { name }) : t('Edit wiki page {name}', { name })
    return { name, commit: await writeWikiPage(dir, name, text.replace(/\r\n/g, '\n'), message) }
  } catch (error: unknown) {
    if (error instanceof WikiSecretError) throw new DailyInputError(error.message)
    if (error instanceof Error && !('code' in error)) throw new DailyInputError(error.message)
    throw error
  }
}

async function removePageNow(dir: string, name: string): Promise<{ commit: CommitResult }> {
  checkName(name)
  if (!(await readWikiPage(dir, name))) throw new DailyInputError(t('No wiki page {name}', { name }), 404)
  return { commit: await removeWikiPage(dir, name, t('Remove wiki page {name}', { name })) }
}

// 読んで確かめてから書くので、1 日の進行と同じ順番待ちに並べる（重なると、片方の確かめが古くなる）
export const writePage = (dir: string, name: string, input: unknown): ReturnType<typeof writePageNow> => inTurn(dir, () => writePageNow(dir, name, input))
export const removePage = (dir: string, name: string): ReturnType<typeof removePageNow> => inTurn(dir, () => removePageNow(dir, name))
