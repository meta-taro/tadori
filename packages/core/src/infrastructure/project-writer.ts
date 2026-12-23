import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { sourcesOf, type Item } from '../domain/model.js'
import { ownersOf } from '../domain/people.js'
import { joinList, t } from '../i18n.js'
import { commitFiles, type CommitResult } from './git.js'
import { loadProject, PATHS, ProjectLoadError } from './repository.js'
import { removeRow, upsertRow } from './tsv.js'

/**
 * 案件の台帳と設定を書く（MCP の書く道具と画面が使う）。
 * どれも、書いたあとに案件を読み直し、読めなくなったら元に戻して断る（形の崩れた台帳を残さない）。
 * 書けたら commit する（push は人）。人の承認（approvals.tsv）を書く口は作らない。
 */

/** 書くのを断った（理由つき）。ファイルは元のまま */
export class WriteRefused extends Error {
  constructor(readonly problems: readonly string[]) {
    super(problems.join('\n'))
    this.name = 'WriteRefused'
  }
}

const MEMBERS = '.tadori/members.tsv'
const RULESETS = PATHS.rulesets
const DEFAULT_RULESET = 'rules.tsv'
/** git に入れないルールのファイル（範囲が local の分類のルール） */
const LOCAL_SUFFIX = '.local.tsv'
const LOCAL_RULESET = `rules${LOCAL_SUFFIX}`
const LOCAL_IGNORE = `${RULESETS}/.gitignore`

/** rulesets の中の *.local.tsv を git が見ないようにする（.gitignore を置き、それだけは commit する） */
async function ensureLocalIgnored(dir: string): Promise<void> {
  const current = await readOr(join(dir, LOCAL_IGNORE), '')
  if (current.split(/\r?\n/).includes(`*${LOCAL_SUFFIX}`)) return
  const next = `${current}${current && !current.endsWith('\n') ? '\n' : ''}# その人とエージェントの間だけのルール（git に入れない）\n*${LOCAL_SUFFIX}\n`
  await writeFile(join(dir, LOCAL_IGNORE), next, 'utf8')
  await commitFiles(dir, [LOCAL_IGNORE], t('Keep local rules out of git'))
}

const ID_PATTERN = /^[^\s#][^\t\r\n]{0,63}$/
const COLUMN_PATTERN = /^[A-Za-z_][A-Za-z0-9_]{0,31}$/
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/
const isDay = (v: string) => DATE_PATTERN.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`))

async function readOr(path: string, fallback: string): Promise<string> {
  try {
    return await readFile(path, 'utf8')
  } catch (error: unknown) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return fallback
    throw error
  }
}

/** 書いて、案件を読み直す。読めなければ元に戻して断る。読めれば commit する */
async function writeChecked(dir: string, path: string, next: string, original: string | null, message: string): Promise<CommitResult> {
  return writeCheckedFiles(dir, [{ path, next, original }], message)
}

/** 書き換える 1 つのファイル。original が null なら、断っても戻さない（今までの writeChecked と同じ） */
interface FileChange {
  readonly path: string
  readonly next: string
  readonly original: string | null
}

/**
 * 何枚かのファイルをまとめて書き、案件を読み直す。読めなければ全部を元に戻して断る。読めれば 1 回で commit する
 * （台帳の行とルールのように、片方だけ残ると辿れなくなるものを、いっしょに書くため）
 */
async function writeCheckedFiles(dir: string, changes: readonly FileChange[], message: string): Promise<CommitResult> {
  for (const change of changes) {
    await mkdir(dirname(join(dir, change.path)), { recursive: true })
    await writeFile(join(dir, change.path), change.next, 'utf8')
  }
  try {
    await loadProject(dir)
  } catch (error: unknown) {
    for (const change of changes) {
      if (change.original !== null) await writeFile(join(dir, change.path), change.original, 'utf8')
    }
    if (error instanceof ProjectLoadError) throw new WriteRefused(error.problems)
    throw error
  }
  // ローカルのルールのファイルは commit しない（git に入れない約束）
  const shared = changes.map(c => c.path).filter(p => !p.endsWith(LOCAL_SUFFIX))
  if (!shared.length) return { committed: false, reason: t('Not committed: local rules stay on this PC') }
  return commitFiles(dir, shared, message)
}

/** ID を確かめる対象（言語ごとに文の形が違うので、対象ごとに 1 つの文にする） */
type IdTarget = 'item' | 'task' | 'rule' | 'member'

const BAD_ID: Readonly<Record<IdTarget, (id: string) => string>> = {
  item: id => t('The ledger row ID "{id}" cannot be used (IDs must not be empty, start with a space or #, or exceed 64 characters)', { id }),
  task: id => t('The WBS task ID "{id}" cannot be used (IDs must not be empty, start with a space or #, or exceed 64 characters)', { id }),
  rule: id => t('The rule ID "{id}" cannot be used (IDs must not be empty, start with a space or #, or exceed 64 characters)', { id }),
  member: id => t('The person ID "{id}" cannot be used (IDs must not be empty, start with a space or #, or exceed 64 characters)', { id }),
}

function checkId(id: string | undefined, target: IdTarget): string {
  const value = (id ?? '').trim()
  if (!ID_PATTERN.test(value)) throw new WriteRefused([BAD_ID[target](value)])
  return value
}

// ---- 台帳の行 ----

export interface ItemInput {
  readonly id: string
  readonly kind?: string
  readonly title?: string
  readonly source?: string
  readonly refs?: readonly string[]
  /** そのほかの列（例：change・short）。列が無ければ右端に足す */
  readonly fields?: Readonly<Record<string, string>>
}

/**
 * 台帳の行を足す（create）か直す。refs は台帳と WBS にある ID だけ。
 * synced を渡すと、正本から手元へ反映した日時とだれが（synced_at・synced_by 列）も書く。
 */
/**
 * 台帳（items.tsv）の外から読んだ行（WBS・md-business の検証シート）は、ここでは書かない。
 * 台帳に同じ ID の行を足すと正本が 2 つになるため。直すのは、その行が書かれている場所
 */
function refuseOutsideLedger(items: readonly Item[], id: string): void {
  const file = items.find(i => i.id === id)?.file
  if (file && file !== PATHS.items) throw new WriteRefused([t('{id} is read from {file}. Change it there (tadori does not write to that file)', { id, file })])
}

export async function saveItem(dir: string, input: ItemInput, { create, synced }: { create: boolean; synced?: { at: string; who: string } }): Promise<CommitResult> {
  const id = checkId(input.id, 'item')
  const project = await loadProject(dir)
  const exists = project.items.some(i => i.id === id)
  if (create && exists) throw new WriteRefused([t('{id} is already in the ledger (use update to change it)', { id })])
  if (!create && !exists) throw new WriteRefused([t('{id} is not in the ledger (use add to add it)', { id })])
  refuseOutsideLedger(project.items, id)
  if (create && !input.kind?.trim()) throw new WriteRefused([t('A new row needs a kind')])
  const known = new Set(project.items.map(i => i.id))
  const missing = (input.refs ?? []).filter(r => !known.has(r))
  if (missing.length) throw new WriteRefused([t('refs contains IDs that are not in the ledger: {ids} (do not link by guesswork; add those rows first)', { ids: joinList(missing) })])
  const badColumns = Object.keys(input.fields ?? {}).filter(c => !COLUMN_PATTERN.test(c) || ['id', 'kind', 'title', 'source', 'refs'].includes(c))
  if (badColumns.length) throw new WriteRefused([t('These column names cannot be used: {columns}', { columns: joinList(badColumns) })])

  const values: Record<string, string> = {
    ...(input.kind !== undefined ? { kind: input.kind } : {}),
    ...(input.title !== undefined ? { title: input.title } : {}),
    ...(input.source !== undefined ? { source: input.source } : {}),
    ...(input.refs !== undefined ? { refs: input.refs.join('、') } : {}),
    ...(input.fields ?? {}),
    ...(synced ? { synced_at: synced.at, synced_by: synced.who } : {}),
  }
  const original = await readFile(join(dir, PATHS.items), 'utf8')
  return writeChecked(dir, PATHS.items, upsertRow(original, 'id', id, values), original, create ? t('Add {id} to the ledger', { id }) : t('Edit {id} in the ledger', { id }))
}

/**
 * 台帳に何行かをまとめて足し、1 回で commit する（tadori import が使う）。
 * 先に足す行を、後の行の refs にできる。1 行でも断る理由があれば、どの行も書かない。
 */
export async function addItems(dir: string, inputs: readonly ItemInput[], message: string): Promise<CommitResult> {
  const project = await loadProject(dir)
  const known = new Set(project.items.map(i => i.id))
  const problems: string[] = []
  for (const input of inputs) {
    const id = (input.id ?? '').trim()
    if (!ID_PATTERN.test(id)) { problems.push(BAD_ID.item(id)); continue }
    if (known.has(id)) problems.push(t('{id} is already in the ledger (use update to change it)', { id }))
    if (!input.kind?.trim()) problems.push(t('A new row needs a kind'))
    const missing = (input.refs ?? []).filter(r => !known.has(r))
    if (missing.length) problems.push(t('refs contains IDs that are not in the ledger: {ids} (do not link by guesswork; add those rows first)', { ids: joinList(missing) }))
    known.add(id)
  }
  if (problems.length) throw new WriteRefused(problems)

  const original = await readFile(join(dir, PATHS.items), 'utf8')
  const next = inputs.reduce((text, input) => upsertRow(text, 'id', input.id.trim(), {
    kind: input.kind ?? '',
    title: input.title ?? '',
    source: input.source ?? '',
    refs: (input.refs ?? []).join('、'),
  }), original)
  return writeChecked(dir, PATHS.items, next, original, message)
}

/** 台帳の行を消す。ほかの行の refs や WBS の issue が指している行は、つながりが切れるので消さない */
export async function removeItem(dir: string, rawId: string): Promise<CommitResult> {
  const id = checkId(rawId, 'item')
  const project = await loadProject(dir)
  if (!project.items.some(i => i.id === id)) throw new WriteRefused([t('{id} is not in the ledger', { id })])
  refuseOutsideLedger(project.items, id)
  const referrers = [
    ...project.items.filter(i => i.refs.includes(id)).map(i => i.id),
    ...project.tasks.filter(t => t.issue === id).map(t => t.id),
  ]
  if (referrers.length) throw new WriteRefused([t('{id} is referenced by {referrers}. Fix those first', { id, referrers: joinList(referrers) })])
  const original = await readFile(join(dir, PATHS.items), 'utf8')
  const next = removeRow(original, 'id', id)
  if (next === null) throw new WriteRefused([t('{id} is not in {file} (use saveTask for WBS tasks)', { id, file: PATHS.items })])
  return writeChecked(dir, PATHS.items, next, original, t('Remove {id} from the ledger', { id }))
}

// ---- WBS の作業 ----

export interface TaskInput {
  readonly id: string
  readonly phase?: string
  readonly name?: string
  readonly start?: string
  readonly end?: string
  readonly status?: string
  readonly owner?: string
  readonly issue?: string
}

/** WBS の作業を足す（create）か直す。状態は設定にあるもの、工程は設定にあるもの、日付は YYYY-MM-DD */
export async function saveTask(dir: string, input: TaskInput, { create }: { create: boolean }): Promise<CommitResult> {
  const id = checkId(input.id, 'task')
  const project = await loadProject(dir)
  const exists = project.tasks.some(task => task.id === id)
  if (create && exists) throw new WriteRefused([t('{id} is already in the WBS', { id })])
  if (!create && !exists) throw new WriteRefused([t('{id} is not in the WBS', { id })])
  const problems: string[] = []
  if (input.status !== undefined && !project.statuses.some(s => s.id === input.status)) problems.push(t('The status "{status}" is not in the settings ({allowed})', { status: input.status, allowed: project.statuses.map(s => s.id).join(' / ') }))
  if (input.phase !== undefined && !project.phases.some(p => p.id === input.phase)) problems.push(t('The phase "{phase}" is not in the settings', { phase: input.phase }))
  for (const [label, value] of [['start', input.start], ['end', input.end]] as const) {
    if (value !== undefined && value !== '' && !isDay(value)) problems.push(t('The {label} date "{value}" must be written as YYYY-MM-DD', { label, value }))
  }
  if (input.issue && !project.items.some(i => i.id === input.issue)) problems.push(t('The issue "{issue}" is not in the ledger', { issue: input.issue }))
  if (create && (!input.phase || !input.name || !input.status)) problems.push(t('A new task needs phase, name and status'))
  if (problems.length) throw new WriteRefused(problems)

  const { id: _ignored, ...rest } = input
  const values = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)) as Record<string, string>
  const original = await readFile(join(dir, PATHS.wbs), 'utf8')
  return writeChecked(dir, PATHS.wbs, upsertRow(original, 'id', id, values), original, create ? t('Add {id} to the WBS', { id }) : t('Edit {id} in the WBS', { id }))
}

// ---- ルール ----

export interface RuleInput {
  readonly id: string
  readonly phase?: string
  readonly kind?: string
  readonly from?: string
  readonly to?: string
  readonly field?: string
  readonly only?: string
  /** allowed で使う、列に書いてよい値（「a|b」） */
  readonly values?: string
  /** 分類の ID（rule-groups.tsv の id）。空で外す */
  readonly group?: string
  readonly owner?: string
  readonly label?: string
  /** 効く節目の ID（「a|b」）。空で外す */
  readonly at?: string
  /** 節目で突きつけるチェック項目の文 */
  readonly check?: string
  /** このルールが生まれた元（台帳の行の ID。失敗の記録など。複数は「FL-1|FL-2」）。空で外す */
  readonly source?: string
  /** 束ねる前のルールの ID（「R-1|R-2」）。ミスの回数をその分も足して数える。空で外す */
  readonly merged_from?: string
}

const RULE_HEADER = 'id\tphase\tkind\tfrom\tto\tfield\tonly\tvalues\tgroup\towner\tlabel\n'

/** ルールが書かれているファイル（無ければ null） */
async function rulesetOf(dir: string, id: string): Promise<string | null> {
  const files = (await readdir(join(dir, RULESETS))).filter(f => f.endsWith('.tsv')).sort()
  for (const file of files) {
    const text = await readFile(join(dir, RULESETS, file), 'utf8')
    if (text.split(/\r?\n/).some(line => line.split('\t')[0] === id)) return `${RULESETS}/${file}`
  }
  return null
}

/** ルールを足す（create。.tadori/rulesets/rules.tsv に足す）か、書かれているファイルのまま直す */
export async function saveRule(dir: string, input: RuleInput, { create }: { create: boolean }): Promise<CommitResult> {
  const id = checkId(input.id, 'rule')
  const project = await loadProject(dir)
  const exists = project.rules.some(r => r.id === id)
  if (create && exists) throw new WriteRefused([t('Rule {id} already exists', { id })])
  if (!create && !exists) throw new WriteRefused([t('Rule {id} does not exist', { id })])
  // 判定しない文のルール（note）だけは、工程を空にしてよい
  const kind = input.kind ?? project.rules.find(r => r.id === id)?.kind
  const phaseOptional = kind === 'note'
  if (input.phase && !project.phases.some(p => p.id === input.phase)) throw new WriteRefused([t('The phase "{phase}" is not in the settings', { phase: input.phase })])
  if (input.phase === '' && !phaseOptional) throw new WriteRefused([t('A rule that checks needs a phase (only "note" rules may leave it empty)')])
  if (create && ((!input.phase && !phaseOptional) || !input.kind || !input.label)) throw new WriteRefused([t('A new rule needs phase, kind and label (a "note" rule needs only kind and label)')])
  // 生まれた元は台帳にある行だけ（推し量ってつながない）
  const unknownSources = sourcesOf({ source: input.source ?? '' }).filter(s => !project.items.some(i => i.id === s))
  if (unknownSources.length) throw new WriteRefused([t('source {id} is not in the ledger (add the failure row first, or use lesson_add)', { id: unknownSources.join(', ') })])
  // 束ねる前のルールは消してから束ねる（残すと同じミスを 2 つのルールで数える）
  const merged = (input.merged_from ?? '').split('|').map(s => s.trim()).filter(Boolean)
  if (merged.includes(id)) throw new WriteRefused([t('Rule {id} cannot be merged from itself', { id })])
  const stillRules = merged.filter(m => project.rules.some(r => r.id === m))
  if (stillRules.length) throw new WriteRefused([t('Rule {id}: {ids} in merged_from is still a rule. Remove it from the rulesets (its misses are counted under {id})', { id, ids: stillRules.join(', ') })])

  // 範囲が local の分類のルールは、git に入れないファイルに書く（その人とエージェントの間の約束は、チームの履歴に残さない）
  const isLocal = project.ruleGroups?.find(g => g.id === input.group)?.scope === 'local'
  const path = create ? `${RULESETS}/${isLocal ? LOCAL_RULESET : DEFAULT_RULESET}` : ((await rulesetOf(dir, id)) as string)
  if (path.endsWith(LOCAL_SUFFIX)) await ensureLocalIgnored(dir)
  const original = await readOr(join(dir, path), RULE_HEADER)
  const { id: _ignored, ...rest } = input
  const values = Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)) as Record<string, string>
  return writeChecked(dir, path, upsertRow(original, 'id', id, values), original, create ? t('Add rule {id}', { id }) : t('Edit rule {id}', { id }))
}

export async function removeRule(dir: string, rawId: string): Promise<CommitResult> {
  const id = checkId(rawId, 'rule')
  const path = await rulesetOf(dir, id)
  if (!path) throw new WriteRefused([t('Rule {id} does not exist', { id })])
  const original = await readFile(join(dir, path), 'utf8')
  return writeChecked(dir, path, removeRow(original, 'id', id) as string, original, t('Remove rule {id}', { id }))
}

// ---- 失敗からルールを育てる ----

export interface LessonInput {
  /** 失敗の記録（台帳の行）。kind は既定 FL */
  readonly failure: { readonly id: string; readonly title: string; readonly kind?: string; readonly source?: string; readonly refs?: readonly string[] }
  /** 次から節目で突きつける約束（note ルール）。at は必須（節目で読まれないと効かないため） */
  readonly rule: { readonly id: string; readonly label: string; readonly at: string; readonly check?: string; readonly group?: string; readonly owner?: string }
  /** 語で分かる失敗なら、機械で当てるルール（forbidden）も足す */
  readonly pattern?: { readonly id: string; readonly phase: string; readonly from: string; readonly field: string; readonly words: string; readonly label?: string }
}

/**
 * 失敗の記録と、そこから生まれたルールを 1 回で足す（1 つの commit）。
 * ルールの source 列に失敗の ID を書くので、ルールから失敗へ、失敗からルールへ辿れる。
 * 書けるかは、書いてから案件を読み直して確かめる（読めなければ全部を戻す）
 */
export async function addLesson(dir: string, input: LessonInput): Promise<CommitResult> {
  const failureId = checkId(input.failure.id, 'item')
  const ruleIds = [checkId(input.rule.id, 'rule'), ...(input.pattern ? [checkId(input.pattern.id, 'rule')] : [])]
  const project = await loadProject(dir)
  const problems: string[] = []
  if (project.items.some(i => i.id === failureId)) problems.push(t('{id} is already in the ledger (use update to change it)', { id: failureId }))
  if (!input.failure.title.trim()) problems.push(t('Write what failed in failure.title'))
  for (const id of ruleIds) if (project.rules.some(r => r.id === id)) problems.push(t('Rule {id} already exists', { id }))
  if (new Set(ruleIds).size < ruleIds.length) problems.push(t('rule.id and pattern.id must be different'))
  const known = new Set(project.items.map(i => i.id))
  const missing = (input.failure.refs ?? []).filter(r => !known.has(r))
  if (missing.length) problems.push(t('refs contains IDs that are not in the ledger: {ids} (do not link by guesswork; add those rows first)', { ids: joinList(missing) }))
  if (!input.rule.at.trim()) problems.push(t('rule.at is required: a lesson that is not read at a checkpoint does not take effect'))
  if (problems.length) throw new WriteRefused(problems)

  const itemsOriginal = await readFile(join(dir, PATHS.items), 'utf8')
  const items = upsertRow(itemsOriginal, 'id', failureId, {
    kind: input.failure.kind?.trim() || 'FL',
    title: input.failure.title.trim(),
    ...(input.failure.source ? { source: input.failure.source } : {}),
    ...(input.failure.refs?.length ? { refs: input.failure.refs.join('、') } : {}),
  })
  const isLocal = project.ruleGroups?.find(g => g.id === input.rule.group)?.scope === 'local'
  const rulesPath = `${RULESETS}/${isLocal ? LOCAL_RULESET : DEFAULT_RULESET}`
  if (isLocal) await ensureLocalIgnored(dir)
  const rulesOriginal = await readOr(join(dir, rulesPath), RULE_HEADER)
  const { rule, pattern } = input
  const withNote = upsertRow(rulesOriginal, 'id', rule.id, {
    phase: '', kind: 'note', label: rule.label, at: rule.at, source: failureId,
    ...(rule.check ? { check: rule.check } : {}), ...(rule.group ? { group: rule.group } : {}), ...(rule.owner ? { owner: rule.owner } : {}),
  })
  const rules = pattern
    ? upsertRow(withNote, 'id', pattern.id, { phase: pattern.phase, kind: 'forbidden', from: pattern.from, field: pattern.field, values: pattern.words, label: pattern.label || rule.label, source: failureId, ...(rule.owner ? { owner: rule.owner } : {}) })
    : withNote
  return writeCheckedFiles(dir, [
    { path: PATHS.items, next: items, original: itemsOriginal },
    { path: rulesPath, next: rules, original: rulesOriginal },
  ], t('Add lesson {id} and the rules it gave ({rules})', { id: failureId, rules: ruleIds.join(', ') }))
}

// ---- 人の表 ----

export interface MemberInput {
  readonly name: string
  readonly git?: string
  readonly roles?: readonly string[]
}

/** 人の表（.tadori/members.tsv）に足すか直す。表が無ければ作る */
export async function saveMember(dir: string, input: MemberInput): Promise<CommitResult> {
  const name = checkId(input.name, 'member')
  const original = await readOr(join(dir, MEMBERS), 'name\tgit\troles\n')
  const values: Record<string, string> = {
    ...(input.git !== undefined ? { git: input.git } : {}),
    ...(input.roles !== undefined ? { roles: input.roles.flatMap(r => ownersOf(r)).join('・') } : {}),
  }
  return writeChecked(dir, MEMBERS, upsertRow(original, 'name', name, values), null, t('Update {name} in the people table', { name }))
}

export async function removeMember(dir: string, rawName: string): Promise<CommitResult> {
  const name = checkId(rawName, 'member')
  const original = await readOr(join(dir, MEMBERS), '')
  const next = original ? removeRow(original, 'name', name) : null
  if (next === null) throw new WriteRefused([t('{name} is not in the people table', { name })])
  return writeChecked(dir, MEMBERS, next, original, t('Remove {name} from the people table', { name }))
}
