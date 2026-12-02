import './i18n.js'
import {
  appendCheckpoint, checklistOf, checkpointsOf, joinList, CHECKPOINT_RESULTS, coverageOf, loadProject, readCheckpointLog, repoStagedTarget, stagedDigest,
  sourcesOf, STAGED_CHECKPOINT, t, type CheckpointAnswer, type CheckpointWritten, type Coverage, type MergedMisses, type Project, type Rule,
} from '@tadori/core'
import { rememberRepo } from './staged-diff.js'
import { localToday, mergedMisses, MISS_DAYS } from './state.js'

/**
 * 工程の節目のチェック（MCP の checkpoint・checkpoint_record と、CLI の tadori checkpoint が同じものを使う）。
 * 節目に効くルールを項目として突きつけ、全部に結果と根拠の場所があるときだけ記録する。
 * 「先へ進めない」は tadori だけでは止められないので、verify を git の pre-commit やエージェントのフックから呼んでもらう
 */

export interface CheckpointTarget {
  readonly at: string
  /** WBS のタスク ID か台帳の ID。コミット前の節目では使わない（stage してある変更が対象） */
  readonly target?: string
  /** コミット前の節目で、案件とは別のリポジトリの stage を対象にするとき、その絶対パス */
  readonly repo?: string
  /** 何の課題の作業か（記録するときだけ使う。台帳か WBS の ID） */
  readonly issue?: string
}

/** 節目の一覧と、それぞれに効くルールの数 */
export async function checkpointListText(dir: string): Promise<string> {
  const project = await loadProject(dir)
  const lines = checkpointsOf(project).map(c => t('- {id} ({name}): {count} rules', { id: c.id, name: c.name, count: checklistOf(project.rules, c.id).length }))
  return [t('Checkpoints (rules apply through the at column of the rulesets):'), ...lines].join('\n')
}

/** 対象を決める（コミット前は stage の印。stage が空なら null）。repo を渡されたら、そのリポジトリの stage を見る */
async function resolveTarget(dir: string, request: CheckpointTarget): Promise<{ target: string | null; problem?: string }> {
  const repo = (request.repo ?? '').trim()
  if (repo && request.at !== STAGED_CHECKPOINT) return { target: null, problem: t('repo is only for {at}', { at: STAGED_CHECKPOINT }) }
  if (repo) return repoStagedTarget(repo)
  if (request.at === STAGED_CHECKPOINT) return { target: await stagedDigest(dir) }
  return { target: (request.target ?? '').trim() }
}

/** 記録の様子を 1 文にする */
function coverageText(coverage: Coverage): string {
  if (!coverage.recorded) return t('There is no record yet for this target (rules to check: {ids})', { ids: coverage.missing.join(', ') })
  if (coverage.missing.length) return t('The last record did not check: {ids} (rules added since then). Check them and record again', { ids: coverage.missing.join(', ') })
  if (coverage.open.length) return t('The last record has misses not fixed yet: {ids}', { ids: coverage.open.join(', ') })
  return t('There is a record that checked every applicable rule')
}

/** 「この 30 日で N 回ミス・最後 日付（束ねる前の ID を含む）」。ミスが無ければ空 */
function missText(misses: MergedMisses | undefined): string {
  if (!misses) return ''
  const included = misses.included.length ? t(' (including {ids})', { ids: joinList(misses.included) }) : ''
  return t(' [missed {count} times in {days} days, last {last}{included}]', { count: misses.count, days: MISS_DAYS, last: misses.last, included })
}

/** そのルールが生まれた失敗の行と、その行が refs で指す行の題（元の事例を、チェックの瞬間に見せるため） */
function originLines(project: Project, rule: Rule): string[] {
  const titleOf = (id: string) => project.items.find(i => i.id === id)
  return sourcesOf(rule).flatMap(id => {
    const item = titleOf(id)
    if (!item) return []
    const refs = item.refs.flatMap(ref => { const r = titleOf(ref); return r ? [`      ${t('refers to {id} {title}', { id: r.id, title: r.title })}`] : [] })
    return [`    ${t('Past case: {id} {title}', { id: item.id, title: item.title })}`, ...refs]
  })
}

/**
 * その節目で突きつける項目の一覧（いまの記録の様子つき）。
 * ミスを見つけたことのあるルールには回数と最後の日を、失敗から生まれたルールには元の事例の題を添える（重さをその場で伝えるため。点数にはしない）
 */
export async function checklistText(dir: string, request: CheckpointTarget, today = localToday()): Promise<string> {
  const project = await loadProject(dir)
  const items = checklistOf(project.rules, request.at)
  if (!checkpointsOf(project).some(c => c.id === request.at)) return t('The checkpoint "{at}" is not defined ({allowed})', { at: request.at, allowed: checkpointsOf(project).map(c => c.id).join(' / ') })
  if (!items.length) return t('No rule applies at the checkpoint {at}', { at: request.at })
  const { target, problem } = await resolveTarget(dir, request)
  if (problem) return problem
  const log = await readCheckpointLog(dir)
  const misses = mergedMisses(project, log, today)
  const lines = [
    t('Check each item at {at}. For each, record ok / na / fixed / open and where you checked (file:line or ledger ID) with checkpoint_record:', { at: request.at }),
    ...items.flatMap(i => {
      const rule = project.rules.find(r => r.id === i.rule) as Rule
      return [`- ${i.rule}${missText(misses[i.rule])}: ${i.check}`, ...originLines(project, rule)]
    }),
  ]
  if (target) lines.push('', t('Target: {target}', { target }), coverageText(coverageOf(project.rules, request.at, target, log)))
  return lines.join('\n')
}

/** 記録する（項目が欠けていれば core が WriteRefused で断る） */
export async function recordCheckpoint(
  dir: string, request: CheckpointTarget & { readonly who: string; readonly answers: readonly CheckpointAnswer[] }, reposFile?: string,
): Promise<CheckpointWritten> {
  const written = await appendCheckpoint(dir, request)
  // 別のリポジトリの記録なら、画面で差分を見せられるように、その場所をこの PC に覚える（覚えられなくても記録は済んでいる）
  const repo = (request.repo ?? '').trim()
  if (repo) await rememberRepo(written.target, repo, reposFile).catch(() => undefined)
  return written
}

export interface Verified {
  readonly ok: boolean
  readonly text: string
}

/**
 * 通ってよいか。最後の記録が、いま効くルールをすべて当てていて、未対応のミスが無ければ通る。
 * コミット前は、stage が空（記録のファイルだけの commit も含む）なら通す
 */
export async function verifyCheckpoint(dir: string, request: CheckpointTarget): Promise<Verified> {
  const project = await loadProject(dir)
  const { target, problem } = await resolveTarget(dir, request)
  if (problem) return { ok: false, text: problem }
  if (request.at === STAGED_CHECKPOINT && target === null) return { ok: true, text: t('Nothing to check: nothing is staged') }
  if (!target) return { ok: false, text: t('Give the target: the WBS task ID or ledger ID this check is for') }
  if (!checklistOf(project.rules, request.at).length) return { ok: true, text: t('No rule applies at the checkpoint {at}', { at: request.at }) }
  const coverage = coverageOf(project.rules, request.at, target, await readCheckpointLog(dir))
  const ok = coverage.recorded && !coverage.missing.length && !coverage.open.length
  const how = ok ? '' : `\n${t('Read the items with checkpoint (MCP) or tadori checkpoint --at {at}, check each one, and record with checkpoint_record', { at: request.at })}`
  return { ok, text: `${coverageText(coverage)}${how}` }
}

/** MCP の入力から答えの並びを作る（形が違う行は、空の値にして core の検査に断らせる） */
export function answersOf(value: unknown): CheckpointAnswer[] {
  if (!Array.isArray(value)) return []
  return value.map(v => {
    const row = (v ?? {}) as Record<string, unknown>
    const s = (x: unknown) => (typeof x === 'string' ? x : '')
    return { rule: s(row.rule), result: s(row.result), where: s(row.where), ...(s(row.note) ? { note: s(row.note) } : {}) }
  })
}

export const RESULT_VALUES = CHECKPOINT_RESULTS
