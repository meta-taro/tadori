// 予定の前の知らせ（Google カレンダーの通知のように）。どの画面を開いていても、今日の予定を 30 秒ごとに見て、
// 始まりの「何分前」（予定の remind、無ければ画面の設定の分）になったら、画面の右下に知らせの札を出し、OS の通知も出す。
// デスクトップでは tadori の notify 命令、ブラウザでは通知を許したときだけブラウザの通知。同じ予定は 1 日 1 回だけ知らせる。
// 予定を読むだけで、済んだか・遅れたかは決めない。
import { t } from './i18n.js'
import { api, esc, getWho } from './util.js'
import { clockOf, dayOf } from './daily-timeline.js'

/** @typedef {import('./types').Daily['timeline'][number]} DayRow */

/** 見に行く間（ミリ秒） */
const CHECK_MS = 30_000
/** 画面の設定の既定（分） */
export const DEFAULT_REMIND = 10
/** 設定で選べる分（off は知らせない） */
export const REMIND_CHOICES = /** @type {const} */ (['off', '5', '10', '15', '30', '60'])
const SETTING_KEY = 'tadori.remind'
const FIRED_KEY = 'tadori.reminded'

/** 画面の設定の分。'off' なら null @returns {number | null} */
export function remindSetting() {
  const value = localStorage.getItem(SETTING_KEY)
  if (value === 'off') return null
  const minutes = Number(value ?? DEFAULT_REMIND)
  return Number.isInteger(minutes) && minutes >= 0 ? minutes : DEFAULT_REMIND
}

/** @param {string} value 'off' か分 */
export function setRemindSetting(value) {
  localStorage.setItem(SETTING_KEY, value)
  // ブラウザで開いているときは、ここで通知を許してもらう（押したときでないと聞けない）
  if (value !== 'off' && !desktopInvoke() && 'Notification' in window && Notification.permission === 'default') void Notification.requestPermission()
}

const desktopInvoke = () => /** @type {any} */ (window).__TAURI__?.core?.invoke
const minutesOf = (/** @type {string} */ time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))

/** 知らせた予定（今日の分だけ残す） @param {string} today @returns {string[]} */
function firedOn(today) {
  try {
    const saved = JSON.parse(localStorage.getItem(FIRED_KEY) ?? '{}')
    return saved.date === today && Array.isArray(saved.keys) ? saved.keys : []
  } catch {
    // 壊れた控えは読み捨てる（同じ予定をもう一度知らせるだけで、予定は失わない）
    return []
  }
}

/**
 * 今知らせる予定。始まりの remind 分前から、始まるまで（開いたのが少し遅れても、始まる前なら知らせる）
 * @param {readonly DayRow[]} rows
 * @param {string} clock 今の時刻 HH:MM
 * @param {number | null} fallback 予定に remind が無いときの分（null は知らせない）
 * @param {readonly string[]} fired
 */
export function dueRows(rows, clock, fallback, fired) {
  const now = minutesOf(clock)
  return rows.filter(row => {
    const minutes = row.remind ?? fallback
    // 0 分は知らせない（予定の remind: 0）
    if (!minutes || fired.includes(keyOf(row))) return false
    const start = minutesOf(row.start)
    return now >= start - minutes && now < start
  })
}

const keyOf = (/** @type {DayRow} */ row) => `${row.source}:${row.id}:${row.start}`

/** @param {DayRow} row @param {string} clock */
function bodyOf(row, clock) {
  const left = minutesOf(row.start) - minutesOf(clock)
  const when = left > 0 ? t('In {n} min ({time})', { n: left, time: row.start }) : t('Starting now ({time})', { time: row.start })
  return [when, row.where, row.note].filter(Boolean).join(' · ')
}

/** 画面の右下に、閉じるまで残る知らせの札を出す @param {DayRow} row @param {string} body @param {string} today */
function showCard(row, body, today) {
  let stack = document.querySelector('.remind-stack')
  if (!stack) {
    stack = document.createElement('div')
    stack.className = 'remind-stack'
    document.body.append(stack)
  }
  const card = document.createElement('div')
  card.className = `remind-card kind-${row.kind}`
  card.setAttribute('role', 'alert')
  card.innerHTML = `<p class="remind-title">${esc(row.title)}</p><p class="remind-body">${esc(body)}</p>
    <div class="remind-actions"><a href="#calendar-${esc(today)}" class="btn-ghost">${esc(t('Open the calendar'))}</a><button type="button" class="btn-ghost" data-close>${esc(t('Close'))}</button></div>`
  card.querySelector('[data-close]')?.addEventListener('click', () => card.remove())
  card.querySelector('a')?.addEventListener('click', () => card.remove())
  stack.append(card)
}

/** OS の通知（デスクトップは notify 命令、ブラウザは許されているときだけ）。出せなくても札は出ているので、失敗は黙って見送る */
function notifyOs(/** @type {string} */ title, /** @type {string} */ body) {
  const invoke = desktopInvoke()
  if (invoke) { invoke('notify', { title, body }).catch(() => {}); return }
  if ('Notification' in window && Notification.permission === 'granted') new Notification(title, { body })
}

let running = false

/** 今日の予定を見て、知らせる時刻になった予定を知らせる */
async function check() {
  const fallback = remindSetting()
  const now = new Date()
  const today = dayOf(now)
  const clock = clockOf(now)
  const who = getWho()
  /** @type {{ days: Record<string, DayRow[]> }} */
  let range
  try {
    range = await api(`/api/calendar?from=${today}&to=${today}${who ? `&who=${encodeURIComponent(who)}` : ''}`)
  } catch {
    // 案件を開いていない・サーバーが止まっている間は、次の回にまた見る
    return
  }
  const fired = firedOn(today)
  const due = dueRows(range.days[today] ?? [], clock, fallback, fired)
  if (!due.length) return
  localStorage.setItem(FIRED_KEY, JSON.stringify({ date: today, keys: [...fired, ...due.map(keyOf)] }))
  for (const row of due) {
    const body = bodyOf(row, clock)
    showCard(row, body, today)
    notifyOs(row.title, body)
  }
}

/** 知らせの見張りを始める（画面を開いたときに 1 回） */
export function startReminders() {
  if (running) return
  running = true
  void check()
  setInterval(() => void check(), CHECK_MS)
}
