// 課題（wbs.tsv の issue 列が指す台帳の行）でタスクと漏れを分ける・絞るための共通の道具。
// プロダクトの WBS と残課題の画面で、同じ選び方・同じ絞り込みの値を使う
import { t } from './i18n.js'
import { esc } from './util.js'

/** @typedef {import('./types').ProjectState} ProjectState */
/** @typedef {import('./types').Task} Task */

/** 課題の付いていないタスク・漏れを指す値（課題の ID には使われない） */
export const NO_ISSUE = '-'

/** いま選んでいる課題（'all' はすべて）。画面を移っても同じ課題で絞ったままにする */
let selected = 'all'
export const selectedIssue = () => selected
/** @param {string} id */
export const selectIssue = id => { selected = id }

/** @param {Task} task */
export const issueKeyOf = task => task.issue || NO_ISSUE

/**
 * 課題の短い名前（台帳の行の short 列。無ければ題）。台帳に無い ID は空
 * @param {ProjectState} state
 * @param {string} id
 */
export function issueName(state, id) {
  if (id === NO_ISSUE) return t('Rows without an issue')
  const item = state.items.find(i => i.id === id)
  return item ? (item.fields.short || item.title) : ''
}

/**
 * タスクに出てくる課題と件数。WBS 番号の順に初めて出た順。課題の無いタスクは最後にまとめる
 * @param {ProjectState} state
 * @param {readonly Task[]} tasks
 * @returns {{ id: string, name: string, count: number }[]}
 */
export function issuesOf(state, tasks) {
  const ids = [...new Set([...tasks].sort((a, b) => a.id.localeCompare(b.id)).map(issueKeyOf))]
  const ordered = [...ids.filter(id => id !== NO_ISSUE), ...ids.filter(id => id === NO_ISSUE)]
  return ordered.map(id => ({ id, name: issueName(state, id), count: tasks.filter(task => issueKeyOf(task) === id).length }))
}

/** 課題の違うタスクが混ざっているか（混ざっていなければ、課題の一覧も絞り込みも出さない） @param {readonly Task[]} tasks */
export const hasMixedIssues = tasks => tasks.some(task => task.issue) && new Set(tasks.map(issueKeyOf)).size > 1

/**
 * 課題で絞る選択（プロダクトの WBS と残課題で同じ形）
 * @param {ProjectState} state
 * @param {string} id select の id
 */
export function issueSelectHtml(state, id) {
  const options = issuesOf(state, state.tasks).map(i => `<option value="${esc(i.id)}" ${i.id === selected ? 'selected' : ''}>${esc(i.id === NO_ISSUE ? i.name : `${i.id} ${i.name}`)}</option>`).join('')
  return `<label>${esc(t('Issue'))}<select id="${esc(id)}"><option value="all">${esc(t('All'))}</option>${options}</select></label>`
}

/** 行に添える課題の ID（名前は title に） @param {ProjectState} state @param {string} id */
export const issueTagHtml = (state, id) => `<span class="task-issue mono" title="${esc(issueName(state, id))}">${esc(id)}</span>`

/** @type {WeakMap<ProjectState, Map<string, readonly string[]>>} */
const itemIssueCache = new WeakMap()

/**
 * 台帳の行がどの課題の行か。その行から refs（上流への線）をたどり、
 * 課題の行そのもの、または課題の付いた WBS のタスクに着いたら、その課題とする。
 * どこにも着かなければ「課題なし」。1 つの行が複数の課題に着くこともある
 * @param {ProjectState} state
 * @param {string} itemId
 * @returns {readonly string[]}
 */
export function issuesOfItem(state, itemId) {
  const cache = itemIssueCache.get(state) ?? new Map()
  itemIssueCache.set(state, cache)
  const hit = cache.get(itemId)
  if (hit) return hit
  const issueIds = new Set(state.tasks.flatMap(task => (task.issue ? [task.issue] : [])))
  const taskIssue = new Map(state.tasks.flatMap(task => (task.issue ? [[task.id, task.issue]] : [])))
  const refsOf = new Map(state.items.map(item => [item.id, item.refs]))
  /** @type {Set<string>} */
  const found = new Set()
  const seen = new Set([itemId])
  const queue = [itemId]
  while (queue.length) {
    const id = /** @type {string} */ (queue.shift())
    if (issueIds.has(id)) found.add(id)
    const viaTask = taskIssue.get(id)
    if (viaTask) found.add(viaTask)
    for (const ref of refsOf.get(id) ?? []) {
      if (seen.has(ref)) continue
      seen.add(ref)
      queue.push(ref)
    }
  }
  const result = found.size ? [...found].sort() : [NO_ISSUE]
  cache.set(itemId, result)
  return result
}
