// プロダクト → プロジェクト → WBS（Finder の列表示）。MVP では開いている案件 1 つを出す
import { t } from './i18n.js'
import { NO_ISSUE, hasMixedIssues, issueKeyOf, issueSelectHtml, issueTagHtml, issuesOf, selectIssue, selectedIssue } from './issues.js'
import { api, chip, day, esc, fullDate, ICON_INFO, isDoneStatus, isMine, lateColor, lateDays, messageOf, shortDate, toast, toastCommit, within, personChips, kindLabel } from './util.js'

/** @typedef {import('./types').ProjectState} ProjectState */
/** @typedef {import('./types').Task} Task */

let wbsFilter = 'all'
let wbsSort = 'wbs'
const GROUP_KEY = 'tadori.wbs.group'
/** @type {Set<string>} */
const closed = new Set() // 閉じている工程・課題（描き直しても開閉を保つ）

/** 並べ方（工程ごと・課題ごと）。開き直しても残す。保存できない環境では工程ごと @returns {'phase' | 'issue'} */
function readGroup() {
  try { return localStorage.getItem(GROUP_KEY) === 'issue' ? 'issue' : 'phase' } catch { return 'phase' }
}
/** @param {'phase' | 'issue'} group */
function writeGroup(group) {
  // 保存できない環境（プライベートウィンドウなど）では、この画面を開いているあいだだけ効けばよい
  try { localStorage.setItem(GROUP_KEY, group) } catch { /* 上の理由で握る */ }
}

/** @type {Record<string, { label: string, cmp: (state: ProjectState) => (a: Task, b: Task) => number }>} */
const SORTS = {
  wbs: { label: 'By WBS number', cmp: () => (a, b) => a.id.localeCompare(b.id) },
  start: { label: 'By start date', cmp: () => (a, b) => (a.start ? day(a.start) : Infinity) - (b.start ? day(b.start) : Infinity) },
  end: { label: 'By end date', cmp: () => (a, b) => (a.end ? day(a.end) : Infinity) - (b.end ? day(b.end) : Infinity) },
  // 担当の名前順。担当の無いタスクは最後
  owner: { label: 'By owner', cmp: () => (a, b) => (a.owner ? 0 : 1) - (b.owner ? 0 : 1) || (a.owner ?? '').localeCompare(b.owner ?? '') },
  status: { label: 'By status', cmp: state => (a, b) => state.statuses.findIndex(s => s.id === a.status) - state.statuses.findIndex(s => s.id === b.status) },
}

/**
 * 期間の入ったタスクの、最初の開始日と最後の終了日（読み込みで start と end はかならずそろって入る）
 * @param {readonly Task[]} dated 期間の入ったタスク（1 件以上）
 */
const spanOf = dated => ({
  start: /** @type {string} */ (dated.map(t => t.start).sort().at(0)),
  end: /** @type {string} */ (dated.map(t => t.end).sort().at(-1)),
})

/**
 * @param {ProjectState} state
 * @param {Task} task
 * @param {boolean} [showIssue] 名前の前に課題の ID を添えるか（課題の違う行が混ざる工程ごとの並びで）
 */
function taskRow(state, task, showIssue = false) {
  const current = state.statuses.find(s => s.id === task.status)
  const options = state.statuses.map(s => `<option value="${esc(s.id)}" ${s.id === task.status ? 'selected' : ''}>${esc(s.name)}</option>`).join('')
  const late = lateDays(state, task)
  // 終わったタスクは色を付けない。終わっていないタスクは青、遅れるほど赤へ
  const color = isDoneStatus(state, task.status) ? 'transparent' : lateColor(late)
  const lateText = late ? `<span class="late" style="color:${color}">${esc(t('{n} days late', { n: late }))}</span>` : ''
  // 読み込みで start と end はかならずそろって入る
  const dates = task.start ? `${shortDate(task.start)}–${shortDate(/** @type {string} */ (task.end))}` : esc(t('No dates'))
  return `<div class="wbs-task" id="task-${esc(task.id)}" style="--row-color:${color}">
    <span class="tid">${esc(task.id)}</span>
    <span>${showIssue && task.issue ? issueTagHtml(state, task.issue) : ''}${esc(task.name)}${lateText}</span>
    <span class="owner">${personChips(task.owner)}</span>
    <select class="status-select tone-${current?.tone ?? 'none'}" data-task="${esc(task.id)}" aria-label="${esc(t('Status of {id}', { id: task.id }))}">${options}</select>
    <span class="dates">${dates}</span>
  </div>`
}

/** 予定の表の呼び名（案件の project.tsv の schedule_label。書かなければ「WBS」） @param {ProjectState} state */
const scheduleName = state => state.project.scheduleLabel || t('WBS')

/**
 * 予定の表が無い案件の骨組み：工程ごとに、ルールの数・台帳の行（種類ごと）・漏れ・承認待ちを並べる。
 * 台帳の行は、その工程のルールが見る種類（from・to）の行を数える。点数や割合は出さない
 * @param {ProjectState} state
 */
function phaseOutlineHtml(state) {
  const rows = state.gates.map(gate => {
    const kinds = [...new Set(gate.rules.flatMap(r => [r.from, r.to]).filter(Boolean))]
    const counts = kinds.map(kind => `<span class="kind-count">${esc(kindLabel(kind))}<b>${state.items.filter(i => i.kind === kind).length}</b></span>`).join('')
    const leaks = gate.leaks.length ? chip('hole', esc(t('Gaps: {n}', { n: gate.leaks.length }))) : ''
    const pending = gate.pendingApprovals.length ? chip('wait', esc(t('Pending approval: {n}', { n: gate.pendingApprovals.length }))) : ''
    const met = gate.rules.length && !gate.leaks.length && !gate.pendingApprovals.length ? chip('ok', esc(t('Met'))) : ''
    const noRules = gate.rules.length ? '' : chip('', esc(t('No rules')))
    return `<a class="phase-outline-row" href="#phases">
      <span class="phase-outline-name">${esc(gate.phase.name)}</span>
      <span class="phase-outline-state">${leaks}${pending}${met}${noRules}</span>
      <span class="phase-outline-kinds">${counts || `<span class="cond">${esc(t('No ledger kinds checked'))}</span>`}</span>
      <span class="count-badge">${esc(t('{n} rules', { n: gate.rules.length }))}</span>
    </a>`
  }).join('')
  return `<div class="note">${ICON_INFO}<span>${esc(t('There is no {schedule} yet. Put ledger/wbs.tsv in the project and the plan for each phase appears here.', { schedule: scheduleName(state) }))}</span></div>
    <div class="phase-outline">${rows}</div>`
}

/**
 * 工程ごとの箱を並べる。prefix は課題の中に置くときの開閉の鍵の頭（課題ごとに開閉を分ける）
 * @param {ProjectState} state
 * @param {readonly Task[]} tasks 絞り込んだあとのタスク
 * @param {string} prefix
 * @param {boolean} showIssue 行に課題の ID を添えるか
 */
function phaseGroupsHtml(state, tasks, prefix, showIssue) {
  return state.phases.map(phase => {
    const inPhase = tasks.filter(t => t.phase === phase.id)
    if (!inPhase.length) return ''
    const key = `${prefix}${phase.id}`
    const visible = inPhase.filter(t => wbsFilter === 'all' || t.status === wbsFilter).sort(SORTS[wbsSort].cmp(state))
    const open = inPhase.filter(t => !isDoneStatus(state, t.status))
    const worst = open.length ? Math.max(...open.map(t => lateDays(state, t))) : 0
    // 色の印だけで遅れを伝えないよう、遅れていれば「N 日遅れ」の文字も出す
    const dot = open.length ? lateColor(worst) : 'var(--ok)'
    const dated = inPhase.filter(t => t.start)
    const range = dated.length ? `${shortDate(spanOf(dated).start)} – ${shortDate(spanOf(dated).end)}` : ''
    return `<details class="wbs-phase" data-group-key="${esc(key)}" ${closed.has(key) ? '' : 'open'}>
      <summary><span class="tw">›</span><span class="late-dot" style="background:${dot}" aria-hidden="true"></span>${esc(phase.name)}${worst > 0 ? `<span class="late" style="color:${dot}">${esc(t('{n} days late', { n: worst }))}</span>` : ''}<span class="count">${visible.length}/${inPhase.length}</span><span class="dates">${range}</span></summary>
      ${visible.length ? visible.map(t => taskRow(state, t, showIssue)).join('') : `<div class="wbs-task muted"><span></span><span>${esc(t('No matching tasks'))}</span></div>`}
    </details>`
  }).join('')
}

/**
 * 課題 1 つ分の箱（課題 → 工程 → タスク）
 * @param {ProjectState} state
 * @param {{ id: string, name: string }} issue
 * @param {readonly Task[]} tasks その課題のタスク
 */
function issueGroupHtml(state, issue, tasks) {
  const key = `issue:${issue.id}`
  const label = issue.id === NO_ISSUE ? '' : `<span class="mono">${esc(issue.id)}</span>`
  return `<details class="wbs-issue-group" data-issue="${esc(issue.id)}" data-group-key="${esc(key)}" ${closed.has(key) ? '' : 'open'}>
    <summary><span class="tw">›</span>${label}<span class="wbs-issue-name">${esc(issue.name)}</span><span class="count">${tasks.length}</span></summary>
    ${phaseGroupsHtml(state, tasks, `${issue.id}/`, false)}
  </details>`
}

/**
 * プロジェクトの見出しの下に出す、課題の一覧と件数（押すとその課題で絞る。もう一度押すと外す）
 * @param {ProjectState} state
 */
function issueListHtml(state) {
  if (!hasMixedIssues(state.tasks)) return ''
  const chips = issuesOf(state, state.tasks).map(i => `<button type="button" class="wbs-issue-chip${i.id === selectedIssue() ? ' on' : ''}" data-issue="${esc(i.id)}" aria-pressed="${i.id === selectedIssue()}" title="${esc(t('Show only the tasks of this issue'))}">${i.id === NO_ISSUE ? '' : `<span class="mono">${esc(i.id)}</span>`}<span>${esc(i.name)}</span><span class="count">${i.count}</span></button>`).join('')
  return `<div class="wbs-issues" role="group" aria-label="${esc(t('Issues in this project'))}">${chips}</div>`
}

/** @param {ProjectState} state */
function wbsHtml(state) {
  // 予定の表（ledger/wbs.tsv）が無い・空の案件は、工程ごとの骨組みを出す（画面がほぼ空にならないように）
  if (!state.tasks.length) return phaseOutlineHtml(state)
  const statusOptions = state.statuses.map(s => `<option value="${esc(s.id)}" ${s.id === wbsFilter ? 'selected' : ''}>${esc(s.name)}</option>`).join('')
  const sortOptions = Object.entries(SORTS).map(([k, v]) => `<option value="${k}" ${k === wbsSort ? 'selected' : ''}>${esc(t(v.label))}</option>`).join('')
  const group = readGroup()
  // 上の帯の担当と、課題の絞り込みで絞る（WBS の担当は人の名前）
  const mine = state.tasks.filter(task => isMine(state, task.owner))
  const mixed = hasMixedIssues(state.tasks)
  const shown = mine.filter(task => !mixed || selectedIssue() === 'all' || issueKeyOf(task) === selectedIssue())
  const groups = mixed && group === 'issue'
    ? issuesOf(state, shown).map(issue => issueGroupHtml(state, issue, shown.filter(task => issueKeyOf(task) === issue.id))).join('')
    : phaseGroupsHtml(state, shown, '', mixed)
  const issueFilter = mixed ? issueSelectHtml(state, 'wbs-issue') : ''
  const groupSeg = mixed ? `<div class="seg" role="group" aria-label="${esc(t('How to group'))}">
        <button type="button" data-wbs-group="phase" aria-pressed="${group === 'phase'}" class="${group === 'phase' ? 'on' : ''}">${esc(t('By phase'))}</button>
        <button type="button" data-wbs-group="issue" aria-pressed="${group === 'issue'}" class="${group === 'issue' ? 'on' : ''}" title="${esc(t('Split the tasks by issue, then by phase'))}">${esc(t('By issue'))}</button>
      </div>` : ''
  // statuses.tsv に無い状態は「始まっていて、終わっていない」と数えられるので、上で知らせる
  const unknown = (state.unknownStatuses ?? []).map(u => `<span class="status-unknown">${chip('hole', esc(u.status || t('(empty)')))} ${u.taskIds.map(id => `<code>${esc(id)}</code>`).join(' ')}</span>`).join('')
  const unknownNote = unknown ? `<div class="note warn">${ICON_INFO}<span>${esc(t('These statuses are not in .tadori/statuses.tsv, so they count as started and not done. Add them there (the 1st row means not started yet, tone ok means done).'))}<span class="status-unknown-list">${unknown}</span></span></div>` : ''
  return `${unknownNote}<div class="toolbar">
      <label>${esc(t('Status'))}<select id="wbs-filter"><option value="all">${esc(t('All'))}</option>${statusOptions}</select></label>
      <label>${esc(t('Sort'))}<select id="wbs-sort">${sortOptions}</select></label>
      ${issueFilter}${groupSeg}
      <span class="spacer"></span>
      <button type="button" class="btn-ghost" id="wbs-open-all">${esc(t('Expand all'))}</button>
      <button type="button" class="btn-ghost" id="wbs-close-all">${esc(t('Collapse all'))}</button>
    </div>${groups || `<div class="note">${ICON_INFO}<span>${esc(t('No tasks match (the owner filter in the top bar may be hiding them).'))}</span></div>`}`
}

/**
 * @param {HTMLElement} view
 * @param {ProjectState} state
 * @param {() => Promise<void>} reload
 * @param {string} [highlightId]
 */
export function renderWbs(view, state, reload, highlightId) {
  // 指された行（ID で開く・URL の #browse-W-03）が閉じた工程にあれば開いておく
  const target = state.tasks.find(t => t.id === highlightId)
  if (target) {
    closed.delete(target.phase)
    closed.delete(`issue:${issueKeyOf(target)}`)
    closed.delete(`${issueKeyOf(target)}/${target.phase}`)
  }
  const dated = state.tasks.filter(t => t.start)
  const period = dated.length ? esc(t('Planned {start} – {end}', { start: fullDate(spanOf(dated).start), end: fullDate(spanOf(dated).end) })) : esc(t('No planned dates'))
  view.innerHTML = `
    <h1>${esc(t('Product'))}</h1>
    <p class="lede">${esc(state.tasks.length ? t('Choose a project to open the outline of its {schedule}. In the MVP, the one project given at startup is shown.', { schedule: scheduleName(state) }) : t('Choose a project to see each phase: its rules, ledger rows, gaps and pending approvals.'))}</p>
    <div class="browser">
      <div class="col" role="group" aria-label="${esc(t('Project'))}"><div class="col-head">${esc(t('Project'))}<span>1</span></div>
        <button class="item" aria-current="true"><span class="body"><span class="title">${esc(state.project.name)}</span><span class="meta">${period}</span></span><span class="chev">›</span></button>
      </div>
      <div class="col wide"><div class="col-head">${esc(state.tasks.length ? t('{schedule} · outline', { schedule: scheduleName(state) }) : t('Phases · outline'))}</div>
        <div class="wbs"><div class="wbs-head"><div><h3>${esc(state.project.name)}</h3><div class="meta">${period}</div>${issueListHtml(state)}</div>
          <a class="btn-primary" href="#phases" style="text-decoration:none;white-space:nowrap">${esc(t('Open remaining work →'))}</a></div>
          ${wbsHtml(state)}
        </div>
      </div>
    </div>`
  const rerender = () => renderWbs(view, state, reload)
  if (target) {
    const row = view.querySelector(`#task-${CSS.escape(target.id)}`)
    row?.scrollIntoView({ block: 'center' })
    row?.classList.add('flash-row')
  }
  if (!state.tasks.length) return
  const filterSelect = /** @type {HTMLSelectElement} */ (within(view, '#wbs-filter'))
  filterSelect.addEventListener('change', () => { wbsFilter = filterSelect.value; rerender() })
  const sortSelect = /** @type {HTMLSelectElement} */ (within(view, '#wbs-sort'))
  sortSelect.addEventListener('change', () => { wbsSort = sortSelect.value; rerender() })
  within(view, '#wbs-open-all').addEventListener('click', () => { closed.clear(); rerender() })
  const groupBoxes = /** @type {NodeListOf<HTMLDetailsElement>} */ (view.querySelectorAll('[data-group-key]'))
  // すべて閉じる：いま出ている箱（工程・課題）を全部閉じる
  within(view, '#wbs-close-all').addEventListener('click', () => { groupBoxes.forEach(d => closed.add(d.dataset.groupKey ?? '')); rerender() })
  groupBoxes.forEach(d => d.addEventListener('toggle', event => {
    if (event.target !== d) return // 中の箱の開閉は、その箱が受ける
    const key = d.dataset.groupKey ?? ''
    if (d.open) closed.delete(key); else closed.add(key)
  }))
  const issueSelect = /** @type {HTMLSelectElement | null} */ (view.querySelector('#wbs-issue'))
  issueSelect?.addEventListener('change', () => { selectIssue(issueSelect.value); rerender() })
  const issueChips = /** @type {NodeListOf<HTMLElement>} */ (view.querySelectorAll('.wbs-issue-chip'))
  issueChips.forEach(b => b.addEventListener('click', () => {
    const id = b.dataset.issue ?? 'all'
    selectIssue(selectedIssue() === id ? 'all' : id)
    rerender()
  }))
  const groupButtons = /** @type {NodeListOf<HTMLElement>} */ (view.querySelectorAll('[data-wbs-group]'))
  groupButtons.forEach(b => b.addEventListener('click', () => {
    writeGroup(b.dataset.wbsGroup === 'issue' ? 'issue' : 'phase')
    rerender()
  }))
  const statusSelects = /** @type {NodeListOf<HTMLSelectElement>} */ (view.querySelectorAll('.status-select'))
  statusSelects.forEach(s => s.addEventListener('change', async () => {
    const taskId = s.dataset.task ?? ''
    try {
      const { commit } = await api(`/api/tasks/${encodeURIComponent(taskId)}/status`, { method: 'PUT', body: { status: s.value } })
      toastCommit(t('the status of {id}', { id: taskId }), commit)
      await reload()
    } catch (error) {
      toast(messageOf(error))
    }
  }))
}
