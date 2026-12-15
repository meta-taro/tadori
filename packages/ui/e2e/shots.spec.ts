import { expect, test } from '@playwright/test'
import { fileURLToPath } from 'node:url'

/**
 * 紹介ページ（site/）の写真を撮る。ふだんの画面のテストでは動かさない（TADORI_SHOTS を付けたときだけ）。
 *   日本語：TADORI_SHOTS=ja npx playwright test shots
 *   英語　：TADORI_SHOTS=en TADORI_E2E_EXAMPLE=lend-v12-en npx playwright test shots
 * 撮るのは架空の見本の案件だけ（実案件の画面は撮らない）。
 */
const lang = process.env.TADORI_SHOTS
test.skip(!lang, '紹介ページの写真は TADORI_SHOTS を付けたときだけ撮る')
test.use({ locale: lang === 'en' ? 'en-US' : 'ja-JP', viewport: { width: 1426, height: 893 } })

const out = (name: string) => fileURLToPath(new URL(`../../../site/img/${lang === 'en' ? 'en/' : ''}${name}.png`, import.meta.url))
const day = '2026-10-30'

/** 見本の課題で、課題ごとの 1 日の進行を書く（一時フォルダの写しに書くので、見本は変わらない） */
const lines = lang === 'en'
  ? [
      { who: 'Designer', section: 'summary', issue: 'F-02', text: 'Found why overdue users could borrow. The fix goes into the detailed design today' },
      { who: 'Designer', section: 'today', issue: 'F-02', text: 'Added the overdue check to the detailed design', tag: 'done', wbs: 'W-05' },
      { who: 'Developer', section: 'today', issue: 'F-02', text: 'Disabled the lend button while overdue', tag: 'doing', wbs: 'W-07' },
      { who: 'Tester', section: 'today', issue: 'F-02', text: 'Waiting for the review of TC-07 before running it', tag: 'wait', wbs: 'W-10' },
      { who: 'Designer', section: 'today', issue: 'Q-1', text: 'Asked how due dates on holidays should move', tag: 'wait' },
    ]
  : [
      { who: '設計担当', section: 'summary', issue: 'F-02', text: '延滞中でも借りられた原因が分かった。今日中に詳細設計へ直しを入れる' },
      { who: '設計担当', section: 'today', issue: 'F-02', text: '詳細設計に延滞の確かめを足した', tag: 'done', wbs: 'W-05' },
      { who: '実装担当', section: 'today', issue: 'F-02', text: '延滞中は貸出ボタンを押せないようにした', tag: 'doing', wbs: 'W-07' },
      { who: '検証担当', section: 'today', issue: 'F-02', text: 'TC-07 のレビュー待ち。返事が来たら流す', tag: 'wait', wbs: 'W-10' },
      { who: '設計担当', section: 'today', issue: 'Q-1', text: '休日に当たる返却日をどう動かすかを問い合わせた', tag: 'wait' },
    ]

test('1 日の進行（課題ごと）', async ({ page }) => {
  for (const data of lines) {
    const res = await page.request.post(`/api/daily/${day}/entries`, { headers: { 'x-tadori': '1', 'content-type': 'application/json' }, data })
    expect(res.ok()).toBe(true)
  }
  await page.goto('/#daily')
  await expect(page.locator('#daily-date')).toBeVisible()
  const loaded = page.waitForResponse(r => r.url().includes(`/api/daily?date=${day}`))
  await page.locator('#daily-date').fill(day)
  await page.locator('#daily-date').dispatchEvent('change')
  await loaded
  const preview = page.locator('.daily-preview')
  await expect(preview.locator('.tree-issue[data-issue="F-02"]')).toBeVisible()
  // 書いた直後の「ほかのアプリでの変更を反映しました」の知らせが消えてから撮る
  await expect(page.locator('#toast.show')).toHaveCount(0, { timeout: 10_000 })
  // 消えるときの薄くなる動きが終わるまで待つ（写真なので、時間で待ってよい）
  await page.waitForTimeout(800)
  // 課題ごとの文の形（課題 → 要約 → 工程 → 行）が窓の上に来るように送ってから撮る
  await preview.evaluate(el => el.scrollIntoView({ block: 'start' }))
  await page.screenshot({ path: out('daily-issues') })
})

test('チェックの記録（節目の記録の信号）', async ({ page }) => {
  await page.goto('/#log')
  await expect(page.locator('main h1')).toBeVisible()
  await expect(page.locator('main')).toContainText('W-05')
  await page.screenshot({ path: out('checkpoints') })
})

test('カレンダー（週・予定の前の知らせ）', async ({ page }) => {
  // 見本の 2026-09-24（木）。朝会の 8 分前に開いて、右下の知らせの札も一緒に撮る
  await page.addInitScript(() => { localStorage.setItem('tadori.remind', '10'); localStorage.removeItem('tadori.reminded') })
  await page.clock.setFixedTime(new Date('2026-09-24T09:22:00'))
  await page.goto('/#calendar-2026-09-24')
  await expect(page.locator('.cal-week .cal-event').first()).toBeVisible()
  await expect(page.locator('.remind-card')).toBeVisible()
  await page.waitForTimeout(400)
  await page.screenshot({ path: out('calendar') })
})

test('マイwiki（試験用アカウント）', async ({ page }) => {
  await page.goto('/#wiki-test-accounts')
  await expect(page.locator('.md table')).toBeVisible()
  await page.screenshot({ path: out('wiki') })
})

// ここから下は、紹介ページの頭の写真（今日を 2026-11-09 にして撮る：TADORI_E2E_TODAY=2026-11-09）
test('リリースまでの残課題（タイムライン）', async ({ page }) => {
  await page.goto('/#phases')
  await expect(page.locator('.tl-row').first()).toBeVisible()
  await page.screenshot({ path: out('timeline') })
})

test('リリースまでの残課題（カード）', async ({ page }) => {
  await page.goto('/#phases')
  await page.locator('[data-gate-view="cards"]').click()
  await expect(page.locator('.rail')).toBeVisible()
  await page.screenshot({ path: out('cards') })
})

test('結合テストの残っているルール（漏れと直し方）', async ({ page }) => {
  await page.goto('/#phases-it')
  await expect(page.locator('main')).toContainText('R9')
  await page.screenshot({ path: out('leaks') })
})

test('つながりを辿る（F-02）', async ({ page }) => {
  await page.goto('/#trace-F-02')
  await expect(page.locator('main')).toContainText('TC-07')
  await page.waitForTimeout(400)
  await page.screenshot({ path: out('trace') })
})

test('ルールセット', async ({ page }) => {
  await page.goto('/#rules')
  await expect(page.locator('main')).toContainText('R1')
  await page.screenshot({ path: out('rules') })
})

test('暗い配色', async ({ page }) => {
  await page.addInitScript(() => { localStorage.setItem('tadori-theme', 'dark') })
  await page.goto('/#phases')
  await expect(page.locator('.tl-row').first()).toBeVisible()
  await page.screenshot({ path: out('dark') })
})

test('プロダクト（WBS）', async ({ page }) => {
  await page.goto('/#browse')
  await expect(page.locator('main')).toContainText('W-01')
  await page.screenshot({ path: out('browse') })
})

test('用語', async ({ page }) => {
  await page.goto('/#glossary')
  await expect(page.locator('main table').first()).toBeVisible()
  await page.screenshot({ path: out('glossary') })
})
