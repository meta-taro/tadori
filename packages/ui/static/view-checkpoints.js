// 節目の確かめの記録（.tadori/checkpoint-log.tsv）。1 行 = 1 回の確かめを新しい順に流し、押すと当てたルールと根拠が開く
import { t } from './i18n.js'
import { api, chip, esc, getWho, messageOf, personChips, sourcesOf, toast, webUrl } from './util.js'
import { diffHtml } from './view-doc.js'

/** @typedef {import('./types').ProjectState} ProjectState */
/** @typedef {ProjectState['checkpointLog'][number]} CheckpointRow */

/** まとめの行の rule の値（core の SUMMARY_RULE と同じ） */
const SUMMARY_RULE = '*'
/** コミット前の節目（対象は stage の印） */
const STAGED = 'before-commit'

/**
 * 1 回の確かめ
 * @typedef {{ run: string, when: string, who: string, at: string, target: string, ruleset: string, issue: string, rows: CheckpointRow[] }} Run
 */

/** 書いた順の行を、回ごとにまとめる（新しい回が上） @param {readonly CheckpointRow[]} log @returns {Run[]} */
export function runsOf(log) {
  /** @type {Map<string, Run>} */
  const runs = new Map()
  for (const row of log) {
    const run = runs.get(row.run) ?? { run: row.run, when: row.when, who: row.who, at: row.at, target: row.target, ruleset: row.ruleset, issue: row.issue ?? '', rows: [] }
    if (row.rule !== SUMMARY_RULE) run.rows.push(row)
    runs.set(row.run, run)
  }
  return [...runs.values()].reverse()
}

/** 結果ごとの数 @param {Run} run */
const countsOf = run => {
  const n = (/** @type {string} */ result) => run.rows.filter(r => r.result === result).length
  return { total: run.rows.length, fixed: n('fixed'), open: n('open') }
}

/** 結果の一言と色 @param {Run} run */
function resultOf(run) {
  const { total, fixed, open } = countsOf(run)
  if (!fixed && !open) return { tone: 'ok', text: t('All {n} applicable rules OK', { n: total }) }
  const misses = fixed + open
  if (open) return { tone: 'hole', text: t('{misses} of {n} missed → not fixed ({open})', { misses, n: total, open }) }
  return { tone: 'wait', text: t('{misses} of {n} missed → fixed', { misses, n: total }) }
}

/** @param {ProjectState} state */
const checkpointName = state => (/** @type {string} */ at) => state.checkpoints.find(c => c.id === at)?.name ?? at

/** 対象の読み方（工程・タスクの名前。コミット前は stage の印） @param {ProjectState} state @param {Run} run */
function targetOf(state, run) {
  if (run.at === STAGED) {
    // 別のリポジトリの記録は「フォルダ名@tree」
    const at = run.target.lastIndexOf('@')
    const name = at > 0 ? run.target.slice(0, at) : ''
    const digest = run.target.slice(at + 1, at + 9)
    return { id: '', label: name ? t('Staged change of {name} ({digest})', { name, digest }) : t('Staged change ({digest})', { digest }) }
  }
  const task = state.tasks.find(x => x.id === run.target)
  const item = state.items.find(i => i.id === run.target)
  const phase = task ? state.phases.find(p => p.id === task.phase)?.name : ''
  return { id: run.target, label: [phase, task?.name ?? item?.title ?? ''].filter(Boolean).join(' / ') }
}

const RESULT_LABEL = /** @type {Record<string, [string, string]>} */ ({
  ok: ['ok', 'Checked'], na: ['none', 'Not applicable'], fixed: ['wait', 'Miss → fixed'], open: ['hole', 'Miss → not fixed'],
})

/** URL の終わりとみなす文字（空白・山かっこ・引用符・全角の閉じかっこと句読点） */
const URL_PART = /(https?:\/\/[^\s<>"'）」』、。]+)/

/**
 * 文の中の URL をリンクにする（MR やレビューの結果の URL を、記録から開けるように）。http・https だけ
 * @param {string} text
 */
export function linkedHtml(text) {
  return String(text ?? '').split(URL_PART).map((part, i) => {
    const url = i % 2 ? webUrl(part) : ''
    return url ? `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer" data-external>${esc(part)}</a>` : esc(part)
  }).join('')
}

/** 差分の欄（別のリポジトリのコミット前の記録だけ。中身は押したときに読む） @param {Run} run */
const diffBox = run => (run.at === STAGED && run.target.lastIndexOf('@') > 0
  ? `<div class="cp-diff"><button type="button" class="btn-ghost" data-diff-run="${esc(run.run)}">${esc(t('Show the diff'))}</button><div class="cp-diff-body"></div></div>`
  : '')

/** 差分を読んで欄に出す（server がその PC のリポジトリから読む。保存しない） @param {HTMLElement} button */
async function showDiff(button) {
  const body = button.parentElement?.querySelector('.cp-diff-body')
  if (!(body instanceof HTMLElement)) return
  body.innerHTML = `<p class="cond">${esc(t('Reading...'))}</p>`
  try {
    /** @type {{ state: string, message: string, diff: string }} */
    const diff = await api(`/api/staged-diff?run=${encodeURIComponent(button.dataset.diffRun ?? '')}`)
    const tone = diff.state === 'staged' || diff.state === 'committed' ? 'ok' : 'wait'
    body.innerHTML = `<p>${chip(tone, esc(diff.message))}</p>${diff.diff ? diffHtml(diff.diff) : ''}`
  } catch (error) {
    body.innerHTML = `<p class="cond">${esc(messageOf(error))}</p>`
  }
}

/** 人が証拠を見た印（信号の青）。画面を描くたびに state から入れ、［見た］を押したら足す */
let seenRows = /** @type {ProjectState['checkpointSeen']} */ ([])

/** その回のそのルールを見た人の印 @param {string} run @param {string} rule */
const seenOf = (run, rule) => seenRows.filter(s => s.run === run && s.rule === rule)

/**
 * 信号の色：open と記録の無いルールは赤（人が見ても赤のまま）、na は灰、人が［見た］を押したら青、それ以外（エージェントの申告）は黄
 * @param {string} result @param {boolean} seen
 * @returns {'red' | 'yellow' | 'blue' | 'gray'}
 */
export function signalOf(result, seen) {
  if (result === 'open' || result === '') return 'red'
  if (result === 'na') return 'gray'
  return seen ? 'blue' : 'yellow'
}

const SIGNAL_TITLE = /** @type {const} */ ({
  red: 'Red: a miss not fixed, or no record', yellow: 'Yellow: the agent says it checked. A person has not looked yet',
  blue: 'Blue: a person looked at the evidence', gray: 'Gray: the agent says it does not apply',
})

/** いま効くのに、この回の記録に無いルール（赤で並べる） @param {ProjectState} state @param {Run} run */
const missingRules = (state, run) => state.rules.filter(r => r.at?.includes(run.at) && !run.rows.some(x => x.rule === r.id))

/** 回の信号（行ごと）。記録に無いルールは result を空にして赤 @param {ProjectState} state @param {Run} run */
const signalsOf = (state, run) => [
  ...run.rows.map(r => ({ rule: r.rule, signal: signalOf(r.result, seenOf(run.run, r.rule).length > 0) })),
  ...missingRules(state, run).map(r => ({ rule: r.id, signal: /** @type {const} */ ('red') })),
]

/** 色ごとの件数（無い色は出さない。割合にはしない） @param {ProjectState} state @param {Run} run */
function signalCounts(state, run) {
  const signals = signalsOf(state, run)
  return /** @type {const} */ (['red', 'yellow', 'blue', 'gray']).flatMap(s => {
    const n = signals.filter(x => x.signal === s).length
    return n ? [`<span class="light-count" title="${esc(t(SIGNAL_TITLE[s]))}"><span class="light ${s}"></span>${n}</span>`] : []
  }).join('')
}

/** 信号の 1 つ @param {'red' | 'yellow' | 'blue' | 'gray'} signal */
const lightHtml = signal => `<span class="light ${signal}" role="img" aria-label="${esc(t(SIGNAL_TITLE[signal]))}" title="${esc(t(SIGNAL_TITLE[signal]))}"></span>`

/** 見た人の欄：見た人と時刻、まだなら［見た］（黄だけ。赤は直すまで青にしない） @param {Run} run @param {string} rule @param {string} signal */
function seenCell(run, rule, signal) {
  const seen = seenOf(run.run, rule)
  if (seen.length) return seen.map(s => `<span class="cond">${esc(s.who)} ${esc(s.when.slice(5, 16))}</span>`).join('<br>')
  return signal === 'yellow' ? `<button type="button" class="btn-ghost cp-seen" data-seen-run="${esc(run.run)}" data-seen-rule="${esc(rule)}">${esc(t('Seen'))}</button>` : ''
}

/** 当てたルールの表 @param {ProjectState} state @param {Run} run */
function rulesTable(state, run) {
  const rows = run.rows.map(r => {
    const rule = state.rules.find(x => x.id === r.rule)
    const [tone, label] = RESULT_LABEL[r.result] ?? ['', r.result]
    const signal = signalOf(r.result, seenOf(run.run, r.rule).length > 0)
    return `<tr data-signal="${signal}"><td>${lightHtml(signal)}</td><td class="mono">${esc(r.rule)}</td><td>${esc(rule ? (rule.check || rule.label) : t('(no longer in the rules)'))}</td>
      <td>${chip(tone, esc(t(label)))}</td><td class="mono cp-where">${linkedHtml(r.where)}</td><td>${linkedHtml(r.note)}</td><td>${seenCell(run, r.rule, signal)}</td></tr>`
  })
  const missing = missingRules(state, run).map(rule => `<tr data-signal="red"><td>${lightHtml('red')}</td><td class="mono">${esc(rule.id)}</td><td>${esc(rule.check || rule.label)}</td>
      <td>${chip('hole', esc(t('No record')))}</td><td></td><td class="cond">${esc(t('Applies at this checkpoint now, but this record does not cover it'))}</td><td></td></tr>`)
  const yellow = run.rows.some(r => signalOf(r.result, seenOf(run.run, r.rule).length > 0) === 'yellow')
  return `<table class="cp-rules"><thead><tr><th><span class="sr-only">${esc(t('Signal'))}</span></th><th>${esc(t('Rule'))}</th><th>${esc(t('Check item'))}</th><th>${esc(t('Result'))}</th><th>${esc(t('Where it was checked'))}</th><th>${esc(t('What was missing and what was done'))}</th><th>${esc(t('Seen by'))}</th></tr></thead><tbody>${[...rows, ...missing].join('')}</tbody></table>
    ${yellow ? `<p class="cp-seen-all"><button type="button" class="btn-ghost cp-seen" data-seen-run="${esc(run.run)}" data-seen-rule="">${esc(t('Looked at all the yellow ones'))}</button> <span class="cond">${esc(t('Press after you have opened and looked at the evidence. Your name and the time are kept in the record'))}</span></p>` : ''}`
}

/** 1 回の確かめの行 @param {ProjectState} state @param {Run} run */
function runRow(state, run) {
  const result = resultOf(run)
  const target = targetOf(state, run)
  return `<details class="cp-run ${result.tone}" data-run="${esc(run.run)}">
    <summary>
      <span class="cp-when mono">${esc(run.when.slice(0, 16))}</span>
      <span class="cp-target">${run.issue && run.issue !== target.id ? `<span class="chip cp-issue mono">${esc(run.issue)}</span> ` : ''}${target.id ? `<span class="mono">${esc(target.id)}</span> ` : ''}${esc(target.label)}</span>
      <span class="cp-at">${esc(checkpointName(state)(run.at))}</span>
      <span class="cp-result">${chip(result.tone, esc(result.text))}</span>
      <span class="cp-signals">${signalCounts(state, run)}</span>
      <span class="cp-who">${personChips(run.who)}</span>
    </summary>
    ${rulesTable(state, run)}
    ${diffBox(run)}
    <p class="cond">${esc(t('Ruleset at that time: {version}. Every rule that applied at this checkpoint then is listed above.', { version: run.ruleset || t('unknown') }))}</p>
  </details>`
}

/**
 * 報告用のまとめ（事実だけ：何回・何件当てた・何が抜けた・どうした。評価や点数は付けない）
 * @param {ProjectState} state @param {readonly Run[]} runs
 * @param {string} [from] 期間の始まり（YYYY-MM-DD）。あれば、期間中に足したルールも並べる
 */
export function reportOf(state, runs, from = '') {
  return [checkReport(state, runs), addedRulesReport(state, from)].filter(Boolean).join('\n\n')
}

/**
 * 期間中に足したルールと、その元になった失敗（足した日は server が git の履歴から読む）。
 * すべての期間では出さない（全部のルールが並ぶだけになるため）
 * @param {ProjectState} state @param {string} from
 */
function addedRulesReport(state, from) {
  if (!from) return ''
  const added = state.ruleAdded ?? {}
  const rules = state.rules.filter(r => (added[r.id] ?? '') >= from).sort((a, b) => (added[a.id] ?? '').localeCompare(added[b.id] ?? '') || a.id.localeCompare(b.id))
  if (!rules.length) return ''
  const lines = rules.map(r => t('- {date} {id} {label}{source}', {
    date: added[r.id] ?? '', id: r.id, label: r.check || r.label, source: sourcesOf(r).length ? t(' (from {id})', { id: sourcesOf(r).join(t(', ')) }) : '',
  }))
  return [t('Rules added in this period: {n}', { n: rules.length }), ...lines].join('\n')
}

/** 節目の確かめのまとめ @param {ProjectState} state @param {readonly Run[]} runs */
function checkReport(state, runs) {
  if (!runs.length) return ''
  const days = runs.map(r => r.when.slice(0, 10)).sort()
  const range = days[0] === days.at(-1) ? days[0] : `${days[0]}〜${days.at(-1)}`
  const targets = [...new Set(runs.map(r => (r.at === STAGED ? t('staged changes') : r.target)))]
  const rules = runs.reduce((n, r) => n + r.rows.length, 0)
  const clear = runs.filter(r => resultOf(r).tone === 'ok').length
  const misses = runs.flatMap(r => r.rows.filter(x => x.result === 'fixed' || x.result === 'open').map(x => ({ run: r, row: x })))
  const fixed = misses.filter(m => m.row.result === 'fixed').length
  const head = t('{range}: {runs} checkpoint checks ({targets}). Rules checked: {rules} in total. All OK: {clear} times. Misses: {misses} (fixed {fixed}, not fixed {open}).', {
    range: range ?? '', runs: runs.length, targets: targets.join(t(', ')), rules, clear, misses: misses.length, fixed, open: misses.length - fixed,
  })
  const name = checkpointName(state)
  const lines = misses.map(({ run, row }) => {
    const rule = state.rules.find(x => x.id === row.rule)
    return t('- {date} {target} {at}: {rule} "{check}" → {status}: {note}', {
      date: run.when.slice(0, 10), target: run.at === STAGED ? t('staged changes') : run.target, at: name(run.at), rule: row.rule,
      check: rule ? (rule.check || rule.label) : '', status: t(row.result === 'fixed' ? 'fixed' : 'not fixed'), note: row.note,
    })
  })
  return [head, ...lines].join('\n')
}

const PERIODS = /** @type {const} */ ([['', 'All'], ['1', 'Today'], ['7', 'Last 7 days'], ['30', 'Last 30 days']])

/** 期間の始まり（YYYY-MM-DD）。空ならすべて @param {string} today @param {string} days */
function since(today, days) {
  if (!days) return ''
  const d = new Date(`${today}T00:00:00`)
  d.setDate(d.getDate() - Number(days) + 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** #log?issue=ID で来たときに、記録の ID の代わりに渡される印（app.js が付ける） */
export const ISSUE_PREFIX = 'issue:'

/** 画面の中で覚えておく絞り込み */
const filter = { period: '', target: '' }

/**
 * 節目の確かめの欄を描く（チェックの記録の画面の上に置く）
 * @param {HTMLElement} holder @param {ProjectState} state
 * @param {string} [runId] 開いて見せる回（絞り込みを外して、その回を開き、見える所へ動かす）
 */
export function renderCheckpoints(holder, state, runId) {
  // #log?issue=ID で来たら、その課題に絞って開く。#log-記録の ID なら、絞り込みを外してその回を開く
  const issueQuery = runId?.startsWith(ISSUE_PREFIX) ? runId.slice(ISSUE_PREFIX.length) : ''
  if (runId) { filter.period = ''; filter.target = issueQuery }
  const all = runsOf(state.checkpointLog ?? [])
  seenRows = state.checkpointSeen ?? []
  // 絞り込みの候補：タスク（コミット前の stage の印は除く）と、記録に付けた課題
  const targets = [...new Set([...all.filter(r => r.at !== STAGED).map(r => r.target), ...all.map(r => r.issue), issueQuery].filter(Boolean))].sort()
  const draw = () => {
    const from = since(state.today, filter.period)
    const runs = all.filter(r => (!from || r.when.slice(0, 10) >= from) && (!filter.target || r.target === filter.target || r.issue === filter.target))
    const list = /** @type {HTMLElement} */ (holder.querySelector('.cp-list'))
    list.innerHTML = runs.length ? runs.map(r => runRow(state, r)).join('') : `<p class="cond">${esc(t('No checkpoint checks in this range'))}</p>`
    const report = /** @type {HTMLTextAreaElement} */ (holder.querySelector('#cp-report'))
    report.value = reportOf(state, runs, from)
  }
  holder.innerHTML = `
    <h2>${esc(t('Checks at checkpoints'))}</h2>
    <p class="lede">${esc(t('One row per check. At each checkpoint the agent checked every rule that applied, and wrote where it looked. Open a row to see the rules and the evidence.'))}</p>
    ${all.length ? `<div class="cp-filters">
      <label>${esc(t('Period'))} <select id="cp-period" class="inline-select">${PERIODS.map(([v, l]) => `<option value="${v}" ${filter.period === v ? 'selected' : ''}>${esc(t(l))}</option>`).join('')}</select></label>
      <label>${esc(t('Task / issue'))} <select id="cp-target" class="inline-select"><option value="">${esc(t('All'))}</option>${targets.map(id => `<option value="${esc(id)}" ${filter.target === id ? 'selected' : ''}>${esc(id)}</option>`).join('')}</select></label>
    </div>
    <div class="cp-list"></div>
    <details class="cp-report-box" open>
      <summary>${esc(t('Summary for a report (facts only)'))}</summary>
      <textarea id="cp-report" readonly rows="5" aria-label="${esc(t('Summary for a report (facts only)'))}"></textarea>
      <button type="button" class="btn-ghost" id="cp-copy">${esc(t('Copy'))}</button>
    </details>` : `<p class="cond">${esc(t('No checkpoint checks yet. Give rules an "at" column, then agents record with checkpoint_record.'))}</p>`}`
  if (!all.length) return
  holder.querySelector('#cp-period')?.addEventListener('change', e => { filter.period = /** @type {HTMLSelectElement} */ (e.target).value; draw() })
  holder.querySelector('#cp-target')?.addEventListener('change', e => { filter.target = /** @type {HTMLSelectElement} */ (e.target).value; draw() })
  holder.querySelector('#cp-copy')?.addEventListener('click', async () => {
    const report = /** @type {HTMLTextAreaElement} */ (holder.querySelector('#cp-report'))
    try {
      await navigator.clipboard.writeText(report.value)
    } catch {
      // クリップボードを使えない画面（権限が無いなど）では、選んだ状態にして人に写してもらう
      report.select()
    }
  })
  /** ［見た］：見た人の名前（画面の上で選ぶ人）で印を残し、その回を開いたまま描き直す @param {HTMLElement} button */
  const markSeen = async button => {
    const who = getWho()
    if (!who) { toast(t('Choose who you are at the top of the screen, then press Seen')); return }
    const runId = button.dataset.seenRun ?? ''
    const run = all.find(r => r.run === runId)
    if (!run) return
    const rules = button.dataset.seenRule ? [button.dataset.seenRule] : run.rows.filter(r => signalOf(r.result, seenOf(runId, r.rule).length > 0) === 'yellow').map(r => r.rule)
    try {
      await api('/api/seen', { method: 'POST', body: { run: runId, rules, who } })
      const now = new Date()
      const when = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
      seenRows = [...seenRows, ...rules.filter(rule => !seenOf(runId, rule).some(s => s.who === who)).map(rule => ({ run: runId, rule, who, when }))]
      draw()
      const again = [...holder.querySelectorAll('.cp-run')].find(el => el.getAttribute('data-run') === runId)
      if (again instanceof HTMLDetailsElement) again.open = true
    } catch (error) {
      toast(messageOf(error))
    }
  }
  holder.querySelector('.cp-list')?.addEventListener('click', e => {
    const target = e.target instanceof Element ? e.target : null
    const diff = target?.closest('[data-diff-run]')
    if (diff instanceof HTMLElement) void showDiff(diff)
    const seen = target?.closest('[data-seen-run]')
    if (seen instanceof HTMLElement) void markSeen(seen)
  })
  draw()
  const opened = runId && !issueQuery ? [...holder.querySelectorAll('.cp-run')].find(el => el.getAttribute('data-run') === runId) : undefined
  if (opened instanceof HTMLDetailsElement) {
    opened.open = true
    opened.classList.add('cp-focus')
    opened.scrollIntoView({ block: 'center' })
  }
}
