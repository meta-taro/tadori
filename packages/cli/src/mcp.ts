import './i18n.js'
import { readFile } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import { beforeChange, repeatedFindings, currentLang, FAILURE_KINDS, joinList, lessonsByFailure, mentionsInHumanLogs, parseTsv, searchHumanLogs, t, trace, type HumanLogResult } from '@tadori/core'
import { beforeIds, formatBefore, formatRepeat } from './before.js'
import { fixText, formatCheck, formatTrace, originText } from './format.js'
import { howTo } from './guide.js'
import { committed, writeTools, type WriteContext } from './mcp-write.js'
import { checkpointTools } from './mcp-checkpoint.js'
import { docTools } from './mcp-docs.js'
import { wikiTools } from './mcp-wiki.js'
import { replyLines, replyReaders } from './replies.js'
import { remainingText } from './daily-format.js'
import { addDaily, DailyInputError, type DailyMark, generateDaily, isDay, loadDaily, removeDaily, updateDaily } from './daily.js'
import { addEvent, calendarRange, meetingsText, removeEvent, removeMeeting, setMeeting, setPlan, updateEvent } from './day-plan.js'
import type { DayRow } from '@tadori/core'
import { loadState, localToday } from './state.js'
import { defaultLogDir, readServerErrors } from './error-log.js'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readBuildInfo } from './build-info.js'

/**
 * tadori の MCP の口（標準入出力・1 行 1 つの JSON-RPC）。
 * 画面でできることを順に足していく。人の承認には口を作らない（承認するのは人だけ）。
 * 道具の説明はエージェントが読む。メッセージのたびに道具を組み立て、そのときの言語の文にする。
 */

const PROTOCOL_VERSION = '2025-06-18'

interface JsonRpcMessage {
  readonly jsonrpc: '2.0'
  readonly id?: string | number
  readonly method?: string
  readonly params?: unknown
}

type JsonRpcResponse =
  | { jsonrpc: '2.0'; id: string | number; result: unknown }
  | { jsonrpc: '2.0'; id: string | number | null; error: { code: number; message: string } }

interface ToolResult {
  content: Array<{ type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }>
  isError?: boolean
}

interface Tool {
  readonly name: string
  readonly description: string
  readonly inputSchema: Record<string, unknown>
  run(args: Record<string, unknown>): Promise<ToolResult>
}

export interface McpOptions {
  /** 用語集の正本（packages/ui/static/glossary.tsv）。画面の「用語」と同じものを読む */
  readonly glossaryPath: string
  readonly version: string
  /** 案件のフォルダ。無ければ、案件を読む道具は断る */
  readonly projectDir?: string
  /** 今日（YYYY-MM-DD）。遅れの日数に使う */
  readonly today?: string
  /** 使い方（packages/cli/guide.md）。## <話題> ごとに how_to で返す */
  readonly guidePath?: string
  /** 専用カーソルで操作する画面（tadori serve）の場所。既定はデスクトップアプリの http://127.0.0.1:4873 */
  readonly screenUrl?: string
  /** server の例外の記録の場所（server_errors が読む）。無ければ OS ごとの手元のログの場所 */
  readonly logDir?: string
  /** 組んだ記録（build-info.json）の場所。既定はこのファイルのある所（dist） */
  readonly buildDir?: string
  /** 元のコードの場所（組んだあとに変わったかを見る）。既定は cli と core の src */
  readonly sourceDirs?: readonly string[]
}

/**
 * いま動いている MCP の版・組んだ commit・組んだ日時。元のコードが組んだあとに変わっていれば、組み直してつなぎ直す手順を添える。
 * 古い MCP のプロセスが残っていると、新しい直しが効いていないのか、そろっているのかを見分けられないため
 */
/**
 * この MCP のプロセスが動かしているコードの組み（最初に読んだもの）。build-info.json はあとから組み直されて変わるので、
 * ファイルだけを見ると「組み直したのに、つなぎ直していない」古いプロセスを見分けられない
 */
const runningBuilds = new Map<string, Awaited<ReturnType<typeof readBuildInfo>>>()

async function buildOf(options: McpOptions): ReturnType<typeof readBuildInfo> {
  const here = dirname(fileURLToPath(import.meta.url))
  const buildDir = options.buildDir ?? here
  const sourceDirs = options.sourceDirs ?? [resolve(here, '../src'), resolve(here, '../../core/src')]
  const build = await readBuildInfo(buildDir, sourceDirs)
  if (!runningBuilds.has(buildDir)) runningBuilds.set(buildDir, build)
  return build
}

/** 名乗る版（MCP の serverInfo・how_to の 1 行目）。組んだ commit が分かれば「0.0.1+7a08b11」の形で付ける */
async function versionLabel(options: McpOptions): Promise<string> {
  const build = await buildOf(options)
  return build.commit ? `${options.version}+${build.commit}` : options.version
}

async function versionText(options: McpOptions): Promise<ToolResult> {
  const build = await buildOf(options)
  const lines = [`tadori ${options.version}`]
  lines.push(build.commit
    ? t('Built from commit {commit} at {builtAt}', { commit: build.commit, builtAt: build.builtAt })
    : t('The commit it was built from is not known (no build-info.json)'))
  if (build.isStale) lines.push(t('The source changed after this was built. Run pnpm build, then reconnect the MCP (/mcp) to use the new code'))
  // 動いているプロセスが、いまのファイルより前の組みのまま（組み直したあと、つなぎ直していない）
  const runningBuild = runningBuilds.get(options.buildDir ?? dirname(fileURLToPath(import.meta.url)))
  if (runningBuild && runningBuild.builtAt !== build.builtAt) {
    lines.push(t('This MCP process is still running the code built from {running} at {runningAt}. Reconnect the MCP (/mcp) to use {commit}', { running: runningBuild.commit || '?', runningAt: runningBuild.builtAt || '?', commit: build.commit || '?' }))
  }
  return text(lines.join('\n'))
}

/** デスクトップアプリが開く番号（packages/desktop の PREFERRED_PORT と同じ） */
export const DEFAULT_SCREEN_URL = 'http://127.0.0.1:4873'

const MAX_FOUND = 30

/**
 * 人の記録（日付ごとの md）の合った行。場所を置いていない案件では空。
 * 1 行は「日付 場所の名前 ファイル:行 本文」（開いて前後を読めるように、場所と行の番号を付ける）
 */
function humanLogText(result: HumanLogResult, heading: string): string {
  const lines = result.hits.map(h => `- ${h.date} ${h.label} ${h.file}:${h.line} ${h.text}`)
  const parts = [...(lines.length ? [heading, ...lines] : []), ...result.problems.map(p => t('Note: {warning}', { warning: p }))]
  return parts.length ? `\n\n${parts.join('\n')}` : ''
}

const text = (body: string, isError = false): ToolResult => ({ content: [{ type: 'text', text: body }], ...(isError ? { isError } : {}) })

/** 案件のフォルダが無いときの返事 */
const noProject = () => text(t('Start with a project folder (e.g. tadori mcp examples/lend-v12)'), true)

/** 用語集を読み、言葉で絞って Markdown にする */
/** 用語集の見出し（日本語で書いてある）の英語。画面（ui/static/i18n.js）と同じ */
const GLOSSARY_GROUPS_EN: Readonly<Record<string, string>> = { WBS: 'WBS', ルール: 'Rules', 全体: 'General', 台帳: 'Ledger', 案件による: 'Per project', 結果: 'Results', 試験: 'Testing' }

async function glossaryText(path: string, query: string): Promise<string> {
  // 英語なら term_en などの英語の列を使う（空なら日本語のまま）。見出し（group）は日本語で書いてあるので英語に読み替える
  const isEnglish = currentLang() === 'en'
  const entries = parseTsv(await readFile(path, 'utf8')).rows.map(row => (isEnglish ? {
    ...row,
    group: GLOSSARY_GROUPS_EN[row.group ?? ''] ?? row.group,
    term: row.term_en || row.term,
    meaning: row.meaning_en || row.meaning,
    where: row.where_en || row.where,
    example: row.example_en || row.example,
  } : row))
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const shown = entries.filter(e => words.every(w => `${e.term} ${e.meaning} ${e.example}`.toLowerCase().includes(w)))
  if (!shown.length) return t('No term matches "{query}". Leave query empty to get every term.', { query })
  const groups = [...new Set(shown.map(e => e.group ?? ''))]
  return groups.map(group => [
    `## ${group}`,
    ...shown.filter(e => e.group === group).map(e =>
      `${t('- **{term}**: {meaning}', { term: e.term ?? '', meaning: e.meaning ?? '' })}${e.where ? t(' (screen: {where})', { where: e.where }) : ''}${e.example ? t('  e.g. {example}', { example: e.example }) : ''}`),
  ].join('\n')).join('\n\n')
}

/** 案件を読む道具。画面・CLI と同じ判定の核を通す（MCP だけの判定を作らない） */
function buildProjectTools(options: McpOptions): Tool[] {
  const withState = async <T>(use: (loaded: Awaited<ReturnType<typeof loadState>>) => T): Promise<T | ToolResult> => {
    if (!options.projectDir) return noProject()
    return use(await loadState(options.projectDir, options.today ?? localToday()))
  }
  const str = (v: unknown) => (typeof v === 'string' ? v : '')
  return [
    {
      name: 'get_remaining',
      description: t('Return the remaining work per phase (gaps and pending human approvals), days late, and whether work started before the previous phase gate. Same content as the screen\'s "Remaining work until release". No percentages or scores.'),
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      run: async () => withState(({ state }) => text(formatCheck(state))),
    },
    {
      name: 'list_leaks',
      description: t('Return the list of gaps (places where a link or column a rule requires is missing). Pass a phase ID (e.g. dd) as phase to get only the gaps of that phase\'s rules.'),
      inputSchema: { type: 'object', properties: { phase: { type: 'string', description: t('Phase ID (e.g. bd, dd, it). Empty for all') } }, additionalProperties: false },
      run: async args => withState(({ state }) => {
        const phase = str(args.phase)
        const ruleIds = new Set(state.rules.filter(r => !phase || r.phase === phase).map(r => r.id))
        const leaks = state.leaks.filter(l => !phase || ruleIds.has(l.rule))
        // 漏れごとに、担当と、どこをどう直せば消えるかを添える（エージェントが人に伝えやすいように）
        const lines = leaks.map(l => `- ${l.rule}·${l.itemId} ${l.message}${l.fix ? `\n  ${fixText(l.fix, l.owner)}` : ''}`)
        return text(lines.length ? lines.join('\n') : t('No gaps'))
      }),
    },
    {
      name: 'list_rules',
      description: t('Return the rules: the checked rules per phase, and the written agreements (kind note) that are read, not checked. Pass a category ID as group to get only that category (an empty string returns rules without a category). Read the agreements before writing, and follow them.'),
      inputSchema: { type: 'object', properties: {
        group: { type: 'string', description: t('Category ID from .tadori/rule-groups.tsv. Omit for all; an empty string for rules without a category') },
        kind: { type: 'string', description: t('Only this kind (e.g. note). Omit for all') },
      }, additionalProperties: false },
      run: async args => withState(({ state }) => {
        const group = typeof args.group === 'string' ? args.group.trim() : undefined
        const kind = str(args.kind).trim()
        const rules = state.rules.filter(r => (group === undefined || (r.group ?? '') === group) && (!kind || r.kind === kind))
        if (!rules.length) return text(t('No matching rules'))
        const groupName = (id: string | undefined) => {
          const group = id ? state.ruleGroups.find(g => g.id === id) : undefined
          if (!id) return t('No category')
          // ローカルの分類は、その人とエージェントの間だけの約束だと分かるように印を付ける
          return group?.scope === 'local' ? t('{name} · local', { name: group.name }) : group?.name ?? id
        }
        const phaseName = (id: string) => state.phases.find(p => p.id === id)?.name ?? id
        // 節目でミスを見つけた回数（この 30 日）は、よく抜けるルールを先に読めるよう、行の後ろに事実として出す
        const missNote = (id: string) => {
          const misses = state.ruleMisses[id]
          return misses ? t(' (missed {count} times in the last 30 days, last {last})', { count: misses.count, last: misses.last }) : ''
        }
        const lines = rules.map(r => t('- {id} [{group}] {kind}{phase}: {label}', {
          id: r.id, group: groupName(r.group), kind: r.kind, phase: r.phase ? ` · ${phaseName(r.phase)}` : '', label: r.label,
        }) + missNote(r.id))
        return text(lines.join('\n'))
      }),
    },
    {
      name: 'trace',
      description: t('Follow the upstream and downstream links from one ledger row (a finding, a test case, a design section, etc.) and return where they break (✗). Links are judged only by ledger IDs, never by guessing. '
        + 'Only a person can confirm "yes, that was a gap", so show the result to a person and let them judge.'),
      inputSchema: { type: 'object', properties: { id: { type: 'string', description: t('ID of the row to start from (e.g. F-02)') } }, required: ['id'], additionalProperties: false },
      run: async args => withState(async ({ project, state }) => {
        const result = trace(project, str(args.id))
        if (!result) return text(t('{id} is not in the ledger. Search with find_items', { id: str(args.id) }), true)
        // 人の記録でその ID が出てくる行（会議で言われたこと・チャットに貼ったもの）。つながりの判定には使わない
        const logs = humanLogText(await mentionsInHumanLogs(options.projectDir ?? '', result.start.id), t('Human logs that mention {id} (newest first):', { id: result.start.id }))
        return text(`${formatTrace(result, state.origins)}${logs}`)
      }),
    },
    {
      name: 'list_lessons',
      description: t('List failure rows (kind FL by default) with the rules that grew from each (rules whose source is that row), and count the rows that have no rule yet. '
        + 'It only lists; whether a failure needs a rule is for a person to decide. Add one with lesson_add or rule_add with source.'),
      inputSchema: { type: 'object', properties: { kind: { type: 'string', description: t('Kind of ledger row to treat as a failure (default FL, e.g. F for findings)') } }, additionalProperties: false },
      run: async args => withState(({ project }) => {
        const kind = str(args.kind).trim() || FAILURE_KINDS[0] || 'FL'
        const rows = lessonsByFailure(project, [kind])
        if (!rows.length) return text(t('There are no {kind} rows in the ledger', { kind }))
        const without = rows.filter(r => !r.rules.length).length
        const lines = rows.map(r => t('- {id} {title}: {rules}', {
          id: r.item.id, title: r.item.title, rules: r.rules.length ? joinList(r.rules.map(x => x.id), '、') : t('no rule'),
        }))
        return text([t('{count} failure rows ({without} without a rule)', { count: rows.length, without }), ...lines].join('\n'))
      }),
    },
    {
      name: 'before',
      description: t('Before starting a change, list the past findings linked to it: findings (kind F and FL) downstream of the change row or of a row it is directly based on, with the preventive rows (kind R) and rules grown from each. '
        + 'Pass a WBS task, a design section or any ledger ID. It only lists what the ledger links by ID; read them before you start.'),
      inputSchema: { type: 'object', properties: { ids: { type: 'array', items: { type: 'string' }, description: t('IDs of the change (e.g. W-07, DD-3.2)') } }, required: ['ids'], additionalProperties: false },
      run: async args => withState(({ project }) => {
        const ids = beforeIds(args.ids)
        if (!ids.length) return text(t('Give the IDs of the change (e.g. W-07)'), true)
        const result = beforeChange(project, ids)
        if (result.missing.length) return text(t('Not in the ledger: {ids}', { ids: joinList([...result.missing], '、') }), true)
        return text(formatBefore(ids, result))
      }),
    },
    {
      name: 'repeat',
      description: t('List findings that came back: a finding (kind F and FL) whose refs name an earlier finding, its preventive row (kind R) or a rule grown from it, grouped under the first finding with its preventive rows and rules. '
        + 'Only what the ledger links by ID counts; findings from the same place are not guessed to be repeats. Whether the prevention was enough is for a person to decide.'),
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      run: async () => withState(({ project }) => text(formatRepeat(repeatedFindings(project)))),
    },
    {
      name: 'find_items',
      description: t('Search ledger rows by ID or name (separate words with spaces to require all of them). Use it to find an ID to pass to trace. If the project lists folders of dated human logs in .tadori/human-logs.tsv, matching log lines are returned too (date, file:line).'),
      inputSchema: { type: 'object', properties: { query: { type: 'string', description: t('Words to search for (e.g. overdue, TC-07)') } }, required: ['query'], additionalProperties: false },
      run: async args => withState(async ({ state }) => {
        const words = str(args.query).trim().toLowerCase().split(/\s+/).filter(Boolean)
        const found = state.items.filter(i => words.every(w => `${i.id} ${i.title}`.toLowerCase().includes(w)))
        // 人の記録（日付ごとの md）も同じ語で探す。台帳に無い語でも、記録にあれば返す
        const logs = humanLogText(await searchHumanLogs(options.projectDir ?? '', words), t('Human logs (newest first):'))
        if (!found.length) return text(`${t('No row matches "{query}"', { query: str(args.query) })}${logs}`)
        const lines = found.slice(0, MAX_FOUND).map(i => {
          const origin = state.origins[i.id]
          return `${t('- {id} ({kind}) {title}', { id: i.id, kind: state.labels.kinds[i.kind] ?? i.kind, title: i.title })}${origin ? `\n  ${originText(origin)}` : ''}`
        })
        if (found.length > MAX_FOUND) lines.push(t('{count} more. Add words to narrow it down', { count: found.length - MAX_FOUND }))
        return text(`${lines.join('\n')}${logs}`)
      }),
    },
    ...dailyTools(options),
  ]
}

/** 1 日の進行の道具の入力の形（説明はそのときの言語で） */
/** 行を最後に直した時刻（その日なら時刻だけ、別の日なら日付も） */
const updatedNote = (updated: string | undefined, date: string): string =>
  updated ? t(' (updated {time})', { time: updated.startsWith(date) ? updated.slice(11) : updated.replace('T', ' ') }) : ''

/** 行のしるし（ok・open は、つないだ記録の ID も出す。エージェントが記録を引けるように） */
const markNote = (mark: DailyMark | undefined): string => {
  if (!mark) return ''
  const ids = mark.runs.map(r => r.run).join(', ')
  if (mark.mark === 'missing') return t(' (mark: no check record)')
  return mark.mark === 'open' ? t(' (mark: check has open misses, {ids})', { ids }) : t(' (mark: checked, {ids})', { ids })
}

function dailySchemas() {
  const SECTION = { type: 'string', enum: ['today', 'next', 'consult', 'upkeep', 'summary', 'remain', 'lead'], description: t('lead = the day in a word: what the day came to, as one spoken paragraph of about 300 characters (needs who, one per person per day; not a list. For each issue, start with whether it is done or how much is left and whether there are problems, then add only the caution that affects a decision. Shown first on the screen, in the read-aloud text and in the notes) / today = Today / next = Next working day / consult = Questions / upkeep = Ledger upkeep (not work on deliverables) / summary = a short summary per issue to read out (needs issue, one per issue per day: what happened, which phase it is in, whether it finishes today, what comes next) / remain = work left in a test sheet (one line per sheet: the sheet name and the empty No.s in text, "Reason: …" and "Due: …" in text or note, the sheet URL in links; update it every day until the sheet is filled. It is carried to the next day and shown first)') }
  const DATE = { type: 'string', description: t('Date (YYYY-MM-DD). Empty for today') }
  const ENTRY_FIELDS = {
    who: { type: 'string', description: t('Owner (for two or more, "A・B")') },
    text: { type: 'string', description: t('Text (without the number or the trailing WBS. Put places and URLs in the notes)') },
    wbs: { type: 'array', items: { type: 'string' }, description: t('IDs of the related WBS tasks (e.g. W-03)') },
    links: {
      type: 'array', maxItems: 8,
      items: {
        type: 'object',
        properties: {
          label: { type: 'string', description: t('Display name (e.g. QA sheet, MR, design doc 3.2.5)') },
          url: { type: 'string', description: t('An http or https URL') },
          anchor: { type: 'string', description: t('A word in the text. The screen turns that word into the link (not shown at the end of the line). If the word is not in the text, it shows "display name ↗" at the end of the line') },
          nth: { type: 'number', description: t('Which occurrence, when the same word appears more than once (default 1)') },
        },
        required: ['label', 'url'], additionalProperties: false,
      },
      description: t('The places in the source of truth touched by this work. The screen shows "display name ↗" at the end of the line and opens it on click. Not included in the text read aloud; shown in the notes. When editing, pass all of them again'),
    },
    badges: {
      type: 'array', maxItems: 8,
      items: {
        type: 'object',
        properties: {
          text: { type: 'string', description: t('Badge text, up to 40 characters (e.g. late, waiting for review, due 11/12). You decide the value; tadori does not judge it') },
          tone: { type: 'string', enum: ['none', 'wait', 'hole', 'ok'], description: t('Color meaning: none = plain / wait = waiting / hole = needs attention / ok = good (default none)') },
        },
        required: ['text'], additionalProperties: false,
      },
      description: t('Small badges for the line, shown apart from the text on the screen and after the text in the written daily progress. When editing, pass all of them again (an empty array clears them)'),
    },
    highlights: {
      type: 'array', maxItems: 8,
      items: {
        type: 'object',
        properties: {
          kind: { type: 'string', enum: ['key', 'note'], description: t('key = the point to say when reading out (shown with a marker) / note = a caution (shown underlined). Default key') },
          anchor: { type: 'string', description: t('A word or phrase in the text, exactly as written (up to 80 characters). The text itself is not changed') },
          nth: { type: 'number', description: t('Which occurrence, when the same word appears more than once (default 1)') },
        },
        required: ['anchor'], additionalProperties: false,
      },
      description: t('Marks on words in the text so people can pick out the point of a long line: key = the point (marker), note = a caution (underline). Keep them few (one or two per line). The copied text stays plain. When editing, pass all of them again (an empty array clears them). Marks people drew on the screen (by: person in daily) are kept; they go only when the word leaves the text, and the reply says so'),
    },
    checks: {
      type: 'array', maxItems: 8, items: { type: 'string' },
      description: t('Checkpoint record IDs (the record ID that checkpoint_record returns) for the checks done on this work. They become the line\'s mark, showing the work was checked by the rules. When editing, pass all of them again (an empty array clears them)'),
    },
    thread: { type: 'string', description: t('For a waiting line: the URL of the chat post you are waiting for an answer on (Slack, Discord, Google Chat, Teams, Chatwork or Mattermost). Only the URL is kept, not the text. The screen shows it as a link, and the notes and nudge name the chat. An empty string removes it when editing') },
    issue: { type: 'string', description: t('Issue ID (a ledger row)') },
    note: { type: 'string', description: t('A short remark to add to the notes (read when asked)') },
    tag: { type: 'string', enum: ['', 'done', 'doing', 'plan', 'wait', 'upkeep', 'checked'], description: t('Line tag: done = finished / doing = in progress / plan = planned / wait = waiting for a reply or review / upkeep = ledger upkeep / checked = checked (empty for no tag)') },
  }
  return { SECTION, DATE, ENTRY_FIELDS }
}

/** 1 日の進行の道具：読む・作る・足す・直す・消す。人の承認には関わらない（1 日の進行は人とエージェントが書く記録） */
/** 予定の並びの 1 行（エージェントが読む形） */
const KIND_WORDS: Readonly<Record<DayRow['kind'], string>> = { work: 'Work', meeting: 'Meeting', break: 'Break', other: 'Other' }

/** 予定の並びの 1 行（エージェントが読む形）。その日の予定には [ID]、定例には（定例）を付ける */
function timelineLine(row: DayRow): string {
  const span = `${row.start}${row.end ? `–${row.end}` : ''}`
  const head = row.source === 'day' ? `[${row.id}]` : t('(regular)')
  const written = row.issue ? (row.written?.length ? t(' · lines for {issue} written at {times}', { issue: row.issue, times: row.written.join(', ') }) : t(' · no line for {issue} that day', { issue: row.issue })) : ''
  const extra = [row.who, row.where, row.note].filter(Boolean).map(v => ` · ${v}`).join('')
  return `- ${head} ${span} ${t(KIND_WORDS[row.kind])} ${row.title}${extra}${written}`
}

function dailyTools(options: McpOptions): Tool[] {
  const str = (v: unknown) => (typeof v === 'string' ? v : '')
  const { SECTION, DATE, ENTRY_FIELDS } = dailySchemas()
  /** 案件・日付を確かめてから、本体を動かす。入力の誤りは isError で返す */
  const withDay = async (args: Record<string, unknown>, work: (dir: string, date: string) => Promise<ToolResult>): Promise<ToolResult> => {
    if (!options.projectDir) return noProject()
    const date = str(args.date).trim() || (options.today ?? localToday())
    if (!isDay(date)) return text(t('Give date as YYYY-MM-DD'), true)
    try {
      return await work(options.projectDir, date)
    } catch (error: unknown) {
      if (error instanceof DailyInputError) return text(error.message, true)
      throw error
    }
  }
  /** 予定の項目（event_add・event_update） */
  const EVENT_FIELDS = {
    start: { type: 'string', description: t('Start time (HH:MM, 24-hour)') },
    end: { type: 'string', description: t('End time (HH:MM). Optional') },
    title: { type: 'string', description: t('What to do') },
    kind: { type: 'string', enum: ['work', 'meeting', 'break', 'other'], description: t('work (default), meeting, break or other. The screen shows each kind in its own color') },
    issue: { type: 'string', description: t('Issue ID. The screen shows the times lines for that issue were written that day') },
    who: { type: 'string', description: t('Owner. Empty for everyone') },
    where: { type: 'string', description: t('Place, URL or a note') },
    note: { type: 'string', description: t('A short note') },
    remind: { type: 'integer', minimum: 0, maximum: 1440, description: t('Minutes before the start to remind (0 for none). Empty for the setting on the screen') },
  }
  const withoutDate = (args: Record<string, unknown>) => Object.fromEntries(Object.entries(args).filter(([key]) => key !== 'date'))
  const withWarnings = (head: string, warnings: readonly string[]) => text([head, ...warnings.map(w => t('Note: {warning}', { warning: w }))].join('\n'))
  return [
    {
      name: 'daily',
      description: t('Return a person\'s "daily progress" (Today, Next working day, Questions, Notes) and the list of lines (with [ID]). Pass an owner as who to get only that person\'s lines. '
        + 'It combines a draft built from the inputs (WBS status changes, ledger diffs, check records) with lines that people or agents edited. '
        + 'To edit the text or write a question, use daily_update / daily_add.'),
      inputSchema: { type: 'object', properties: { who: { type: 'string', description: t('Owner. Empty for everyone') }, date: DATE, read: { type: 'boolean', description: t('true for the text to read out: an issue with a summary shows the summary instead of its detailed lines for Today') } }, additionalProperties: false },
      run: async args => withDay(args, async (dir, date) => {
        const daily = await loadDaily(dir, date, str(args.who).trim() || undefined, { read: args.read === true, readers: replyReaders() })
        const stale = new Set(daily.stale.ids)
        const marks = new Map(daily.marks.map(m => [m.id, m]))
        const rows = daily.entries.map(e => `- [${e.id}] ${e.section} · ${e.who || t('no owner')} · ${e.text}${e.origin === 'auto' ? '' : e.origin === 'manual' ? t(' (added line)') : t(' (edited line)')}${updatedNote(e.updated, daily.date)}${stale.has(e.id) ? t(' (stale wait)') : ''}${markNote(marks.get(e.id))}`)
        const where = daily.saved ? t('saved in the file') : t('a draft not saved yet; save it with daily_generate')
        // 古いままの待ちの行は、会の前に直せるよう最後に件数と ID を出す
        const warn = stale.size ? `\n\n${t('{n} waiting lines have not been edited for {hours} hours or more: {ids}. Update them before the meeting.', { n: stale.size, hours: daily.stale.hours, ids: daily.stale.ids.join(', ') })}` : ''
        // しるしを求める行なのに記録をつないでいない行も、件数と ID を出す（つなぐのはエージェントか人）
        const missing = daily.marks.filter(m => m.mark === 'missing').map(m => m.id)
        const missingWarn = missing.length ? `\n\n${t('{n} lines have no check record linked: {ids}. Record the checkpoint and pass its record ID as checks with daily_update.', { n: missing.length, ids: missing.join(', ') })}` : ''
        // 待ちのスレッドの返事の有無（返事が来ていれば、行を直すのはエージェントか人）
        const replies = replyLines(Object.entries(daily.replies).map(([id, reply]) => ({ id, service: daily.threads[id] ?? '', reply })))
        const replyWarn = replies.length ? `\n\n${replies.join('\n')}` : ''
        // 残りの行で足りないもの（理由・見込み・今日の更新・シートのリンク）。直すのはエージェントか人
        const remainWarn = daily.remaining.length ? `\n\n${t('{n} remaining lines are missing something: {list}. Fix them with daily_update.', { n: daily.remaining.length, list: daily.remaining.map(m => `${m.id}${remainingText(m.problems)}`).join(', ') })}` : ''
        const plan = daily.timeline.length ? `\n\n${t('Plan for the day (plan items with [ID], meetings from the calendar):')}\n${daily.timeline.map(timelineLine).join('\n')}` : ''
        return text(`${t('{text}\n\nLines ({where}):\n{rows}', { text: daily.text, where, rows: rows.join('\n') })}${plan}${warn}${missingWarn}${replyWarn}${remainWarn}`)
      }),
    },
    {
      name: 'daily_generate',
      description: t('Build a draft from the inputs, save it to the per-day file (.tadori/daily/YYYY-MM-DD.tsv) and commit. Rebuilding never overwrites edited, added or removed lines.'),
      inputSchema: { type: 'object', properties: { date: DATE }, additionalProperties: false },
      run: async args => withDay(args, async (dir, date) => text(t('Saved the draft for {date}. {commit}', { date, commit: committed(await generateDaily(dir, date)) }))),
    },
    {
      name: 'daily_add',
      description: t('Add a line to daily progress (a question, or work that does not show up in the inputs). Added lines stay when the draft is rebuilt.'),
      inputSchema: { type: 'object', properties: { date: DATE, section: SECTION, ...ENTRY_FIELDS }, required: ['section', 'text'], additionalProperties: false },
      run: async args => withDay(args, async (dir, date) => {
        const { entry, commit, warnings } = await addDaily(dir, date, args)
        return withWarnings(t('Added [{id}]. {commit}', { id: entry.id, commit: committed(commit) }), warnings)
      }),
    },
    {
      name: 'daily_update',
      description: t('Edit a daily progress line (id is the [ID] from daily). Only the fields you pass change. Passing an empty string (an empty array for links, badges and wbs) clears that field (the text cannot be cleared; use daily_remove to delete the line). An automatic line becomes an "edited line" and is not overwritten when the draft is rebuilt.'),
      inputSchema: { type: 'object', properties: { date: DATE, id: { type: 'string' }, section: SECTION, ...ENTRY_FIELDS }, required: ['id'], additionalProperties: false },
      run: async args => withDay(args, async (dir, date) => {
        const { entry, commit, warnings } = await updateDaily(dir, date, str(args.id), args)
        return withWarnings(t('Edited [{id}]. {commit}', { id: entry.id, commit: committed(commit) }), warnings)
      }),
    },
    {
      name: 'daily_remove',
      description: t('Remove a daily progress line (id is the [ID] from daily). An automatic line does not come back when the draft is rebuilt.'),
      inputSchema: { type: 'object', properties: { date: DATE, id: { type: 'string' } }, required: ['id'], additionalProperties: false },
      run: async args => withDay(args, async (dir, date) => text(t('Removed [{id}]. {commit}', { id: str(args.id), commit: committed((await removeDaily(dir, date, str(args.id))).commit) }))),
    },
    {
      name: 'daily_plan',
      description: t('Set the plan for the day: the order to work in, with times, written in the morning (e.g. 09:00 read the test results → 10:30 fix the screen layout). It replaces the whole plan for that day; pass an empty items to clear it. Meetings come from the meeting calendar (meeting_set) and are shown in the same list, so do not add them here. tadori only shows the plan next to the lines written that day; it does not decide whether an item is done'),
      inputSchema: {
        type: 'object',
        properties: {
          date: DATE,
          items: {
            type: 'array', maxItems: 40,
            items: {
              type: 'object',
              properties: {
                time: { type: 'string', description: t('Start time (HH:MM, 24-hour)') },
                end: { type: 'string', description: t('End time (HH:MM). Optional') },
                text: { type: 'string', description: t('What to do') },
                issue: { type: 'string', description: t('Issue ID. The screen shows the times lines for that issue were written that day') },
                who: { type: 'string', description: t('Owner. Empty for everyone') },
                kind: { type: 'string', enum: ['work', 'break', 'other'], description: t('work (default), break or other. Put meetings in with meeting_set or event_add') },
                where: { type: 'string', description: t('Place, URL or a note') },
              },
              required: ['time', 'text'], additionalProperties: false,
            },
          },
        },
        required: ['items'], additionalProperties: false,
      },
      run: async args => withDay(args, async (dir, date) => {
        const { plan, commit } = await setPlan(dir, date, args)
        return text(t('Set the plan for {date} ({n} items). {commit}', { date, n: plan.length, commit: committed(commit) }))
      }),
    },
    {
      name: 'meetings',
      description: t('Return the meetings on a day and every regular event in the calendar (.tadori/calendar/recurring.yaml): regular meetings by day of the week, and one-off meetings or days off by date'),
      inputSchema: { type: 'object', properties: { date: DATE }, additionalProperties: false },
      run: async args => withDay(args, async (dir, date) => text(await meetingsText(dir, date))),
    },
    {
      name: 'meeting_set',
      description: t('Add a meeting to the calendar, or replace the one with the same name and the same days (or date). A regular meeting has days (mon, tue-fri, weekdays…); a one-off meeting has date. A date row with no time means that regular meeting does not happen that day (a holiday or a cancellation)'),
      inputSchema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: t('Meeting name (e.g. morning stand-up)') },
          days: { type: 'string', description: t('Days of the week for a regular meeting (mon, tue-fri, weekdays). Not with date') },
          date: { type: 'string', description: t('Date of a one-off meeting or day off (YYYY-MM-DD). Not with days') },
          time: { type: 'string', description: t('Start time (HH:MM). Required for days; empty with date means no meeting that day') },
          end: { type: 'string', description: t('End time (HH:MM). Optional') },
          where: { type: 'string', description: t('Place or meeting URL') },
          note: { type: 'string', description: t('A short note') },
          remind: { type: 'integer', minimum: 0, maximum: 1440, description: t('Minutes before the start to remind (0 for none). Empty for the setting on the screen') },
        },
        required: ['name'], additionalProperties: false,
      },
      run: async args => {
        if (!options.projectDir) return noProject()
        try {
          const { title, when, commit } = await setMeeting(options.projectDir, args)
          return text(t('Set meeting {name} ({when}). {commit}', { name: title, when, commit: committed(commit) }))
        } catch (error: unknown) {
          if (error instanceof DailyInputError) return text(error.message, true)
          throw error
        }
      },
    },
    {
      name: 'meeting_remove',
      description: t('Remove one meeting row from the calendar (the same name and the same days or date as when it was set)'),
      inputSchema: { type: 'object', properties: { name: { type: 'string' }, days: { type: 'string' }, date: { type: 'string' } }, required: ['name'], additionalProperties: false },
      run: async args => {
        if (!options.projectDir) return noProject()
        try {
          const { commit } = await removeMeeting(options.projectDir, args)
          return text(t('Removed meeting {name}. {commit}', { name: String(args.name), commit: committed(commit) }))
        } catch (error: unknown) {
          if (error instanceof DailyInputError) return text(error.message, true)
          throw error
        }
      },
    },
    {
      name: 'calendar',
      description: t('Return the calendar for a range of days (up to 42): for each day, the regular events and that day\'s events in time order (day events with [ID]). Use it to see a week or a month'),
      inputSchema: { type: 'object', properties: { from: { type: 'string', description: t('First day (YYYY-MM-DD). Empty for today') }, to: { type: 'string', description: t('Last day (YYYY-MM-DD). Empty for 6 days after from') }, who: { type: 'string', description: t('Owner. Empty for everyone') } }, additionalProperties: false },
      run: async args => {
        if (!options.projectDir) return noProject()
        const from = str(args.from).trim() || (options.today ?? localToday())
        const fallbackTo = isDay(from) ? new Date(Date.parse(`${from}T00:00:00Z`) + 6 * 86_400_000).toISOString().slice(0, 10) : from
        try {
          const range = await calendarRange(options.projectDir, from, str(args.to).trim() || fallbackTo, str(args.who).trim() || undefined)
          const days = Object.entries(range.days).map(([date, rows]) => `${date}\n${rows.length ? rows.map(timelineLine).join('\n') : t('- nothing')}`)
          return text(days.join('\n\n'))
        } catch (error: unknown) {
          if (error instanceof DailyInputError) return text(error.message, true)
          throw error
        }
      },
    },
    {
      name: 'event_add',
      description: t('Add one event to a day in the calendar (.tadori/calendar/YYYY/MM/DD.yaml): work, a one-off meeting, a break or something else. Returns its [ID]'),
      inputSchema: { type: 'object', properties: { date: DATE, ...EVENT_FIELDS }, required: ['start', 'title'], additionalProperties: false },
      run: async args => withDay(args, async (dir, date) => {
        const { event, commit } = await addEvent(dir, date, withoutDate(args))
        return text(t('Added [{id}] {title} on {date}. {commit}', { id: event.id, title: event.title, date, commit: committed(commit) }))
      }),
    },
    {
      name: 'event_update',
      description: t('Edit one event of a day (id is the [ID] from daily or calendar). Only the fields you pass change; an empty string clears an optional field'),
      inputSchema: { type: 'object', properties: { date: DATE, id: { type: 'string' }, ...EVENT_FIELDS }, required: ['id'], additionalProperties: false },
      run: async args => withDay(args, async (dir, date) => {
        const { id, ...rest } = withoutDate(args)
        const { event, commit } = await updateEvent(dir, date, str(id), rest)
        return text(t('Edited [{id}] {title} on {date}. {commit}', { id: event.id, title: event.title, date, commit: committed(commit) }))
      }),
    },
    {
      name: 'event_remove',
      description: t('Remove one event of a day (id is the [ID] from daily or calendar). To skip a regular meeting on one day, use meeting_set with date and no time'),
      inputSchema: { type: 'object', properties: { date: DATE, id: { type: 'string' } }, required: ['id'], additionalProperties: false },
      run: async args => withDay(args, async (dir, date) => text(t('Removed [{id}] on {date}. {commit}', { id: str(args.id), date, commit: committed((await removeEvent(dir, date, str(args.id))).commit) }))),
    },
  ]
}

async function howToText(options: McpOptions, topic: string): Promise<ToolResult> {
  const path = options.guidePath
  if (!path) return text(t('The how-to document was not found (no guidePath was given)'), true)
  const result = await howTo(path, topic, options.projectDir)
  // 話題の一覧の 1 行目に版を出す（席が道具の一覧を始めのまま持っていて version が見えなくても、どの版か分かるように）
  if (!topic && !result.isError) return text(`tadori ${await versionLabel(options)}\n\n${result.text}`)
  return text(result.text, result.isError)
}

/** 押した・移ったあと、画面が描き終わるのを待ってから見た目を取る */
const AFTER_ACTION_MS = 1200

/** 画面の今の見た目（文字）を取り、エージェントが読む形にする */
async function captureScreen(screenUrl: string, area: string, image = false): Promise<ToolResult> {
  let res: Response
  try {
    res = await fetch(`${screenUrl}/api/capture`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-tadori': '1', 'x-tadori-lang': currentLangHeader() },
      body: JSON.stringify({ area, image }),
    })
  } catch {
    return text(t('tadori is not running ({url}). Open the desktop app or start it with tadori serve', { url: screenUrl }), true)
  }
  const body = await res.json().catch(() => ({})) as { error?: string; version?: string; capture?: Record<string, unknown> }
  if (!res.ok || !body.capture) return text(body.error ?? t('Could not reach the screen ({status})', { status: res.status }), true)
  const c = body.capture
  const list = (v: unknown) => (Array.isArray(v) ? v.join(' / ') : '')
  const described = text([
    `${t('The screen the person has open now:')} (tadori ${String(body.version ?? '')})`,
    `- hash: ${String(c.hash ?? '')}  ${t('heading')}: ${String(c.heading ?? '')}  (${String(c.width ?? '')}×${String(c.height ?? '')})`,
    `- ${t('pressed or current')}: ${list(c.pressed)}`,
    `- ${t('selected')}: ${list(c.selects)}`,
    ...(c.area ? [`- ${t('area')}: ${String(c.area)}${c.found ? '' : ` (${t('not found; showing nothing')})`}`] : []),
    ...(typeof c.imagePath === 'string' ? [`- ${t('image')}: ${c.imagePath}`] : []),
    ...(typeof c.imageError === 'string' ? [`- ${t('image')}: ${t('could not take it ({error})', { error: c.imageError })}`] : []),
    '',
    String(c.text ?? ''),
  ].join('\n'))
  if (typeof c.imagePath !== 'string') return described
  // 画像も MCP の画像として返す（エージェントがそのまま見られるように）。読めなければ場所だけ
  const data = await readFile(c.imagePath).then(buffer => buffer.toString('base64'), () => '')
  return data ? { content: [...described.content, { type: 'image', data, mimeType: 'image/png' }] } : described
}

/** 画面の中の専用カーソルへ指示を送る（人のマウスは使わない）。中身の検査はサーバーが行う。capture なら見た目を返す */
async function sendToScreen(screenUrl: string, input: Record<string, unknown>): Promise<ToolResult> {
  const { capture, area, image, ...args } = input
  const areaText = typeof area === 'string' ? area : ''
  const withImage = image === true
  if (args.action === 'capture') return captureScreen(screenUrl, areaText, withImage)
  const sent = await deliverToScreen(screenUrl, args)
  if (sent.isError || capture !== true) return sent
  await new Promise(resolve => setTimeout(resolve, AFTER_ACTION_MS))
  const seen = await captureScreen(screenUrl, areaText, withImage)
  const body = (result: ToolResult) => result.content.flatMap(c => (c.type === 'text' ? [c.text] : [])).join('\n')
  const images = seen.content.filter(c => c.type === 'image')
  return { content: [{ type: 'text', text: `${body(sent)}\n\n${body(seen)}` }, ...images], ...(seen.isError ? { isError: true } : {}) }
}

async function deliverToScreen(screenUrl: string, args: Record<string, unknown>): Promise<ToolResult> {
  let res: Response
  try {
    res = await fetch(`${screenUrl}/api/agent`, {
      method: 'POST',
      // 画面の server にも、いまの言語で誤りを返してもらう
      headers: { 'content-type': 'application/json', 'x-tadori': '1', 'x-tadori-lang': currentLangHeader() },
      body: JSON.stringify(args),
    })
  } catch {
    return text(t('tadori is not running ({url}). Open the desktop app or start it with tadori serve', { url: screenUrl }), true)
  }
  const body = await res.json().catch(() => ({})) as { error?: string; screens?: number }
  if (!res.ok) return text(body.error ?? t('Could not reach the screen ({status})', { status: res.status }), true)
  return text(t('Delivered to {count} screen(s). The dedicated cursor moves on the person\'s screen', { count: body.screens ?? 1 }))
}

/** いまの言語（server へ渡す） */
const currentLangHeader = (): string => currentLang()

function buildTools(options: McpOptions): Tool[] {
  const str = (v: unknown) => (typeof v === 'string' ? v : '')
  // 書く道具は、open_project で替えた案件を読むので、同じ入れ物（options）を渡す
  return [...buildProjectTools(options), ...writeTools(options as WriteContext), ...checkpointTools(options), ...docTools(options), ...wikiTools(options), {
    name: 'how_to',
    description: t('Return how to use tadori (getting started, writing the ledger and rules, checking, guiding a person on the screen, what agents must follow). '
      + 'Leave topic empty for the list of topics. When you first use tadori, read start and agent-rules.'),
    inputSchema: {
      type: 'object',
      properties: { topic: { type: 'string', description: t('Topic (start, ledger, rules, check, daily, wiki, write, screen, links, sources, agent-rules). Empty for the list') } },
      additionalProperties: false,
    },
    run: async args => howToText(options, str(args.topic).trim()),
  }, {
    name: 'version',
    description: t('Return the version of this tadori MCP, the commit it was built from and when, and whether it needs rebuilding. Use it to tell whether a fix is in the MCP you are talking to.'),
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    run: async () => versionText(options),
  }, {
    name: 'screen',
    description: t('Show things to a person by operating the tadori screen they have open with a dedicated on-screen cursor (the person\'s mouse is not used). '
      + 'action is point, click, type (into a field), go (move to another view), say (a short remark), filter (filter the screen by person: a name in value, empty for everyone) or capture (return what the screen shows now as text: the view, pressed toggles, selected values and the text; nothing changes). See how_to screen. '
      + 'You can only press what a person could press on the screen. Windows dialogs cannot be operated, so ask the person.'),
    inputSchema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['point', 'click', 'type', 'go', 'say', 'filter', 'capture'] },
        area: { type: 'string', description: t('For capture: return only this part of the screen (a CSS selector, or words in a heading such as Daily progress). Empty for the whole view') },
        capture: { type: 'boolean', description: t('After point, click, type, go or filter, wait for the screen and return what it shows (same as capture)') },
        image: { type: 'boolean', description: t('With capture: also return a PNG picture of the same part of the screen (to check how it looks: markers, underlines, broken lines, spacing). The file location is in the text') },
        target: { type: 'string', description: t('Text or button name shown on the screen (e.g. Rulesets, File, Search)') },
        value: { type: 'string', description: t('Text to type for type. For filter, a person\'s name (empty for everyone)') },
        hash: { type: 'string', description: t('Where go moves to (e.g. #rules, #trace-F-02)') },
        message: { type: 'string', description: t('A short remark to show the person (shown on a yellow note)') },
        seconds: { type: 'number', minimum: 1, maximum: 60, description: t('How many seconds to keep the remark on the screen (1–60). Leave it out and the screen decides from the length (at least 5 seconds, longer for long remarks)') },
      },
      required: ['action'],
      additionalProperties: false,
    },
    run: async args => sendToScreen(options.screenUrl ?? DEFAULT_SCREEN_URL, args),
  }, {
    name: 'glossary',
    description: t('Return the meaning of the words used on the tadori screen and in its documents (phase, phase gate, remaining work, task, gap, pending approval, link, etc.) and where they appear on the screen. '
      + 'Use these words when you explain the screen to a person. Leave query empty to get every term.'),
    inputSchema: {
      type: 'object',
      properties: { query: { type: 'string', description: t('Words to search for (separate with spaces to require all). e.g. gap, task late') } },
      additionalProperties: false,
    },
    run: async args => text(await glossaryText(options.glossaryPath, typeof args.query === 'string' ? args.query : '')),
  }, {
    name: 'server_errors',
    description: t('Return, newest first, the errors raised inside tadori serve behind the screen (the ones the screen showed as "Something went wrong inside the server"). '
      + 'Only the time, API, error type and message, and where it failed (the top lines of the call stack) are kept; request bodies are not. Show the result to a person before fixing anything.'),
    inputSchema: { type: 'object', properties: { limit: { type: 'number', description: t('How many (default 10, max 50)') } }, additionalProperties: false },
    run: async args => {
      const dir = options.logDir ?? defaultLogDir()
      const limit = Math.min(MAX_ERRORS, Math.max(1, typeof args.limit === 'number' ? Math.floor(args.limit) : DEFAULT_ERRORS))
      const errors = await readServerErrors(dir, limit)
      if (!errors.length) return text(t('No server errors recorded (log location: {dir})', { dir }))
      const lines = errors.map(e => [t('- {at} {method} {path} (project: {project})', { at: e.at, method: e.method, path: e.path, project: e.project }), `  ${e.name}: ${e.message}`, ...e.stack.map(s => `    ${s}`)].join('\n'))
      return text([t('{count} server errors (newest first, log location: {dir})', { count: errors.length, dir }), ...lines].join('\n'))
    },
  }]
}

const DEFAULT_ERRORS = 10
const MAX_ERRORS = 50

/** 1 つのメッセージに返事を作る。通知（id が無いもの）には null を返す */
export function createMcpHandler(options: McpOptions): (message: JsonRpcMessage) => Promise<JsonRpcResponse | null> {
  // 開く案件は open_project で替わるので、呼び出し元の options は変えずに写しを持つ
  const context: { -readonly [K in keyof McpOptions]: McpOptions[K] } = { ...options }
  return async message => {
    if (message.id === undefined) return null
    const id = message.id
    const ok = (result: unknown): JsonRpcResponse => ({ jsonrpc: '2.0', id, result })
    // 道具の説明と返事の言葉は、このメッセージを受けたときの言語にする（組み立ては軽い）
    const tools = buildTools(context)
    switch (message.method) {
      case 'initialize': {
        const requested = (message.params as { protocolVersion?: unknown } | undefined)?.protocolVersion
        return ok({
          protocolVersion: typeof requested === 'string' ? requested : PROTOCOL_VERSION,
          capabilities: { tools: {} },
          serverInfo: { name: 'tadori', version: await versionLabel(context) },
        })
      }
      case 'ping':
        return ok({})
      case 'tools/list':
        return ok({ tools: tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) })
      case 'tools/call': {
        const params = (message.params ?? {}) as { name?: unknown; arguments?: unknown }
        const tool = tools.find(each => each.name === params.name)
        if (!tool) return ok(text(t('Unknown tool: {name}', { name: String(params.name) }), true))
        try {
          const args = params.arguments && typeof params.arguments === 'object' ? params.arguments as Record<string, unknown> : {}
          return ok(await tool.run(args))
        } catch (error: unknown) {
          // 道具の中の失敗は、エージェントが読めるように結果として返す
          return ok(text(t('{tool} failed: {reason}', { tool: tool.name, reason: error instanceof Error ? error.message : String(error) }), true))
        }
      }
      default:
        return { jsonrpc: '2.0', id, error: { code: -32601, message: t('Unknown method: {method}', { method: String(message.method) }) } }
    }
  }
}

/** 標準入出力で MCP の口を開く。標準出力は MCP の返事だけに使う（ほかの表示は標準エラーへ） */
export function serveMcp(options: McpOptions): void {
  // 立ち上げた時点の組みを覚える（あとで組み直されても、このプロセスはこの組みのコードで動くため）
  void buildOf(options).catch(() => undefined)
  const handle = createMcpHandler(options)
  const lines = createInterface({ input: process.stdin })
  lines.on('line', line => {
    if (!line.trim()) return
    let message: JsonRpcMessage
    try {
      message = JSON.parse(line) as JsonRpcMessage
    } catch {
      process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', id: null, error: { code: -32700, message: t('Could not read it as JSON') } })}\n`)
      return
    }
    handle(message)
      .then(response => { if (response) process.stdout.write(`${JSON.stringify(response)}\n`) })
      .catch((error: unknown) => process.stderr.write(`tadori mcp: ${error instanceof Error ? error.stack : String(error)}\n`))
  })
}
