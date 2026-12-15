import './i18n.js'
import { t } from '@tadori/core'
import { DailyInputError } from './daily.js'
import { committed } from './mcp-write.js'
import { readPage, removePage, wikiPages, writePage } from './wiki.js'

interface ToolResult {
  content: Array<{ type: 'text'; text: string }>
  isError?: boolean
}

interface Tool {
  readonly name: string
  readonly description: string
  readonly inputSchema: Record<string, unknown>
  run(args: Record<string, unknown>): Promise<ToolResult>
}

const reply = (body: string, isError = false): ToolResult => ({ content: [{ type: 'text', text: body }], ...(isError ? { isError } : {}) })
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '')

/**
 * 案件の wiki の道具（.tadori/wiki/ の md）。試験用アカウントの一覧・環境の覚え書き・備忘メモなど。
 * 人も画面から同じページを読み書きする。秘密の値（パスワード・トークン・鍵）は書けない
 */
export function wikiTools(options: { projectDir?: string }): Tool[] {
  // 説明はそのときの言語で組み立てる（読み込んだときの言語に固めない）
  const NAME = { type: 'string', description: t('Page name (letters, digits, - and _; the file is .tadori/wiki/<name>.md)') }
  /** 案件を開いているときだけ動かし、入力の誤りは isError で返す */
  const inProject = async (work: (dir: string) => Promise<ToolResult>): Promise<ToolResult> => {
    if (!options.projectDir) return reply(t('No project is open. Open one with open_project'), true)
    try {
      return await work(options.projectDir)
    } catch (error: unknown) {
      if (error instanceof DailyInputError) return reply(error.message, true)
      throw error
    }
  }
  return [
    {
      name: 'wiki_pages',
      description: t('List the pages of the project wiki (.tadori/wiki/): test accounts, environment notes, reminders that people and agents keep. With query, return only the pages that contain the words, with the matching lines'),
      inputSchema: { type: 'object', properties: { query: { type: 'string', description: t('Words to look for. Empty for every page') } }, additionalProperties: false },
      run: async args => inProject(async dir => {
        const pages = await wikiPages(dir, str(args.query))
        if (!pages.length) return reply(str(args.query) ? t('No wiki page has "{query}"', { query: str(args.query) }) : t('The wiki has no pages yet. Write one with wiki_write'))
        return reply(pages.map(p => `- ${p.name}: ${p.title} (${p.updated.slice(0, 16).replace('T', ' ')})${(p.matches ?? []).map(m => `\n  ${m.line}: ${m.text.trim()}`).join('')}`).join('\n'))
      }),
    },
    {
      name: 'wiki_read',
      description: t('Return one wiki page as Markdown'),
      inputSchema: { type: 'object', properties: { name: NAME }, required: ['name'], additionalProperties: false },
      run: async args => inProject(async dir => reply((await readPage(dir, str(args.name))).text)),
    },
    {
      name: 'wiki_write',
      description: t('Write a wiki page in Markdown (creates it, or replaces the whole page; read it first with wiki_read to keep what others wrote). Never write passwords, tokens or keys: write where they are kept. A page with what looks like a secret is not saved'),
      inputSchema: { type: 'object', properties: { name: NAME, text: { type: 'string', description: t('The whole page in Markdown') } }, required: ['name', 'text'], additionalProperties: false },
      run: async args => inProject(async dir => {
        const { name, commit } = await writePage(dir, str(args.name), { text: typeof args.text === 'string' ? args.text : undefined })
        return reply(t('Saved wiki page {name}. {commit}', { name, commit: committed(commit) }))
      }),
    },
    {
      name: 'wiki_remove',
      description: t('Remove a wiki page (git keeps the earlier versions)'),
      inputSchema: { type: 'object', properties: { name: NAME }, required: ['name'], additionalProperties: false },
      run: async args => inProject(async dir => reply(t('Removed wiki page {name}. {commit}', { name: str(args.name), commit: committed((await removePage(dir, str(args.name))).commit) }))),
    },
  ]
}
