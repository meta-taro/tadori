#!/usr/bin/env node
import { parseArgs } from 'node:util'
import { basename, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import './i18n.js'
import { appendChecks, beforeChange, initProject, repeatedFindings, joinList, langOf, ProjectLoadError, setLang, t, trace, type CheckRecord } from '@tadori/core'
import { formatCheck, formatTrace } from './format.js'
import { loadState, localToday } from './state.js'
import { startServer } from './server.js'
import { CLI_VERSION } from './version.js'
import { DEFAULT_SCREEN_URL, serveMcp } from './mcp.js'
import { howTo } from './guide.js'
import { runCheck } from './check-log.js'
import { checklistText, checkpointListText, verifyCheckpoint } from './checkpoint.js'
import { hookJson, nudge } from './nudge.js'
import { meetingsOf, meetingsText } from './day-plan.js'
import { readLastReported, reportText, writeLastReported } from './report.js'
import { commandOfHookInput, stageHookJson, stageText } from './stage.js'
import { briefText } from './brief.js'
import { isDay, loadDaily } from './daily.js'
import { parentPidFromEnv, watchParent } from './parent-watch.js'
import { projectsText, readRecentProjects } from './projects.js'
import { beforeIds, formatBefore, formatRepeat } from './before.js'
import { importRecords } from './import.js'

const DEFAULT_PORT = 4870
/** 使い方（いまの言語で。日本語の文は i18n-ja.ts） */
const usage = (): string => t(`Usage:
  tadori init [project folder] [--name project name]
  tadori check [project folder] [--log --who name --why reason] [--today YYYY-MM-DD]
  tadori why <ID> [project folder]
  tadori before <ID>[,<ID>...] [project folder]
  tadori repeat [project folder]
  tadori import <CSV or TSV> --kind <kind> --title <column> [--id <column>] [--refs <column>] [--prefix <ID head>] [--write] [project folder]
  tadori projects [project folder...] [--today YYYY-MM-DD]
  tadori serve [project folder] [--port {port}] [--today YYYY-MM-DD]
  tadori daily [project folder] [--who owner] [--date YYYY-MM-DD]
  tadori meetings [project folder] [--date YYYY-MM-DD] [--json]
  tadori checkpoint [project folder] [--at checkpoint] [--target ID] [--repo path]
  tadori checkpoint verify [project folder] --at checkpoint [--target ID] [--repo path]
  tadori nudge [project folder] [--at checkpoint] [--target ID] [--since HH:MM] [--stale-waits] [--hook event]
  tadori report [project folder] [--screen URL] [--hook Stop]
  tadori stage [project folder] [--command "typed command"] [--hook PostToolUse]
  tadori brief [project folder] [--days N] [--at checkpoint] [--hook SessionStart]
  tadori how-to [topic]
  tadori mcp [project folder] [--screen http://127.0.0.1:4873]

  init   Put the minimum settings (.tadori/) and ledger (ledger/) into a project folder to try. Existing files are not changed
  check  Show the gaps and pending approvals per phase. Exit code 1 if there are gaps (works in CI too)
         With --log, add the results to the check records (.tadori/checks.tsv) as 5W1H
  why    Follow links up and down from one row and show where they break
  before Before starting a change, list the past findings linked to it, with their preventive rows and rules
  repeat Findings that came back (refs name an earlier finding, its preventive row or its rule), under the first finding
  import Turn records exported from another ledger (review notes, finding memos, issue tickets) into ledger rows: ID, kind, title, the place and line of the record, and refs. Other columns are not copied.
         Without --write it only shows the rows. Rows whose refs are not in the ledger, and IDs already in it, are skipped
  projects  For each project, show gaps, pending approvals, late tasks and tasks due today (no totals or ranking). Without folders, the desktop app's recent projects
  serve  Start the screen on this machine (127.0.0.1)
  daily  Daily progress per person (Today, Next working day, Questions, Notes). --who filters by owner
  meetings  The meetings on a day from the calendar (.tadori/calendar/). --json prints them for a timer that reminds before a meeting
  checkpoint  Show the checkpoints, or the check items at one checkpoint (--at). verify exits with 1 if the last record does not cover every applicable rule
              (call it from git pre-commit with --at before-commit, or from an agent hook before posting)
              --repo checks the staged change of another repository (absolute path) at before-commit. The target is <folder name>@<git write-tree>
  nudge  Tell an agent that it passed a checkpoint without a record (call it from agent hooks or on a timer). Without --at, today's records
         --since counts only records from that time on (for a checkpoint that comes more than once a day). --stale-waits also looks at stale waiting lines in today's daily progress. --hook prints JSON that Claude Code hooks read as is
  brief  The morning summary: tasks past or near their end date, what is left per issue, the WBS columns named in brief_columns of project.tsv, and the steps at --at (such as known pitfalls)
  stage  When a typed command matches the enter pattern of a stage (enter column of .tadori/checkpoints.tsv), give the steps of that stage in order (the rules at that stage). --hook reads the command from the hook input
  report Tell the person, from tadori itself, the checkpoint records written since the last report: counts per signal and where to look on the screen. --hook Stop prints it to the person's screen, not to the agent
  how-to Show how to use tadori (same content as MCP how_to). Topics: start, ledger, rules, check, daily, write, screen, links, sources, agent-rules
  mcp    Open the MCP server on standard input/output (how-to, glossary, remaining work, gaps, links, ledger search, the dedicated screen cursor)
         --screen is where the screen operated by the dedicated cursor lives (default: the desktop app at http://127.0.0.1:4873)

  --lang en|ja  Language of messages (default: TADORI_LANG, then the OS language)`, { port: DEFAULT_PORT })

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    port: { type: 'string' },
    today: { type: 'string' },
    log: { type: 'boolean' },
    json: { type: 'boolean' },
    who: { type: 'string' },
    why: { type: 'string' },
    name: { type: 'string' },
    screen: { type: 'string' },
    date: { type: 'string' },
    lang: { type: 'string' },
    at: { type: 'string' },
    target: { type: 'string' },
    repo: { type: 'string' },
    command: { type: 'string' },
    days: { type: 'string' },
    'stale-waits': { type: 'boolean' },
    hook: { type: 'string' },
    since: { type: 'string' },
    kind: { type: 'string' },
    title: { type: 'string' },
    id: { type: 'string' },
    refs: { type: 'string' },
    prefix: { type: 'string' },
    write: { type: 'boolean' },
    help: { type: 'boolean', short: 'h' },
  },
})

// 言葉の言語：--lang → TADORI_LANG → OS の言語（core の detectLang）。--lang はほかの検査より先に効かせる
if (values.lang !== undefined) {
  const lang = langOf(values.lang)
  if (!lang) fail(t('--lang must be en or ja: {value}', { value: values.lang }))
  setLang(lang)
}

const [command, ...rest] = positionals
const today = values.today ?? localToday()
if (!/^\d{4}-\d{2}-\d{2}$/.test(today)) fail(t('Write --today as YYYY-MM-DD: {value}', { value: today }))

function fail(message: string): never {
  process.stderr.write(`${message}\n`)
  process.exit(2)
}

/** 標準入力をすべて読む（フックの入力の JSON） */
async function readStdin(): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk))
  return Buffer.concat(chunks).toString('utf8')
}

async function main(): Promise<void> {
  if (values.help || !command) {
    process.stdout.write(`${usage()}\n`)
    return
  }

  if (command === 'init') {
    const dir = resolve(rest[0] ?? '.')
    const result = await initProject(dir, values.name ?? basename(dir))
    const lines = [
      dir,
      ...result.created.map(p => t('  created          {path}', { path: p })),
      ...result.skipped.map(p => t('  exists, untouched {path}', { path: p })),
      '',
      t('Next steps:\n  1. Rewrite the phases in .tadori/phases.tsv to fit this project\n  2. Write rules in .tadori/rulesets/ (no gaps are reported until there are rules)\n  3. Write ledger rows and the WBS in ledger/, then open the screen with tadori serve {dir}\nNothing was committed. Check the contents, then commit', { dir: rest[0] ?? '.' }),
    ]
    process.stdout.write(`${lines.join('\n')}\n`)
    return
  }

  if (command === 'check') {
    const dir = resolve(rest[0] ?? '.')
    const run = await runCheck(dir, { today, ...(values.log ? { log: true } : {}), ...(values.who ? { who: values.who } : {}), ...(values.why ? { why: values.why } : {}) })
    process.stdout.write(`${run.text}\n`)
    if (run.commit) {
      const commit = run.commit
      const pushNote = commit.unpushed === null || commit.unpushed === undefined
        ? t(' (no push destination is set)')
        : t(' ({count} commits not pushed yet. Check the contents, then push)', { count: commit.unpushed })
      process.stdout.write(commit.committed
        ? `${t('Added the check records and committed{note}', { note: pushNote })}\n`
        : `${t('Added the check records ({reason})', { reason: commit.reason ?? '' })}\n`)
    }
    process.exitCode = run.leakCount ? 1 : 0
    return
  }

  if (command === 'why') {
    const id = rest[0]
    if (!id) fail(t('Give the ID to follow (e.g. tadori why F-02)'))
    const dir = resolve(rest[1] ?? '.')
    const { project, state } = await loadState(dir, today)
    const result = trace(project, id)
    if (!result) fail(t('{id} is not in the ledger', { id }))
    process.stdout.write(`${formatTrace(result, state.origins)}\n`)
    return
  }

  if (command === 'before') {
    const ids = beforeIds(rest[0] ?? '')
    if (!ids.length) fail(t('Give the IDs of the change (e.g. tadori before W-07)'))
    const { project } = await loadState(resolve(rest[1] ?? '.'), today)
    const result = beforeChange(project, ids)
    if (result.missing.length) fail(t('Not in the ledger: {ids}', { ids: joinList([...result.missing], '、') }))
    process.stdout.write(`${formatBefore(ids, result)}\n`)
    return
  }

  if (command === 'repeat') {
    const { project } = await loadState(resolve(rest[0] ?? '.'), today)
    process.stdout.write(`${formatRepeat(repeatedFindings(project))}\n`)
    return
  }

  if (command === 'import') {
    const file = rest[0]
    if (!file || !values.kind || !values.title) fail(t('Give the file, --kind and --title (e.g. tadori import review.csv --kind F --title subject)'))
    const columns = {
      kind: values.kind, title: values.title,
      ...(values.id ? { id: values.id } : {}),
      ...(values.refs ? { refs: values.refs } : {}),
      ...(values.prefix ? { prefix: values.prefix } : {}),
    }
    try {
      process.stdout.write(`${await importRecords(resolve(rest[1] ?? '.'), resolve(file), columns, values.write === true)}\n`)
    } catch (error: unknown) {
      if (error instanceof ProjectLoadError) throw error
      fail(error instanceof Error ? error.message : String(error))
    }
    return
  }

  if (command === 'projects') {
    const dirs = rest.length ? rest : await readRecentProjects()
    process.stdout.write(`${await projectsText(dirs, today)}\n`)
    return
  }

  if (command === 'serve') {
    const dir = resolve(rest[0] ?? '.')
    await loadState(dir, today) // 先に読めるか確かめる（読めなければ、ここで理由を出して止める）
    const port = Number(values.port ?? DEFAULT_PORT)
    if (!Number.isInteger(port) || port < 0 || port > 65535) fail(t('--port is not valid: {value}', { value: String(values.port) }))
    const uiDir = fileURLToPath(new URL('../../ui/static', import.meta.url))
    // --today を渡したときだけ日付を固定する。渡さなければ、サーバーが読むたびにその日の日付を使う
    // デスクトップアプリから起こしたときは、アプリの版を画面に出す（ヘルプの「バージョンと更新」）
    const appVersion = process.env.TADORI_APP_VERSION?.trim()
    // TADORI_UPDATE_CHECK=off なら、新しい版を見に行かない（外へ出られない環境や、テストのため）
    const updateOff = process.env.TADORI_UPDATE_CHECK?.trim().toLowerCase() === 'off'
    const server = await startServer({
      dir, port, uiDir, ...(values.today ? { today } : {}), ...(appVersion ? { appVersion } : {}),
      ...(updateOff ? { checkUpdate: async () => { throw new Error(t('Checking for new versions is turned off (TADORI_UPDATE_CHECK=off)')) } } : {}),
    })
    // --port 0 のときは OS が空いている番号を選ぶので、実際につないだ番号を出す（デスクトップアプリはこの行から URL を読む）
    const bound = typeof server.address === 'object' && server.address ? server.address.port : port
    // URL の後ろは改行にする（デスクトップアプリは URL を空白か改行まで読む）
    process.stdout.write(`${t('tadori started: {url}\nProject: {dir}\nPress Ctrl+C to stop', { url: `http://127.0.0.1:${bound}/`, dir })}\n`)
    // デスクトップアプリから起こしたときは、アプリが落ちたら一緒に止まる（残って番号をふさがないように）
    const parentPid = parentPidFromEnv(process.env.TADORI_PARENT_PID)
    if (parentPid) watchParent(parentPid, () => { void server.close().finally(() => process.exit(0)) })
    return
  }

  if (command === 'daily') {
    const dir = resolve(rest[0] ?? '.')
    const date = values.date ?? today
    if (!isDay(date)) fail(t('Write --date as YYYY-MM-DD: {value}', { value: date }))
    const daily = await loadDaily(dir, date, values.who)
    process.stdout.write(`${daily.text}\n`)
    return
  }

  if (command === 'meetings') {
    const dir = resolve(rest[0] ?? '.')
    const date = values.date ?? today
    if (!isDay(date)) fail(t('Write --date as YYYY-MM-DD: {value}', { value: date }))
    // --json：会の前に知らせる定時の起動が、その日の会の時刻を読む（名前・始まり・終わり・一言）
    if (values.json) process.stdout.write(`${JSON.stringify({ date, meetings: await meetingsOf(dir, date) })}\n`)
    else process.stdout.write(`${await meetingsText(dir, date)}\n`)
    return
  }

  if (command === 'checkpoint') {
    const isVerify = rest[0] === 'verify'
    const dir = resolve((isVerify ? rest[1] : rest[0]) ?? '.')
    const at = (values.at ?? '').trim()
    const request = { at, ...(values.target ? { target: values.target } : {}), ...(values.repo ? { repo: values.repo } : {}) }
    if (isVerify) {
      if (!at) fail(t('Give the checkpoint with --at (e.g. --at before-commit)'))
      const verified = await verifyCheckpoint(dir, request)
      ;(verified.ok ? process.stdout : process.stderr).write(`${verified.text}
`)
      process.exitCode = verified.ok ? 0 : 1
      return
    }
    process.stdout.write(`${at ? await checklistText(dir, request, today) : await checkpointListText(dir)}
`)
    return
  }

  if (command === 'nudge') {
    const dir = resolve(rest[0] ?? '.')
    const at = (values.at ?? '').trim()
    if (values.since !== undefined && !/^([01]\d|2[0-3]):[0-5]\d$/.test(values.since)) fail(t('Write --since as HH:MM: {value}', { value: values.since }))
    const result = await nudge(dir, { today, ...(values.since ? { since: values.since } : {}), ...(at ? { at } : {}), ...(values.target ? { target: values.target } : {}), ...(values['stale-waits'] ? { staleWaits: true } : {}) })
    // フックから呼ぶときは、何も言うことが無ければ何も出さず、常に終了コード 0（止めるかどうかは JSON で伝える）
    if (values.hook !== undefined) {
      const json = hookJson(result, values.hook.trim(), !at)
      if (json) process.stdout.write(`${json}
`)
      return
    }
    ;(result.ok ? process.stdout : process.stderr).write(`${result.text}
`)
    process.exitCode = result.ok ? 0 : 1
    return
  }

  if (command === 'brief') {
    const dir = resolve(rest[0] ?? '.')
    if (values.days !== undefined && !/^[1-9]d*$/.test(values.days)) fail(t('Write --days as a whole number of 1 or more: {value}', { value: values.days }))
    const brief = await briefText(dir, { today, ...(values.days ? { days: Number(values.days) } : {}), ...(values.at ? { at: values.at } : {}) })
    // フックから呼ぶときは、まとめ全体をエージェントの文脈へ、件数の 1 行を人の画面へ
    if (values.hook !== undefined) process.stdout.write(`${JSON.stringify({ systemMessage: brief.notice, hookSpecificOutput: { hookEventName: values.hook.trim(), additionalContext: brief.text } })}
`)
    else process.stdout.write(`${brief.text}
`)
    return
  }

  if (command === 'stage') {
    const dir = resolve(rest[0] ?? '.')
    // フックから呼ぶときは、打ったコマンドを標準入力の JSON から読む。--command で直接渡してもよい（試すとき）
    const typed = values.command ?? (values.hook !== undefined ? commandOfHookInput(await readStdin()) : '')
    const result = await stageText(dir, typed, today)
    if (values.hook !== undefined) {
      const json = stageHookJson(result, values.hook.trim())
      if (json) process.stdout.write(`${json}
`)
      return
    }
    if (result.text) process.stdout.write(`${result.text}
`)
    return
  }

  if (command === 'report') {
    const dir = resolve(rest[0] ?? '.')
    const result = await reportText(dir, { afterRun: await readLastReported(dir), today, screen: values.screen ?? DEFAULT_SCREEN_URL })
    await writeLastReported(dir, result.lastRun)
    // フックから呼ぶときは、新しい記録が無ければ何も出さない。出すときは人の画面に出る systemMessage にする（エージェントの文脈には入れない）
    if (result.text) process.stdout.write(`${values.hook !== undefined ? JSON.stringify({ systemMessage: result.text }) : result.text}
`)
    return
  }

  if (command === 'how-to') {
    // 案件の手順（.tadori/howto/）は、いまいるフォルダの案件から読む
    const result = await howTo(fileURLToPath(new URL('../guide.md', import.meta.url)), (rest[0] ?? '').trim(), process.cwd())
    process.stdout.write(`${result.text}
`)
    process.exitCode = result.isError ? 2 : 0
    return
  }

  if (command === 'mcp') {
    // 標準出力は MCP の返事だけに使う。案内は出さない
    serveMcp({
      glossaryPath: fileURLToPath(new URL('../../ui/static/glossary.tsv', import.meta.url)),
      guidePath: fileURLToPath(new URL('../guide.md', import.meta.url)),
      ...(values.screen ? { screenUrl: values.screen.replace(/\/+$/, '') } : {}),
      version: CLI_VERSION,
      today,
      ...(rest[0] ? { projectDir: resolve(rest[0]) } : {}),
    })
    return
  }

  fail(`${t('Unknown command: {command}', { command })}\n\n${usage()}`)
}

main().catch((error: unknown) => {
  if (error instanceof ProjectLoadError) fail(error.message)
  fail(error instanceof Error ? (error.stack ?? error.message) : String(error))
})
