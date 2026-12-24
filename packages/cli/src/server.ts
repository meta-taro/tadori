import './i18n.js'
import { randomUUID } from 'node:crypto'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import { checkUpdate, sourceBuildInfo, type UpdateInfo } from './update-check.js'
import { CLI_VERSION } from './version.js'
import { appendServerError, defaultLogDir } from './error-log.js'
import { readBuildInfo } from './build-info.js'
import { planFromText, writePlan } from './import.js'
import { fileURLToPath } from 'node:url'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, extname, join, normalize, resolve, sep } from 'node:path'
import {
  appendSeen, beforeChange, langOf, ProjectLoadError, removeRule, repeatedFindings, saveRule, saveSettings, saveTaskStatus, t, trace, validatePhases, validateStatuses, withLang, WriteRefused,
  type ImportPlan, type Lang, type Phase, type RuleInput, type StatusDef,
} from '@tadori/core'
import { loadState, localToday } from './state.js'
import { docView, DocRefused } from './mcp-docs.js'
import { collectProjects, readRecentProjects } from './projects.js'
import { watchProject, type ChangeNotifier } from './watch.js'
import { AgentActionError, parseAgentAction } from './agent.js'
import { replyReaders } from './replies.js'
import { openLocalLink, OpenLocalError, parseLocalLinkRef, type Opener } from './open-local.js'
import { addDaily, DailyInputError, generateDaily, isDay, loadDaily, removeDaily, markDaily, updateDaily } from './daily.js'
import { addEvent, calendarRange, removeEvent, updateEvent } from './day-plan.js'
import { readPage, removePage, wikiPages, writePage } from './wiki.js'
import { stagedDiff } from './staged-diff.js'

export interface ServerOptions {
  readonly dir: string
  readonly port: number
  /** 今日（YYYY-MM-DD）。渡さなければ、読むたびにその日の日付を使う（開きっぱなしでも日付がずれない） */
  readonly today?: string
  /** 画面のファイルの置き場所。null なら API だけ */
  readonly uiDir: string | null
  /** 画面に出す版（デスクトップアプリから起こしたときはアプリの版）。無ければ CLI の版 */
  readonly appVersion?: string
  /** 新しい版があるかを確かめる（テストでは差し替える）。既定は GitHub の公開リリースを見る */
  readonly checkUpdate?: (current: string) => Promise<UpdateInfo>
  /** server の中の例外を残す所。無ければ OS ごとの手元のログの場所 */
  readonly logDir?: string
  /** 最近の案件の一覧のファイル（テストでは差し替える）。既定はデスクトップアプリが書く場所 */
  readonly recentProjectsFile?: string
  /** 記録したリポジトリの場所の一覧（試験で差し替える。既定はこの PC の tadori の置き場所） */
  readonly reposFile?: string
  /** 手元のフォルダ・ファイルを OS に開かせる（テストでは差し替える）。既定はエクスプローラー・Finder */
  readonly openLocal?: Opener
}

export interface RunningServer {
  readonly address: ReturnType<Server['address']>
  close(): Promise<void>
}

const MAX_BODY_BYTES = 256 * 1024
const CONTENT_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json; charset=utf-8',
  '.tsv': 'text/tab-separated-values; charset=utf-8',
}

const RULE_FIELDS = ['id', 'phase', 'kind', 'from', 'to', 'field', 'only', 'values', 'group', 'owner', 'label', 'source', 'merged_from'] as const

/** 画面から届いたルールの項目（文字のものだけ受ける。渡されなかった項目は変えない） */
function ruleInputOf(body: unknown): Partial<RuleInput> {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) throw new HttpError(400, t('Send a JSON object'))
  const record = body as Record<string, unknown>
  return Object.fromEntries(RULE_FIELDS.flatMap(k => (typeof record[k] === 'string' ? [[k, (record[k] as string).replace(/[\t\r\n]+/g, ' ').trim()]] : [])))
}

class HttpError extends Error {
  constructor(readonly status: number, message: string, readonly problems: readonly string[] = []) {
    super(message)
  }
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' })
  res.end(JSON.stringify(body))
}

async function readJson(req: IncomingMessage, limit = MAX_BODY_BYTES): Promise<unknown> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of req) {
    size += (chunk as Buffer).length
    if (size > limit) throw new HttpError(413, t('The request body is too large'))
    chunks.push(chunk as Buffer)
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new HttpError(400, t('Could not read it as JSON'))
  }
}

/**
 * 書き込みは、tadori の画面（と MCP）からだけ受ける。
 * 独自ヘッダを要求すると、ほかのサイトのページからは事前確認なしに送れないので、
 * ブラウザ経由で手元のサーバーへ書き込ませる攻撃（CSRF）を防げる。
 */
function assertWriteAllowed(req: IncomingMessage): void {
  if (req.headers['x-tadori'] !== '1') throw new HttpError(403, t('This write did not come from the tadori screen'))
  // Origin が付いているなら、このサーバー自身でなければ断る
  const origin = req.headers.origin
  if (origin !== undefined && origin !== `http://${req.headers.host}`) throw new HttpError(403, t('Writes from other sites are not accepted'))
  if (!String(req.headers['content-type'] ?? '').startsWith('application/json')) throw new HttpError(415, t('Send it as JSON'))
}

/**
 * Host が手元（127.0.0.1 / localhost）でなければ断る。
 * DNS を差し替えて、ほかのサイトのページから手元のサーバーを同じ出どころとして読ませる攻撃（DNS rebinding）を防ぐ。
 */
function assertLocalHost(req: IncomingMessage, port: number): void {
  const allowed = [`127.0.0.1:${port}`, `localhost:${port}`]
  if (!allowed.includes(String(req.headers.host ?? ''))) throw new HttpError(403, t('Only calls from this machine (127.0.0.1) are accepted'))
}

/**
 * この頼みの言語：画面が付ける x-tadori-lang（画面で選んだ言語）→ Accept-Language → 無ければ undefined（処理の既定の言語）。
 * 画面は同じ出どころから呼ぶので、x-tadori-lang のために CORS の許可を足す必要はない
 */
export function requestLang(req: IncomingMessage): Lang | undefined {
  const chosen = langOf(String(req.headers['x-tadori-lang'] ?? ''))
  if (chosen) return chosen
  // Accept-Language は「ja,en;q=0.9」の形。書かれた順に見て、tadori が知っている最初の言語を使う
  for (const part of String(req.headers['accept-language'] ?? '').split(',')) {
    const lang = langOf(part.split(';')[0])
    if (lang) return lang
  }
  return undefined
}

/** 壊れた % の書き方は 400 にする（サーバーの中の問題として扱わない） */
function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value)
  } catch {
    throw new HttpError(400, t('The URL is malformed'))
  }
}

/** 画面のファイルに付ける。外のスクリプトを読ませず、ファイルの種類を推測させない */
const STATIC_HEADERS = {
  'content-security-policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'cache-control': 'no-store',
}

// ---- 入力の検査（外から来た値は信用しない） ----
const isString = (v: unknown): v is string => typeof v === 'string'

function parsePhases(body: unknown): Phase[] {
  if (!Array.isArray(body)) throw new HttpError(400, t('Send an array of phases'))
  return body.map((p, i) => {
    if (!p || !isString(p.id) || !isString(p.name) || typeof p.order !== 'number') {
      throw new HttpError(400, t('Phase {no} has the wrong shape (id, name and order are required)', { no: i + 1 }))
    }
    return { id: p.id.trim(), name: p.name.trim(), order: p.order }
  })
}

const TONES = ['none', 'wait', 'hole', 'ok'] as const
function parseStatuses(body: unknown): StatusDef[] {
  if (!Array.isArray(body)) throw new HttpError(400, t('Send an array of statuses'))
  return body.map((s, i) => {
    if (!s || !isString(s.id) || !isString(s.name) || !TONES.includes(s.tone)) {
      throw new HttpError(400, t('Status {no} has the wrong shape (id, name and tone are required)', { no: i + 1 }))
    }
    return { id: s.id.trim(), name: s.name.trim(), tone: s.tone as StatusDef['tone'] }
  })
}

async function serveStatic(uiDir: string, urlPath: string, res: ServerResponse): Promise<void> {
  const root = resolve(uiDir)
  const wanted = urlPath === '/' ? '/index.html' : urlPath
  const file = normalize(join(root, safeDecode(wanted)))
  // 画面のフォルダの外は出さない
  if (file !== root && !file.startsWith(root + sep)) throw new HttpError(404, t('Not found'))
  try {
    const body = await readFile(file)
    res.writeHead(200, { ...STATIC_HEADERS, 'content-type': CONTENT_TYPES[extname(file)] ?? 'application/octet-stream' })
    res.end(body)
  } catch {
    throw new HttpError(404, t('Not found'))
  }
}

/** 前の書き込みが終わるのを待つ上限。過ぎたら待たせ続けず「いま別の書き込みをしています」と返す */
const BUSY_WAIT_MS = 4_000

/**
 * 書き込みを 1 本の列に並べる。読み込み → 検査 → 書き込み → commit の途中に別の書き込みが割り込むと、
 * 片方の変更が失われたり、git の index がぶつかったりするため。
 * 1 台の PC で何人もの席がこの server を共有するので、前の書き込みが長引いても（commit 前の検査が遅い案件など）
 * 後ろを黙って待たせ続けない。待つのは BUSY_WAIT_MS までで、それを過ぎたら何もせずに 409 で返す（読む呼び出しは並ばない）
 */
let writeChain: Promise<unknown> = Promise.resolve()
let writingSince: number | null = null
function serialized<T>(work: () => Promise<T>): Promise<T> {
  let started = false
  let gaveUp = false
  const run = writeChain.then(async () => {
    if (gaveUp) return undefined
    started = true
    writingSince = Date.now()
    try {
      return await work()
    } finally {
      writingSince = null
    }
  })
  writeChain = run.catch(() => undefined) // 失敗しても、次の書き込みは続ける
  const busy = new Promise<never>((_, reject) => {
    const timer = setTimeout(() => {
      if (started) return // 自分の番が来て書いている途中なら、終わるまで待つ
      gaveUp = true
      const seconds = writingSince === null ? 0 : Math.round((Date.now() - writingSince) / 1000)
      reject(new HttpError(409, t('Another write is being saved in this project ({seconds} seconds so far). Nothing was changed. Try again in a moment', { seconds })))
    }, BUSY_WAIT_MS)
    timer.unref()
    void run.finally(() => clearTimeout(timer)).catch(() => undefined)
  })
  return Promise.race([run as Promise<T>, busy])
}

/** 画面の見た目を待つ時間（画面が裏にあっても答えられる長さ） */
const CAPTURE_WAIT_MS = 5000
/** 画像も撮るときの待ち時間（画面の中で描き直すので、文字だけより長い） */
const CAPTURE_IMAGE_WAIT_MS = 20_000
/** 画面からの画像つきの答えの上限 */
const MAX_CAPTURE_BYTES = 24 * 1024 * 1024
/** 撮った画像を置く所（手元の一時フォルダ。案件のフォルダには置かない） */
const CAPTURE_DIR = join(tmpdir(), 'tadori-captures')

/**
 * 画面の答えに PNG（data URL）が付いていたら、一時フォルダのファイルにして場所に置き換える
 * （大きな画像を JSON のまま MCP へ流さないため）
 */
async function withImageFile(answer: unknown): Promise<unknown> {
  if (typeof answer !== 'object' || answer === null) return answer
  const { image, ...rest } = answer as Record<string, unknown>
  if (typeof image !== 'string') return answer
  const match = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(image)
  if (!match) return { ...rest, imageError: t('The screen did not send a PNG image') }
  await mkdir(CAPTURE_DIR, { recursive: true })
  const path = join(CAPTURE_DIR, `capture-${new Date().toISOString().replace(/[:.]/g, '-')}.png`)
  await writeFile(path, Buffer.from(match[1] ?? '', 'base64'))
  return { ...rest, imagePath: path }
}
/** 答えを待っている capture（id → 受け取る関数） */
const pendingCaptures = new Map<string, (value: unknown) => void>()

async function route(options: ServerOptions, port: number, notifier: ChangeNotifier, req: IncomingMessage, res: ServerResponse): Promise<void> {
  assertLocalHost(req, port)
  const url = new URL(req.url ?? '/', 'http://localhost')
  const { dir } = options
  const today = options.today ?? localToday()

  if (req.method === 'GET' && url.pathname === '/api/events') {
    notifier.attach(res)
    return
  }

  if (req.method === 'POST' && url.pathname === '/api/open-local') {
    // 台帳に書いた手元のフォルダ・ファイルのリンクを、OS に開かせる（パスそのものは受けない。どの行の何本目かだけ）
    assertWriteAllowed(req)
    try {
      const path = await openLocalLink(dir, parseLocalLinkRef(await readJson(req)), options.openLocal)
      return sendJson(res, 200, { opened: path })
    } catch (error: unknown) {
      if (error instanceof OpenLocalError) throw new HttpError(error.status, error.message)
      throw error
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/capture') {
    // 人が開いている画面の今の見た目を、文字で返す（エージェントが画面を確かめるため。画面は何も変えない）
    assertWriteAllowed(req)
    const body = await readJson(req) as { area?: unknown; image?: unknown }
    const area = typeof body?.area === 'string' ? body.area.slice(0, 200) : ''
    const image = body?.image === true
    const id = randomUUID()
    const waiting = new Promise<unknown>((resolve, reject) => {
      const timer = setTimeout(() => { pendingCaptures.delete(id); reject(new HttpError(504, t('The screen did not answer the capture in time. Check that the tadori screen is open'))) }, image ? CAPTURE_IMAGE_WAIT_MS : CAPTURE_WAIT_MS)
      pendingCaptures.set(id, value => { clearTimeout(timer); pendingCaptures.delete(id); resolve(value) })
    })
    const screens = notifier.send('capture', { id, area, image })
    if (!screens) { pendingCaptures.get(id)?.(undefined); throw new HttpError(409, t('No tadori screen is open. Open the screen, then send again')) }
    // 画面の版も返す（人の画面が新しい版になっているかを、エージェントが見分けられるように）
    return sendJson(res, 200, { screens, version: options.appVersion ?? CLI_VERSION, capture: await withImageFile(await waiting) })
  }

  if (req.method === 'POST' && url.pathname.startsWith('/api/capture/')) {
    // 画面からの答え（上の capture で配った id ごと）
    assertWriteAllowed(req)
    const answer = pendingCaptures.get(decodeURIComponent(url.pathname.slice('/api/capture/'.length)))
    if (answer) answer(await readJson(req, MAX_CAPTURE_BYTES))
    return sendJson(res, 200, { ok: Boolean(answer) })
  }

  if (req.method === 'POST' && url.pathname === '/api/agent') {
    // エージェントの専用カーソル：人のマウスを使わず、画面の中で指す・押す・打つ
    assertWriteAllowed(req)
    let action
    try {
      action = parseAgentAction(await readJson(req))
    } catch (error: unknown) {
      if (error instanceof AgentActionError) throw new HttpError(400, error.message)
      throw error
    }
    const screens = notifier.send('agent', action)
    if (!screens) throw new HttpError(409, t('No tadori screen is open. Open the screen, then send again'))
    return sendJson(res, 200, { screens })
  }

  if (req.method === 'GET' && url.pathname === '/api/daily') {
    // 人単位の 1 日の進行
    const date = url.searchParams.get('date') || today
    if (!isDay(date)) throw new HttpError(400, t('Give the date as YYYY-MM-DD'))
    const who = url.searchParams.get('who')?.trim()
    // read=1：読み上げの文（課題ごとの要約があれば、その課題の今日の細かい行の代わりに要約を出す）
    return sendJson(res, 200, await loadDaily(dir, date, who || undefined, { read: url.searchParams.get('read') === '1', readers: replyReaders() }))
  }

  // 1 日の進行を作る・足す・直す・消す（日ごとのファイルに書き、git リポジトリなら commit）
  const dailyMatch = url.pathname.match(/^\/api\/daily\/(\d{4}-\d{2}-\d{2})\/(generate|entries)(?:\/([A-Za-z0-9_-]{1,32}))?(\/marks)?$/)
  if (dailyMatch) {
    assertWriteAllowed(req)
    const [, date = '', what, id, marks] = dailyMatch
    if (!isDay(date)) throw new HttpError(400, t('Give the date as YYYY-MM-DD'))
    const work = async () => {
      if (req.method === 'POST' && what === 'generate' && !id) return { commit: await generateDaily(dir, date) }
      if (req.method === 'POST' && what === 'entries' && !id) return addDaily(dir, date, await readJson(req))
      // 人が画面で語に印を引く・外す（画面だけの口。MCP には出さない）
      if (req.method === 'PUT' && what === 'entries' && id && marks) return markDaily(dir, date, id, await readJson(req))
      if (marks) throw new HttpError(404, t('No such operation'))
      if (req.method === 'PUT' && what === 'entries' && id) return updateDaily(dir, date, id, await readJson(req))
      if (req.method === 'DELETE' && what === 'entries' && id) return removeDaily(dir, date, id)
      throw new HttpError(404, t('No such operation'))
    }
    try {
      return sendJson(res, 200, await serialized(work))
    } catch (error: unknown) {
      if (error instanceof DailyInputError) throw new HttpError(error.status, error.message)
      throw error
    }
  }

  // カレンダー（週・月の画面）：日ごとの並び（定例を含む）を読む。予定を 1 件ずつ足す・直す・消す
  if (req.method === 'GET' && url.pathname === '/api/calendar') {
    const from = url.searchParams.get('from') || today
    const to = url.searchParams.get('to') || from
    const who = url.searchParams.get('who')?.trim()
    try {
      return sendJson(res, 200, await calendarRange(dir, from, to, who || undefined))
    } catch (error: unknown) {
      if (error instanceof DailyInputError) throw new HttpError(error.status, error.message)
      throw error
    }
  }
  // 案件の wiki（.tadori/wiki/ の md）：並べる・探す・読む・書く・消す。秘密の値がある本文は 400 で断る
  if (req.method === 'GET' && url.pathname === '/api/wiki') {
    return sendJson(res, 200, { pages: await wikiPages(dir, url.searchParams.get('q') ?? undefined) })
  }
  const wikiMatch = url.pathname.match(/^\/api\/wiki\/([^/]{1,200})$/)
  if (wikiMatch) {
    const name = decodeURIComponent(wikiMatch[1] ?? '')
    if (req.method !== 'GET') assertWriteAllowed(req)
    const work = async () => {
      if (req.method === 'GET') return readPage(dir, name)
      if (req.method === 'PUT') return writePage(dir, name, await readJson(req))
      if (req.method === 'DELETE') return removePage(dir, name)
      throw new HttpError(404, t('No such operation'))
    }
    try {
      return sendJson(res, 200, req.method === 'GET' ? await work() : await serialized(work))
    } catch (error: unknown) {
      if (error instanceof DailyInputError) throw new HttpError(error.status, error.message)
      throw error
    }
  }
  const eventMatch = url.pathname.match(/^\/api\/calendar\/(\d{4}-\d{2}-\d{2})\/events(?:\/([A-Za-z0-9_-]{1,32}))?$/)
  if (eventMatch) {
    assertWriteAllowed(req)
    const [, date = '', id] = eventMatch
    if (!isDay(date)) throw new HttpError(400, t('Give the date as YYYY-MM-DD'))
    const work = async () => {
      if (req.method === 'POST' && !id) return addEvent(dir, date, await readJson(req))
      if (req.method === 'PUT' && id) return updateEvent(dir, date, id, await readJson(req))
      if (req.method === 'DELETE' && id) return removeEvent(dir, date, id)
      throw new HttpError(404, t('No such operation'))
    }
    try {
      return sendJson(res, 200, await serialized(work))
    } catch (error: unknown) {
      if (error instanceof DailyInputError) throw new HttpError(error.status, error.message)
      throw error
    }
  }

  // ヘルプの「バージョンと更新」。見に行くのは GitHub の公開リリースだけで、案件の中身は送らない
  if (req.method === 'GET' && url.pathname === '/api/version') {
    // 建てた時刻と commit、元のコードより古くないか（古ければ画面が知らせる）
    const here = dirname(fileURLToPath(import.meta.url))
    const build = await readBuildInfo(here, [resolve(here, '../src'), resolve(here, '../../core/src')])
    return sendJson(res, 200, { version: options.appVersion ?? CLI_VERSION, ...build })
  }
  if (req.method === 'GET' && url.pathname === '/api/update') {
    try {
      // アプリの版が渡されていない＝手元でソースから組んだ版。配った版の番号とは比べられないので、見に行かない
      if (!options.appVersion) return sendJson(res, 200, sourceBuildInfo(CLI_VERSION))
      return sendJson(res, 200, await (options.checkUpdate ?? checkUpdate)(options.appVersion))
    } catch (error: unknown) {
      throw new HttpError(502, error instanceof Error ? error.message : String(error))
    }
  }

  if (req.method === 'GET' && url.pathname === '/api/state') {
    return sendJson(res, 200, (await loadState(dir, today)).state)
  }

  if (req.method === 'GET' && url.pathname === '/api/projects') {
    // 案件の一覧。読むのは、いま開いている案件と最近の案件の一覧にあるフォルダだけ（画面からフォルダを指定させない）
    const recent = await readRecentProjects(options.recentProjectsFile)
    return sendJson(res, 200, { projects: await collectProjects([dir, ...recent], today, dir) })
  }

  if (req.method === 'GET' && url.pathname === '/api/doc') {
    // 資料の版と差分。読むのは台帳の行の source にある文書だけ
    try {
      return sendJson(res, 200, await docView(dir, url.searchParams))
    } catch (error: unknown) {
      if (error instanceof DocRefused) throw new HttpError(400, error.message)
      throw error
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/seen') {
    // 人が節目の記録の証拠を見た印（信号の青）。画面からだけ受ける（MCP には口を作らない）
    assertWriteAllowed(req)
    const body = await readJson(req) as { run?: unknown; rules?: unknown; who?: unknown }
    const rules = Array.isArray(body.rules) ? body.rules.filter((r): r is string => typeof r === 'string') : []
    try {
      const commit = await serialized(() => appendSeen(dir, { run: String(body.run ?? ''), rules, who: String(body.who ?? '') }))
      return sendJson(res, 200, { commit })
    } catch (error: unknown) {
      if (error instanceof WriteRefused) throw new HttpError(400, t('Could not mark as seen'), [...error.problems])
      throw error
    }
  }

  if (req.method === 'GET' && url.pathname === '/api/staged-diff') {
    // コミット前の記録の差分。読むのは記録にある回の、この PC が覚えたリポジトリだけ
    const diff = await stagedDiff(dir, url.searchParams.get('run') ?? '', options.reposFile)
    if (!diff) throw new HttpError(404, t('That record is not a before-commit record'))
    return sendJson(res, 200, diff)
  }

  const traceMatch = url.pathname.match(/^\/api\/trace\/([^/]+)$/)
  if (req.method === 'GET' && traceMatch) {
    const { project } = await loadState(dir, today)
    const result = trace(project, safeDecode(traceMatch[1] ?? ''))
    if (!result) throw new HttpError(404, t('That ID is not in the ledger'))
    return sendJson(res, 200, result)
  }

  // 改修の前に読む過去（MCP の before と同じもの）。つながりは台帳に書いた ID だけで決める
  const beforeMatch = url.pathname.match(/^\/api\/before\/([^/]+)$/)
  if (req.method === 'GET' && beforeMatch) {
    const { project } = await loadState(dir, today)
    const result = beforeChange(project, [safeDecode(beforeMatch[1] ?? '')])
    if (result.missing.length) throw new HttpError(404, t('That ID is not in the ledger'))
    return sendJson(res, 200, result)
  }

  // 繰り返した漏れ（MCP の repeat と同じもの）。効いていたかは人が決める
  if (req.method === 'GET' && url.pathname === '/api/repeat') {
    const { project } = await loadState(dir, today)
    return sendJson(res, 200, { groups: repeatedFindings(project) })
  }

  // 画面から CSV・TSV を取り込む（tadori import と同じ。write が無ければ下見だけ）。
  // 場所は人が選んだファイルの名前だけを source に書き、本文は写さない
  if (req.method === 'POST' && url.pathname === '/api/import') {
    assertWriteAllowed(req)
    const body = await readJson(req) as Record<string, unknown>
    const text = (key: string): string => (typeof body[key] === 'string' ? (body[key] as string).trim() : '')
    const place = basename(text('file').replaceAll('\\', '/')) || 'import.tsv'
    const columns = { kind: text('kind'), title: text('title'), id: text('id'), refs: text('refs'), prefix: text('prefix') }
    if (!columns.kind || !columns.title) throw new HttpError(400, t('Choose the kind and the title column'))
    const { project } = await loadState(dir, today)
    let plan: ImportPlan
    try {
      plan = planFromText(project, typeof body.text === 'string' ? body.text : '', place, columns)
    } catch (error: unknown) {
      throw new HttpError(400, error instanceof Error ? error.message : String(error))
    }
    if (body.write !== true || !plan.rows.length) return sendJson(res, 200, { ...plan, written: false })
    try {
      const commit = await serialized(() => writePlan(dir, plan, place))
      return sendJson(res, 200, { ...plan, written: true, commit })
    } catch (error: unknown) {
      if (error instanceof WriteRefused) throw new HttpError(400, t('Nothing was written'), [...error.problems])
      throw error
    }
  }

  // ルールを画面から足す・直す・消す（形と ID は核が確かめる。読めなくなる書き方は元に戻して断る）
  const ruleMatch = url.pathname.match(/^\/api\/rules(?:\/([^/]+))?$/)
  if (ruleMatch && ['POST', 'PUT', 'DELETE'].includes(req.method ?? '')) {
    assertWriteAllowed(req)
    const id = ruleMatch[1] ? safeDecode(ruleMatch[1]) : undefined
    const body = req.method === 'DELETE' ? {} : ruleInputOf(await readJson(req))
    try {
      const commit = await serialized(() => {
        if (req.method === 'POST' && !id) return saveRule(dir, body as RuleInput, { create: true })
        if (req.method === 'PUT' && id) return saveRule(dir, { ...body, id }, { create: false })
        if (req.method === 'DELETE' && id) return removeRule(dir, id)
        throw new HttpError(404, t('Put the rule ID in the URL (to add one, POST to /api/rules)'))
      })
      return sendJson(res, 200, { commit })
    } catch (error: unknown) {
      if (error instanceof WriteRefused) throw new HttpError(400, t('Could not save the rule'), [...error.problems])
      throw error
    }
  }

  if (req.method === 'PUT' && url.pathname === '/api/settings/phases') {
    assertWriteAllowed(req)
    const next = parsePhases(await readJson(req))
    const commit = await serialized(async () => {
      const { project } = await loadState(dir, today)
      const problems = validatePhases(project, next)
      if (problems.length) throw new HttpError(400, t('Could not save the phase settings'), problems)
      return saveSettings(dir, { phases: next }, t('Change the phase settings'))
    })
    return sendJson(res, 200, { commit })
  }

  if (req.method === 'PUT' && url.pathname === '/api/settings/statuses') {
    assertWriteAllowed(req)
    const next = parseStatuses(await readJson(req))
    const commit = await serialized(async () => {
      const { project } = await loadState(dir, today)
      const problems = validateStatuses(project, next)
      if (problems.length) throw new HttpError(400, t('Could not save the status settings'), problems)
      return saveSettings(dir, { statuses: next }, t('Change the status settings'))
    })
    return sendJson(res, 200, { commit })
  }

  const statusMatch = url.pathname.match(/^\/api\/tasks\/([^/]+)\/status$/)
  if (req.method === 'PUT' && statusMatch) {
    assertWriteAllowed(req)
    const body = await readJson(req) as { status?: unknown }
    const taskId = safeDecode(statusMatch[1] ?? '')
    const commit = await serialized(async () => {
      const { project } = await loadState(dir, today)
      if (!isString(body?.status) || !project.statuses.some(s => s.id === body.status)) {
        throw new HttpError(400, t('That status is not in the settings'))
      }
      const result = await saveTaskStatus(dir, taskId, body.status)
      if (!result) throw new HttpError(404, t('That task is not in the WBS'))
      return result
    })
    return sendJson(res, 200, { commit })
  }

  if (req.method === 'GET' && options.uiDir && !url.pathname.startsWith('/api/')) {
    return serveStatic(options.uiDir, url.pathname, res)
  }
  throw new HttpError(404, t('Not found'))
}

/**
 * 例外を手元の記録に残し、そのファイルの場所を返す（画面に出す）。残せなくても、画面への返事は止めない
 */
async function reportCrash(options: ServerOptions, req: IncomingMessage, error: unknown): Promise<string | null> {
  try {
    const path = new URL(req.url ?? '/', 'http://127.0.0.1').pathname
    return await appendServerError(options.logDir ?? defaultLogDir(), { method: req.method ?? '', path, project: options.dir, error })
  } catch (logError: unknown) {
    process.stderr.write(`${t('tadori serve: could not log the error: {reason}', { reason: logError instanceof Error ? logError.message : String(logError) })}
`)
    return null
  }
}

/** 手元だけで動くサーバーを立てる。127.0.0.1 にだけつなぐ（同じ網のほかの PC からは見えない） */
export async function startServer(options: ServerOptions): Promise<RunningServer> {
  // 実際につないだ番号（--port 0 のときは OS が決める）。Host の検査に使う
  let boundPort = options.port
  // ほかのアプリ（md-business など）や git pull で TSV が書き換わったら、画面へ知らせる
  const notifier = watchProject(options.dir)
  // 1 回の頼みごとは、その頼みの言語で返す（画面で選んだ言語。誤りの文も同じ言語にする）
  const server = createServer((req, res) => withLang(requestLang(req), () => {
    route(options, boundPort, notifier, req, res).catch((error: unknown) => {
      if (error instanceof HttpError) return sendJson(res, error.status, { error: error.message, problems: error.problems })
      if (error instanceof ProjectLoadError) return sendJson(res, 422, { error: t('Could not read the project'), problems: error.problems })
      process.stderr.write(`tadori serve: ${error instanceof Error ? error.stack : String(error)}\n`)
      // 画面には例外の要点と、手元に残した記録の場所を出す（エージェントは MCP の server_errors で読める）
      return reportCrash(options, req, error).then(logFile => sendJson(res, 500, {
        error: t('Something went wrong inside the server: {reason}', { reason: error instanceof Error ? error.message : String(error) }),
        ...(logFile ? { logFile } : {}),
      }))
    })
  }))
  await new Promise<void>(done => server.listen(options.port, '127.0.0.1', done))
  const address = server.address()
  if (address && typeof address === 'object') boundPort = address.port
  return {
    address: server.address(),
    close: () => {
      notifier.close() // 開いている知らせの接続を先に閉じる（閉じないとサーバーが止まりきらない）
      return new Promise<void>((done, fail) => server.close(err => (err ? fail(err) : done())))
    },
  }
}
