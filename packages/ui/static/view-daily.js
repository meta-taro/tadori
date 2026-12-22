// 1 日の進行：担当ごとに見て、その場で直す（プロダクト単位の残課題とは別に、人単位で見る）。
// 材料（WBS の状態の変化・台帳の差分・チェックの記録）から作った下書きを、日ごとのファイルに置き、行を足す・直す・消す。
// 直した行・足した行・消した行は、下書きを作り直しても上書きしない。
import { t } from './i18n.js'
import { api, esc, getWho, ICON_INFO, isLocalRef, localLinkHtml, messageOf, nthIndexOf, toast, toastCommit, webUrl, within, idPill } from './util.js'
import { previewHtml } from './daily-preview.js'
import { setupMarks } from './daily-marks.js'
import { timelineHtml } from './daily-timeline.js'
import { focusHtml, issueGroupsHtml, issueRefHtml, issueTreeHtml, issueTreeText } from './view-daily-issues.js'

/** @typedef {import('./types').DailyEntry} DailyEntry */
/** @typedef {import('./types').Origin} Origin */
/** @typedef {Readonly<Record<string, Origin>>} Origins 行 ID → 正本へのリンクと反映の記録 */

// 担当は上の帯で選ぶ（どの画面も同じ）
let date = ''

// 台帳の整備（台帳の行を足した・直した）は、成果物の作業と読み違えないよう別の見出しにする。無い日は出さない
/** @type {Array<[string, string]>} */
const SECTIONS = [['today', 'Today'], ['next', 'Next working day'], ['consult', 'Questions'], ['upkeep', 'Ledger upkeep']]
/** 残り（試験シートのまだ空の欄。エージェントか人が書く）。行がある日だけ、いちばん上に出す */
const REMAIN = /** @type {const} */ (['remain', 'Remaining'])
/** 今日の一言（要するに今日はこうだった、を話し言葉で。担当ごとに 1 日 1 つ）。行の一覧とは別に、その日の予定のすぐ下に出す */
const LEAD = /** @type {const} */ (['lead', 'The day in a word'])

/** 読み上げ（課題ごとの要約だけ）か、詳しく（今までどおりの細かい行）か。会議で読む・聞かれたら引く、を切り替える */
let readMode = false

/** 人ごと（時系列の欄ごと）か、課題ごと（課題ごとの今の状態と、その課題の行）か。並行する課題を取り違えずに読むため */
let byIssue = false
/** この画面で人が選んだ並べ方（覚えられない環境のため。選ぶまでは undefined） */
let pickedGroup = /** @type {string | undefined} */ (undefined)
/** 並べ方を覚えておく所（その PC の画面だけ。覚えられない環境では、その日の行に課題があれば課題ごと） */
const GROUP_KEY = 'tadori.daily.group'
const savedGroup = () => { try { return localStorage.getItem(GROUP_KEY) } catch { return null } }
/** 課題ごとのツリーを、箇条書きか番号（工程 1・行 1-1）で出すか。番号で指して話すため。選んだものは覚えておく */
const NUMBERS_KEY = 'tadori.daily.numbers'
// 既定は番号（エージェントと番号で指して話すため）。箇条書きを選んだ PC だけ箇条書き
const savedNumbers = () => { try { return localStorage.getItem(NUMBERS_KEY) !== '0' } catch { return true } }

/** 古いままの待ちの行（server が案件の stale_hours・wait_words で選んだもの）の ID と、何時間で古いとするか */
let stale = { ids: /** @type {Set<string>} */ (new Set()), hours: 0 }
/** 待ちのスレッドを結んだ行の、チャットの名前（行の ID → Slack など） */
let threadNames = /** @type {Readonly<Record<string, string>>} */ ({})
/** 待ちのスレッドに返事が来たか（行の ID → 答え）。読む口を差したチャットだけ入る */
let threadReplies = /** @type {import('./types').Daily['replies']} */ ({})
/** 行のしるし（server が、行につないだチェックの記録から決めたもの）。行の ID → しるし */
let marks = /** @type {Map<string, import('./types').Daily['marks'][number]>} */ (new Map())
/** 課題の正本の工程表の行（課題 ID → 名前と URL）。案件が daily-format.tsv の issue_link_field で列を決めたときだけ入る */
let issueLinks = /** @type {import('./types').Daily['issueLinks']} */ ({})
/** 案件が課題の正本の WBS の列（issue_link_field）を決めているか */
let useWbsField = false
/** WBS の作業の、正本の工程表の行の URL（作業 ID → URL）。どれにも無い案件では空 */
let taskUrls = /** @type {Map<string, string>} */ (new Map())

/** 残りの行で足りないもの（server が行の中身から決めたもの）。行の ID → 足りないもの */
let remaining = /** @type {Map<string, readonly string[]>} */ (new Map())
const REMAIN_LOOK = /** @type {Record<string, string>} */ ({ reason: 'No reason', due: 'No due date', stale: 'Not updated today', link: 'No sheet link' })

/** 残りの行の、足りないものの札（要注意の色） */
function remainChips(/** @type {string} */ id) {
  return (remaining.get(id) ?? []).map(p => `<span class="chip hole daily-remain-mark"><span class="dot"></span>${esc(t(REMAIN_LOOK[p] ?? p))}</span>`).join('')
}

/**
 * 残りの見出し（行が無ければ出さない）。番号は見出しの中で 1 から（今日からの番号は変えない）
 * @param {readonly DailyEntry[]} entries
 * @param {Origins} [origins]
 */
function remainHtml(entries, origins = {}) {
  const list = entries.filter(e => e.section === REMAIN[0])
  if (!list.length) return ''
  const rows = list.map((e, i) => entryRow(e, i + 1, origins, !getWho())).join('')
  return `<section class="daily-section" data-section="remain"><h2>${esc(t(REMAIN[1]))} ${esc(t('{n} items', { n: list.length }))}</h2><ol class="daily-list">${rows}</ol></section>`
}

/**
 * 今日の一言の欄。報告の要点なので、行の一覧の飾りではなく、その日の予定のすぐ下に大きく出し、その場で直せるようにする。
 * 担当を選んでいて一言がまだ無ければ、空の欄に書くと足す（1 日 1 人に 1 つ）
 * @param {readonly DailyEntry[]} entries
 */
function leadHtml(entries) {
  const who = getWho()
  const list = entries.filter(e => e.section === LEAD[0])
  const box = (/** @type {string} */ attrs, /** @type {string} */ value, /** @type {string} */ label) =>
    `<textarea class="inline-input daily-text daily-lead-text" ${attrs} rows="${Math.min(6, Math.max(3, Math.ceil(value.length / 60)))}" maxlength="500" aria-label="${esc(label)}" placeholder="${esc(t('e.g. The lending limit is almost checked and has no problems so far. The return screen still needs a little more checking.'))}">${esc(value)}</textarea>`
  const rows = list.map(e => `<div class="daily-lead-row">
      ${who ? '' : `<span class="daily-who">${esc(e.who)}</span>`}
      ${box(`data-entry="${esc(e.id)}"`, e.text, t('The day in a word for {who}', { who: e.who }))}
      <button type="button" class="btn-ghost" data-remove="${esc(e.id)}">${esc(t('Remove'))}</button>
    </div>`).join('')
  const blank = !list.length && who ? `<div class="daily-lead-row">${box('data-lead-new="1"', '', t('The day in a word for {who}', { who }))}</div>` : ''
  const empty = !list.length && !who ? `<p class="cond">${esc(t('Nobody has written it yet. An agent writes it with daily_add (section lead), or pick an owner above and write it here.'))}</p>` : ''
  return `<section class="panel daily-lead" aria-labelledby="daily-lead-head">
    <h2 id="daily-lead-head">${esc(t(LEAD[1]))}</h2>
    <p class="cond daily-lead-hint">${esc(t('What the day came to, in one spoken paragraph of about 300 characters. For each issue: done or how much is left, and any problems; then only the caution that affects a decision.'))}</p>
    ${rows}${blank}${empty}
  </section>`
}

const MARK_LOOK = /** @type {const} */ ({ ok: ['ok', 'Check recorded'], open: ['hole', 'Check has open misses'], missing: ['wait', 'No check record'] })

/**
 * 行のしるしの札。記録をつないだ行は、押すとチェックの記録の画面でその回を開く。記録の無い行は札だけ
 * @param {string} id
 */
function markChip(id) {
  const mark = marks.get(id)
  if (!mark || mark.mark === 'none') return ''
  const [tone, label] = MARK_LOOK[mark.mark]
  const title = mark.runs.length ? mark.runs.map(r => `${r.run}: ${r.summary}`).join('\n') : t('Record the checkpoint and link its record ID to this row (checks)')
  const body = `<span class="dot"></span>${esc(t(label))}`
  const first = mark.runs[0]
  return first
    ? `<a class="chip ${tone} daily-mark" href="#log-${encodeURIComponent(first.run)}" title="${esc(title)}">${body}</a>`
    : `<span class="chip ${tone} daily-mark" title="${esc(title)}">${body}</span>`
}

/**
 * 行を最後に直した時刻（その日なら時刻だけ、別の日なら月日も）。自動の行など、時刻の無い行は出さない
 * @param {string | undefined} updated
 */
function updatedText(updated) {
  if (!updated) return ''
  const time = updated.startsWith(date) ? updated.slice(11) : `${Number(updated.slice(5, 7))}/${Number(updated.slice(8, 10))} ${updated.slice(11)}`
  return t('Updated {time}', { time })
}

/**
 * 読み上げ：要約のある課題は、今日の細かい行の代わりに要約を今日の先頭に出す（server の readAloud と同じ決まり）
 * @param {readonly DailyEntry[]} entries
 */
function readAloud(entries) {
  const summaries = entries.filter(e => e.section === 'summary' && e.issue)
  const summarized = new Set(summaries.map(e => e.issue))
  const rest = entries.filter(e => e.section !== 'summary' && !(e.section === 'today' && e.issue && summarized.has(e.issue)))
  return [...summaries.map(e => ({ ...e, section: /** @type {const} */ ('today') })), ...rest]
}
/** @type {Readonly<Record<string, string>>} */
const ORIGIN_LABEL = { edited: 'Edited', manual: 'Added' }
// 行の印（やり終えたことか、これからのことか）。文に出す言葉は案件の設定で決まる。画面の選択肢は意味で示す
/** @type {Array<[string, string]>} */
const TAGS = [['', 'No tag'], ['done', 'Done'], ['doing', 'In progress'], ['plan', 'Planned'], ['wait', 'Waiting'], ['upkeep', 'Ledger upkeep'], ['checked', 'Checked']]
const tagSelect = (/** @type {DailyEntry} */ entry) => `<select class="inline-select daily-tag" data-tag="${esc(entry.id)}" aria-label="${esc(t('Tag'))}">${TAGS.map(([v, l]) => `<option value="${v}" ${v === (entry.tag ?? '') ? 'selected' : ''}>${esc(t(l))}</option>`).join('')}</select>`

/**
 * 外のページを新しいタブ（デスクトップアプリでは OS のブラウザ）で開くリンク。URL は文字に出さない
 * @param {string} label
 * @param {string} url
 * @param {string} title
 * @param {string} [extra]
 */
const outLink = (label, url, title, extra = '') => `<a class="daily-link ${extra}" href="${esc(url)}" target="_blank" rel="noopener noreferrer" data-external title="${esc(title)}">${esc(label)} ↗</a>`

/** その作業でさわった正本の場所（エージェントや人が links で付けたもの） */
// 本文の語（anchor）が見つかるリンクは、文の形でその語をリンクにするので、行末には出さない（見つからなければ行末に出す）
// 手元のフォルダ・ファイルのリンクは、押すと tadori が OS に開かせる（何本目かで指す）
const entryLinks = (/** @type {DailyEntry} */ entry) => (entry.links ?? [])
  .map((l, index) => ({ l, index }))
  .filter(({ l }) => !l.anchor || nthIndexOf(entry.text, l.anchor, l.nth ?? 1) < 0)
  .flatMap(({ l, index }) => {
    if (isLocalRef(l.url)) return [localLinkHtml(`${l.label} ↗`, l.url, { kind: 'daily', entry: entry.id, index })]
    return webUrl(l.url) ? [outLink(l.label, webUrl(l.url), t('Open {label}: {url}', { label: l.label, url: l.url }))] : []
  }).join('')

/**
 * 待ちの行に結んだチャットのスレッドへのリンク（返事が来たかを、その場から開いて確かめられるように）。
 * どのチャットかはサーバーが URL の形から見分けて threads で渡す（画面には見分け方の一覧を持たない）
 * @param {DailyEntry} entry
 */
function threadLink(entry) {
  const url = webUrl(entry.thread)
  const service = threadNames[entry.id]
  if (!url || !service) return ''
  return outLink(t('{service} thread', { service }), url, t('Open the thread you are waiting on: {url}', { url }), 'thread-link') + replyChip(entry.id, service)
}

/**
 * スレッドの返事の有無の札。返事あり（誰・いつ）＝ok / まだ＝wait / 読めない＝hole / 未接続＝色なし。本文は出さない
 * @param {string} id
 * @param {string} service
 */
function replyChip(id, service) {
  const reply = threadReplies[id]
  if (!reply) return ''
  const [tone, label, title] = reply.state === 'answered'
    ? ['ok', t('Replied: {by} {at}', { by: reply.by, at: reply.at.slice(5).replace('-', '/').replace('T', ' ') }), t('Update the line, since the answer came')]
    : reply.state === 'waiting' ? ['wait', t('No reply yet'), '']
      : reply.state === 'failed' ? ['hole', t('Could not read'), reply.reason]
        : ['none', t('Reply not checked'), t('Not connected to {service}, so whether the answer came has not been checked', { service })]
  return `<span class="chip ${tone} reply-chip" title="${esc(title)}"><span class="dot"></span>${esc(label)}</span>`
}

/**
 * 課題の正本へ飛ぶ小さなリンク（会議の場で正本を開けるように）。表示名は正本の表の名前。反映が古ければ目立たせる
 * @param {Origin | undefined} origin
 */
function originLink(origin) {
  const url = webUrl(origin?.url)
  if (!origin || !url) return ''
  const sync = origin.syncedAt ? `${t('Synced')} ${origin.syncedAt}${origin.syncedBy ? ` ${origin.syncedBy}` : ''}` : t('Never synced')
  return outLink(origin.name || t('Source'), url, t('Open the source of truth ({sync}): {url}', { sync: `${sync}${origin.stale ? ` · ${t('stale')}` : ''}`, url }), `origin-link ${origin.stale ? 'stale' : ''}`)
}

/**
 * 工程の状態と行の印が食い違うときの注意（台帳の status の直し忘れに、会の前に気づくため）。どちらを直すかは人が決める
 * @param {readonly { task: string, name: string, status: string, tags: readonly string[] }[]} mismatches
 */
function mismatchNote(mismatches) {
  if (!mismatches.length) return ''
  const tagName = (/** @type {string} */ tag) => t(TAGS.find(([value]) => value === tag)?.[1] ?? tag)
  const items = mismatches.map(m => t('{name} ({id}) is "{status}" but has rows marked {tags}', { name: m.name, id: m.task, status: m.status, tags: m.tags.map(tagName).join('・') }))
  return `<div class="note daily-mismatch-note" role="status">${ICON_INFO}<span>${esc(t('The step status and the row tags do not match. Fix the status in the ledger or the row tag: {items}', { items: items.join(t(' / ')) }))}</span></div>`
}

/**
 * 1 行：番号・本文（その場で直せる）・担当・課題と WBS へのリンク・消すボタン
 * @param {DailyEntry} entry
 * @param {number} no
 * @param {Origins} [origins]
 * @param {boolean} [isAll]
 * @param {boolean} [isSummary] 課題ごとの要約の行（読み上げでは今日の欄に入っても、折り返して全文を見せる）
 */
function entryRow(entry, no, origins = {}, isAll = true, isSummary = entry.section === 'summary') {
  const badge = ORIGIN_LABEL[entry.origin] ? `<span class="chip mono">${esc(t(ORIGIN_LABEL[entry.origin] ?? ''))}</span>` : ''
  // 課題は「つながりを辿る」へ、WBS は「プロダクト」のその行へ（会議の場で、その場から開けるように）
  // 課題番号は正本の課題へ（正本の設定があれば）。WBS ↗ と、tadori の中の行へ行く小さな口も並べる
  const issue = entry.issue ? issueRefHtml(entry.issue, origins, issueLinks, useWbsField) : ''
  // WBS は、正本の工程表の行の URL があればその行へ（新しいタブ）、無ければプロダクトのその行へ。ほかの作業に URL がある案件で無い作業は「想定」と出す
  const wbs = entry.wbs.map(id => {
    const url = webUrl(taskUrls.get(id))
    if (url) return outLink(id, url, t('Open {id} in the source WBS: {url}', { id, url }), 'mono')
    const assumed = taskUrls.size ? `<span class="chip wait" title="${esc(t('Not in the source WBS (an assumed task)'))}">${esc(t('Assumed'))}</span>` : ''
    return idPill(id, `#browse-${encodeURIComponent(id)}`, t('Open {id} in the WBS', { id })) + assumed
  }).join('')
  // 正本の課題と WBS へのリンクは課題番号の所（issueRefHtml）に出す。ここには、台帳の写しが古いときだけ反映の記録を出す
  const source = entry.issue ? origins[entry.issue] : undefined
  const origin = source?.stale ? originLink(source) : ''
  // 行のバッジ（人かエージェントが書いた札）。本文とは別に、tone の色で出す
  const badges = (entry.badges ?? []).map(b => `<span class="chip ${esc(b.tone)}"><span class="dot"></span>${esc(b.text)}</span>`).join('')
  // 古いままの待ちの行は、会の前に直す行と一目で分かるよう、要注意の札と枠で出す
  const isStale = stale.ids.has(entry.id)
  const staleChip = isStale ? `<span class="chip hole daily-stale"><span class="dot"></span>${esc(t('Not updated for {hours}h+', { hours: stale.hours }))}</span>` : ''
  const updated = updatedText(entry.updated)
  return `<li class="daily-entry${isStale ? ' stale' : ''}">
    <span class="daily-no">${no}.</span>
    ${tagSelect(entry)}
    ${isAll ? `<span class="daily-who" title="${esc(t('Owner of this row'))}">${esc(entry.who || t('No owner'))}</span>` : ''}
    ${isSummary
      // 要約は長くなりやすいので、折り返して全文を見せる（読み上げる文なので、途中で切らない）
      ? `<textarea class="inline-input daily-text daily-summary-text" data-entry="${esc(entry.id)}" rows="${Math.min(4, Math.max(2, Math.ceil(entry.text.length / 45)))}" aria-label="${esc(t('Text of row {n}', { n: no }))}" maxlength="500">${esc(entry.text)}</textarea>`
      : `<input class="inline-input daily-text" data-entry="${esc(entry.id)}" value="${esc(entry.text)}" aria-label="${esc(t('Text of row {n}', { n: no }))}" maxlength="500">`}
    <span class="daily-badges">${badges}${markChip(entry.id)}${remainChips(entry.id)}${staleChip}</span>
    ${updated ? `<span class="daily-updated cond mono" title="${esc(t('When this row was last added or edited'))}">${esc(updated)}</span>` : ''}
    <span class="daily-links">${origin}${threadLink(entry)}${entryLinks(entry)}</span>
    <span class="daily-meta">${badge}${issue}${wbs}</span>
    <button type="button" class="btn-ghost" data-remove="${esc(entry.id)}" aria-label="${esc(t('Remove row {n}', { n: no }))}">${esc(t('Remove'))}</button>
  </li>`
}

/**
 * @param {readonly DailyEntry[]} entries
 * @param {Origins} [origins]
 */
function sectionsHtml(entries, origins = {}) {
  // 担当で絞っていないときは、見出しの横に「全員」、各行の頭に担当を出す（別の人の作業が混ざっていると一目で分かるように）
  const who = getWho()
  const isAll = !who
  const scope = `<span class="chip daily-scope">${isAll ? esc(t('Everyone')) : esc(who)}</span>`
  let no = 0
  const shown = readMode ? readAloud(entries) : entries
  const summaryIds = new Set(entries.filter(e => e.section === 'summary').map(e => e.id))
  // 詳しくのときは、課題ごとの要約を今日の上にまとめて出す（読み上げのときは今日の欄の先頭に入る）
  const sections = readMode ? SECTIONS : [['summary', 'Summaries per issue'], ...SECTIONS]
  return remainHtml(entries, origins) + sections.map(([id, label]) => {
    const list = shown.filter(e => e.section === id)
    if ((id === 'upkeep' || id === 'summary') && !list.length) return ''
    const rows = list.map(e => entryRow(e, ++no, origins, isAll, summaryIds.has(e.id))).join('')
    return `<section class="daily-section" data-section="${esc(id)}"><h2>${esc(t(label))}${id === 'today' ? ` ${esc(t('{n} items', { n: list.length }))}` : ''}${scope}</h2>
      ${rows ? `<ol class="daily-list">${rows}</ol>` : `<p class="cond">${esc(id === 'consult' ? t('Add one with the form below') : t('Nothing'))}</p>`}</section>`
  }).join('')
}

/**
 * 書き込んで結果を知らせ、描き直す（できなかったときも、いまのファイルの中身で描き直す）
 * @param {string} path
 * @param {string} method
 * @param {unknown} body
 * @param {string} what
 * @param {() => unknown} rerender
 */
async function write(path, method, body, what, rerender) {
  try {
    const result = await api(path, { method, body: body ?? {} })
    toastCommit(what, result.commit)
  } catch (error) {
    toast(t('Could not save {what}: {error}', { what, error: messageOf(error) }))
  }
  rerender()
}

/** いちばん新しい読み込みの番号（renderDaily） */
let renderTurn = 0

/**
 * @param {HTMLElement} view
 * @param {import('./types').ProjectState} state
 */
export async function renderDaily(view, state) {
  date ||= state.today
  // 読み込みの番号。返事を待つ間に次の読み込みが始まったら、前の返事では描かない（遅れて返った前の担当・日付の答えで上書きしないように）
  const turn = ++renderTurn
  const rerender = () => renderDaily(view, state)
  /** @type {import('./types').Daily} */
  let daily
  try {
    const who = getWho()
    daily = await api(`/api/daily?date=${encodeURIComponent(date)}${who ? `&who=${encodeURIComponent(who)}` : ''}${readMode ? '&read=1' : ''}`)
    // 読み込みの間に別の画面へ移っていたら描かない（遅れて返った答えで、移った先の画面を上書きしないように）
    if (location.hash !== '#daily' || turn !== renderTurn) return
  } catch (error) {
    if (turn !== renderTurn) return
    view.innerHTML = `<h1>${esc(t('Daily progress'))}</h1><div class="note">${ICON_INFO}<span>${esc(messageOf(error))}</span></div>`
    return
  }
  stale = { ids: new Set(daily.stale?.ids ?? []), hours: daily.stale?.hours ?? 0 }
  threadNames = daily.threads ?? {}
  threadReplies = daily.replies ?? {}
  marks = new Map((daily.marks ?? []).map(m => [m.id, m]))
  remaining = new Map((daily.remaining ?? []).map(m => [m.id, m.problems]))
  issueLinks = daily.issueLinks ?? {}
  useWbsField = Boolean(daily.issueLinkField)
  // 並べ方：選んだことがあればそれ、無ければ課題の付いた行がある日は課題ごと（朝会のカンペにそのまま使えるように）
  // 日を替えるたびに決め直す（今日の日付で開いたときに課題が無くても、課題のある日へ移れば課題ごとになる）
  const chosen = pickedGroup ?? savedGroup()
  byIssue = chosen ? chosen === 'issue' : daily.entries.some(e => e.issue)
  taskUrls = new Map(state.tasks.flatMap(task => (task.url ? [[task.id, task.url]] : [])))
  const base = `/api/daily/${encodeURIComponent(date)}`
  /** @type {import('./view-daily-issues.js').IssueContext} */
  const issueContext = {
    row: (e, no) => entryRow(e, no, state.origins ?? {}, !getWho()),
    items: state.items, tasks: state.tasks, statuses: state.statuses, phases: state.phases, issueLinks, origins: state.origins ?? {}, useWbsField,
    tagWord: tag => t(TAGS.find(([value]) => value === tag)?.[1] ?? tag),
  }
  // 課題ごとのときは、文の形も課題 → 工程 → 行のツリー（読み上げでも詳しくでも同じ形）
  const numbered = savedNumbers()
  // 課題ごとの並べ方でも、今日の一言は課題のツリーに入れず、文のいちばん先に出す
  const leads = daily.entries.filter(e => e.section === LEAD[0])
  const treeEntries = daily.entries.filter(e => e.section !== LEAD[0])
  const leadText = leads.length ? `${t(LEAD[1])}\n${leads.map(e => (getWho() ? e.text : `${e.who}：${e.text}`)).join('\n')}\n\n` : ''
  const leadPreview = leads.length ? `<section class="tree-lead"><h3>${esc(t(LEAD[1]))}</h3>${leads.map(e => `<p>${getWho() ? '' : `<strong>${esc(e.who)}</strong>：`}${esc(e.text)}</p>`).join('')}</section>` : ''
  const copyText = byIssue ? leadText + issueTreeText(treeEntries, issueContext, numbered) : daily.text
  view.innerHTML = `
    <h1>${esc(t('Daily progress'))}</h1>
    <p class="lede">${daily.intro ? esc(daily.intro) : esc(t('Daily progress per person. The draft is built from WBS status changes, ledger changes and the check log. Edit the text in place; edited, added and removed rows stay even when the draft is rebuilt.'))}</p>
    <div class="daily-bar">
      <label class="cond">${esc(t('Date'))} <input id="daily-date" class="inline-input" type="date" value="${esc(date)}"></label>
      <button type="button" class="btn-primary" id="daily-generate">${esc(daily.saved ? t('Rebuild the draft') : t('Build the draft'))}</button>
      <button type="button" class="btn-ghost" id="daily-copy">${esc(t('Copy text'))}</button>
      <div class="seg" role="group" aria-label="${esc(t('How to show'))}">
        <button type="button" data-read="1" aria-pressed="${readMode}" class="${readMode ? 'on' : ''}" title="${esc(t('Show only the summary for issues that have one'))}">${esc(t('Read out'))}</button>
        <button type="button" data-read="0" aria-pressed="${!readMode}" class="${readMode ? '' : 'on'}">${esc(t('Details'))}</button>
      </div>
      <div class="seg" role="group" aria-label="${esc(t('How to group'))}">
        <button type="button" data-group="person" aria-pressed="${!byIssue}" class="${byIssue ? '' : 'on'}">${esc(t('By section'))}</button>
        <button type="button" data-group="issue" aria-pressed="${byIssue}" class="${byIssue ? 'on' : ''}" title="${esc(t('For each issue, show where it is now and its rows together'))}">${esc(t('By issue'))}</button>
      </div>
      ${byIssue ? `<div class="seg" role="group" aria-label="${esc(t('How to mark the tree'))}">
        <button type="button" data-numbers="0" aria-pressed="${!numbered}" class="${numbered ? '' : 'on'}">${esc(t('Bullets'))}</button>
        <button type="button" data-numbers="1" aria-pressed="${numbered}" class="${numbered ? 'on' : ''}" title="${esc(t('Number the steps and lines (1, 1-1, 1-2) so you can point at a line by its number. Copy text uses the same numbers'))}">${esc(t('Numbers'))}</button>
      </div>` : ''}
    </div>
    ${stale.ids.size ? `<div class="note daily-stale-note" role="status">${ICON_INFO}<span>${esc(t('{n} waiting rows have not been updated for {hours} hours or more. Update them before the meeting.', { n: stale.ids.size, hours: stale.hours }))}</span></div>` : ''}
    ${mismatchNote(daily.mismatches ?? [])}
    ${daily.missingIssueLinks?.length ? `<div class="note daily-missing-links" role="status">${ICON_INFO}<span>${esc(t('The source WBS row is not in the ledger for these issues: {ids}. Write its URL in the ledger', { ids: daily.missingIssueLinks.join(', ') }))}</span></div>` : ''}
    ${daily.saved ? '' : `<div class="note">${ICON_INFO}<span>${esc(t('This draft is not saved to the daily file yet. It is saved as soon as you edit or add a row.'))}</span></div>`}
    ${timelineHtml(daily.timeline ?? [], date)}
    ${leadHtml(daily.entries)}
    ${byIssue ? focusHtml(treeEntries, issueContext) : ''}
    <div class="panel daily-sheet">
      ${byIssue ? remainHtml(daily.entries, state.origins ?? {}) + issueGroupsHtml(daily.entries.filter(e => e.section !== REMAIN[0] && e.section !== LEAD[0]), issueContext) : sectionsHtml(daily.entries, state.origins ?? {})}
      <form class="add" id="daily-add">
        <label>${esc(t('Section'))}<select name="section">${[...SECTIONS, REMAIN].map(([id, label]) => `<option value="${id}" ${id === 'consult' ? 'selected' : ''}>${esc(t(label))}</option>`).join('')}</select></label>
        <label>${esc(t('Owner'))}<input name="who" value="${esc(getWho())}" maxlength="100"></label>
        <label class="grow">${esc(t('Text'))}<input name="text" required maxlength="500" placeholder="${esc(t('e.g. Ask when the test environment will be free'))}"></label>
        <div class="actions"><button type="submit" class="btn-primary">${esc(t('Add'))}</button></div>
      </form>
    </div>
    <h2>${esc(t('Text (with notes)'))}</h2>
    <div class="panel daily-preview">${byIssue ? leadPreview + issueTreeHtml(treeEntries, issueContext, numbered) : previewHtml(daily.text, daily.links ?? [], daily.tags ?? [], daily.whoMarks ?? [], daily.entries ?? [])}</div>`

  const dateInput = /** @type {HTMLInputElement} */ (within(view, '#daily-date'))
  dateInput.addEventListener('change', () => { if (dateInput.value) { date = dateInput.value; rerender() } })
  view.querySelectorAll('[data-read]').forEach(button => button.addEventListener('click', () => {
    readMode = /** @type {HTMLElement} */ (button).dataset.read === '1'
    rerender()
  }))
  view.querySelectorAll('[data-numbers]').forEach(button => button.addEventListener('click', () => {
    try { localStorage.setItem(NUMBERS_KEY, /** @type {HTMLElement} */ (button).dataset.numbers === '1' ? '1' : '0') } catch { /* 覚えられないときは、既定（番号）のまま */ }
    rerender()
  }))
  view.querySelectorAll('[data-group]').forEach(button => button.addEventListener('click', () => {
    byIssue = /** @type {HTMLElement} */ (button).dataset.group === 'issue'
    pickedGroup = byIssue ? 'issue' : 'section'
    try { localStorage.setItem(GROUP_KEY, byIssue ? 'issue' : 'section') } catch { /* 覚えられなくても、いまの画面は切り替える */ }
    rerender()
  }))
  within(view, '#daily-generate').addEventListener('click', () => write(`${base}/generate`, 'POST', {}, t('the daily draft'), rerender))
  const entryInputs = /** @type {NodeListOf<HTMLInputElement | HTMLTextAreaElement>} */ (view.querySelectorAll('[data-entry]'))
  entryInputs.forEach(input => input.addEventListener('change', () =>
    write(`${base}/entries/${encodeURIComponent(input.dataset.entry ?? '')}`, 'PUT', { text: input.value }, t('the row'), rerender)))
  const tagSelects = /** @type {NodeListOf<HTMLSelectElement>} */ (view.querySelectorAll('[data-tag]'))
  tagSelects.forEach(select => select.addEventListener('change', () =>
    write(`${base}/entries/${encodeURIComponent(select.dataset.tag ?? '')}`, 'PUT', { tag: select.value }, t('the tag'), rerender)))
  const removeButtons = /** @type {NodeListOf<HTMLButtonElement>} */ (view.querySelectorAll('[data-remove]'))
  removeButtons.forEach(button => button.addEventListener('click', () =>
    write(`${base}/entries/${encodeURIComponent(button.dataset.remove ?? '')}`, 'DELETE', {}, t('the removal'), rerender)))
  // 今日の一言がまだ無い担当は、空の欄に書くと一言の行として足す
  const newLead = /** @type {HTMLTextAreaElement | null} */ (view.querySelector('[data-lead-new]'))
  newLead?.addEventListener('change', () => {
    const value = newLead.value.trim()
    if (value) write(`${base}/entries`, 'POST', { section: LEAD[0], who: getWho(), text: value }, t('the row'), rerender)
  })
  const addForm = /** @type {HTMLFormElement} */ (within(view, '#daily-add'))
  addForm.addEventListener('submit', e => {
    e.preventDefault()
    const f = new FormData(addForm)
    write(`${base}/entries`, 'POST', { section: f.get('section'), who: String(f.get('who') ?? '').trim(), text: String(f.get('text') ?? '').trim() }, t('the row'), rerender)
  })
  // 文字を選んで右クリックで、マーカー・下線を引く・外す（人の印）
  setupMarks(view, daily.entries, (id, body) => write(`${base}/entries/${encodeURIComponent(id)}/marks`, 'PUT', body, t('the mark'), rerender))
  within(view, '#daily-copy').addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(copyText)
      toast(t('Copied the text'), 2000)
    } catch {
      toast(t('Could not copy. Select the text below and copy it.'))
    }
  })
}
