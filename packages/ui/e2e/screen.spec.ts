import { expect, test, type Page } from '@playwright/test'
import { readFile } from 'node:fs/promises'

// 架空の見本の案件（備品貸出アプリ 改修 v1.2）で、画面の振る舞いを確かめる。
// 見た目の細部ではなく、人が使うときに困ること（動かない帯・押せないリンク・はみ出す札）を見る。

/** エージェントの指示を画面へ送る（MCP の screen と同じ口） */
async function agent(page: Page, body: Record<string, unknown>): Promise<void> {
  const res = await page.request.post('/api/agent', { headers: { 'x-tadori': '1', 'content-type': 'application/json' }, data: body })
  expect(res.ok()).toBe(true)
}

/** 1 日の進行を、材料のある日（エージェントの確認と、各担当の予定が並ぶ日）で開く */
async function openDaily(page: Page): Promise<void> {
  await page.goto('/#daily')
  await expect(page.locator('#daily-date')).toBeVisible()
  const loaded = page.waitForResponse(res => res.url().includes('/api/daily?date=2026-10-30'))
  await page.locator('#daily-date').fill('2026-10-30')
  await page.locator('#daily-date').dispatchEvent('change')
  // 今日の日付の画面から、10/30 の画面に描き変わるのを待つ（読み込みが返り、日付の欄が描き直される）
  await loaded
  await expect(page.locator('#daily-date')).toHaveValue('2026-10-30')
  await expect(page.locator('.daily-preview')).not.toBeEmpty()
}

test.describe('1 日の進行：今日動かす課題', () => {
  test('いちばん上に今日動かす課題を大きく、待ちだけの課題は小さく理由つきで、台帳の整備だけの課題は「今日の課題ではない」にたたむ', async ({ page }) => {
    const day = '2026-10-28'
    const post = (data: Record<string, unknown>) => page.request.post(`/api/daily/${day}/entries`, { headers: { 'x-tadori': '1', 'content-type': 'application/json' }, data })
    expect((await post({ who: '設計担当', section: 'today', issue: 'ISS-A', text: '画面を直した', tag: 'doing' })).ok()).toBe(true)
    expect((await post({ who: '設計担当', section: 'today', issue: 'ISS-A', text: 'レビューの返事を待つ', tag: 'wait' })).ok()).toBe(true)
    expect((await post({ who: '設計担当', section: 'today', issue: 'ISS-B', text: '先方の回答待ち', tag: 'wait' })).ok()).toBe(true)
    expect((await post({ who: '設計担当', section: 'upkeep', issue: 'ISS-C', text: '担当外として移した' })).ok()).toBe(true)
    await page.goto('/#daily')
    await expect(page.locator('#daily-date')).toBeVisible()
    const loaded = page.waitForResponse(res => res.url().includes(`/api/daily?date=${day}`))
    await page.locator('#daily-date').fill(day)
    await page.locator('#daily-date').dispatchEvent('change')
    await loaded
    const focus = page.locator('.daily-focus')
    await expect(focus.locator('.focus-active li')).toHaveText([/ISS-A/])
    await expect(focus.locator('.focus-waiting li')).toHaveText([/ISS-B.*先方の回答待ち/])
    // 待ちの行は本筋の工程に並べず、課題の最後の「待ち」の段へ
    const a = page.locator('.daily-issue[data-issue="ISS-A"]')
    await expect(a.locator('.issue-step-block .daily-text')).toHaveCount(1)
    await expect(a.locator('.issue-waits .daily-text')).toHaveCount(1)
    // 台帳の整備だけの課題は、たたんだ「今日の課題ではないもの」の中
    await expect(page.locator('.daily-others summary')).toContainText('今日の課題ではないもの（1 件）')
    await expect(page.locator('.daily-others .daily-issue[data-issue="ISS-C"]')).toHaveCount(1)
    await expect(page.locator('.daily-others')).not.toHaveAttribute('open', '')
  })
})

test.describe('1 日の進行：工程の段の並び', () => {
  test('【工程名】の段は、足した順ではなく WBS の工程・行の順に並ぶ', async ({ page }) => {
    const day = '2026-10-27'
    const post = (data: Record<string, unknown>) => page.request.post(`/api/daily/${day}/entries`, { headers: { 'x-tadori': '1', 'content-type': 'application/json' }, data })
    expect((await post({ who: '設計担当', section: 'today', issue: 'ISS-O', text: '【延滞者の貸出制限】あとの工程の作業', tag: 'doing' })).ok()).toBe(true)
    expect((await post({ who: '設計担当', section: 'today', issue: 'ISS-O', text: '【要件の整理】前の工程の作業', tag: 'done' })).ok()).toBe(true)
    await page.goto('/#daily')
    await expect(page.locator('#daily-date')).toBeVisible()
    const loaded = page.waitForResponse(res => res.url().includes(`/api/daily?date=${day}`))
    await page.locator('#daily-date').fill(day)
    await page.locator('#daily-date').dispatchEvent('change')
    await loaded
    const steps = page.locator('.daily-issue[data-issue="ISS-O"] .issue-step')
    await expect(steps).toHaveText(['要件の整理', '延滞者の貸出制限'])
  })

  test('WBS の作業の成果物へのリンク（wbs.tsv の links 列）は、工程の見出しの語がリンクになり、名前に無いものは後ろに「表示名 ↗」', async ({ page }) => {
    const day = '2026-10-25'
    const res = await page.request.post(`/api/daily/${day}/entries`, { headers: { 'x-tadori': '1', 'content-type': 'application/json' }, data: { who: '設計担当', section: 'today', issue: 'ISS-L', text: '指摘を直した', tag: 'doing', wbs: 'W-03' } })
    expect(res.ok()).toBe(true)
    await page.goto('/#daily')
    await expect(page.locator('#daily-date')).toBeVisible()
    const loaded = page.waitForResponse(r => r.url().includes(`/api/daily?date=${day}`))
    await page.locator('#daily-date').fill(day)
    await page.locator('#daily-date').dispatchEvent('change')
    await loaded
    const head = page.locator('.daily-issue[data-issue="ISS-L"] .issue-step').first()
    // 見本の W-03「基本設計レビュー」：「レビュー」の語がレビュー記録へ、指摘一覧は名前に無いので後ろに出る
    await expect(head.locator('a.daily-anchor')).toHaveText('レビュー')
    await expect(head.locator('a.daily-anchor')).toHaveAttribute('href', 'https://docs.example.com/review')
    await expect(head.locator('a.daily-link[data-external]')).toHaveText('指摘一覧 ↗')
    await expect(head.locator('a.daily-link[data-external]')).toHaveAttribute('href', 'https://sheets.example.com/notes')
    // 手元のフォルダのリンク：押すと「どの作業の何本目か」だけを server に送る（パスは送らない）。試験では OS に開かせない
    let sent: unknown = null
    await page.route('**/api/open-local', async route => { sent = route.request().postDataJSON(); await route.fulfill({ json: { opened: 'C:\\example\\review-notes' } }) })
    const local = head.locator('a.local-link')
    await expect(local).toHaveText('手元の控え ↗')
    await local.click()
    await expect.poll(() => sent).toEqual({ kind: 'task', id: 'W-03', index: 2 })
    await expect(head).toContainText('基本設計レビュー（W-03）')
  })

  test('課題ごとの文の形でも、行の本文の語（links の anchor）がリンクになり、本文に無いリンクは行の後ろに出る。WBS の番号は頭の W が無くても作業に当たる', async ({ page }) => {
    const day = '2026-10-19'
    const links = [
      { label: '結合試験仕様書', url: 'https://docs.example.com/it-spec', anchor: '結合試験' },
      { label: '試験の記録', url: 'https://docs.example.com/it-log' },
    ]
    // W-03 を「03」と頭の W なしで渡す
    const res = await page.request.post(`/api/daily/${day}/entries`, { headers: { 'x-tadori': '1', 'content-type': 'application/json' }, data: { who: '設計担当', section: 'today', issue: 'ISS-K', text: '結合試験を流した', tag: 'doing', wbs: '03', links } })
    expect(res.ok()).toBe(true)
    expect((await res.json()).entry.wbs).toEqual(['W-03'])
    await page.goto('/#daily')
    await expect(page.locator('#daily-date')).toBeVisible()
    const loaded = page.waitForResponse(r => r.url().includes(`/api/daily?date=${day}`))
    await page.locator('#daily-date').fill(day)
    await page.locator('#daily-date').dispatchEvent('change')
    await loaded
    const tree = page.locator('.daily-preview .tree-issue[data-issue="ISS-K"]')
    await expect(tree.locator('.tree-step')).toContainText('基本設計レビュー（W-03）')
    const row = tree.locator('.tree-step li').first()
    await expect(row.locator('a.daily-anchor')).toHaveText('結合試験')
    await expect(row.locator('a.daily-anchor')).toHaveAttribute('href', 'https://docs.example.com/it-spec')
    await expect(row.locator('a.daily-link')).toHaveText('試験の記録 ↗')
    await expect(row.locator('a.daily-link')).toHaveAttribute('href', 'https://docs.example.com/it-log')
  })

  test('課題ごとの文の形の並びは、案件の issue_order の順（並べていない課題は「*」の位置、止まっている課題をいちばん下に置ける）', async ({ page }) => {
    const day = '2026-10-20'
    // 書いた順：ISS-ORD-1 → ISS-K → ISS-ORD-2。テストの案件の issue_order は「ISS-ORD-2、*、ISS-ORD-1」（e2e/serve.mjs）
    for (const [issue, text] of [['ISS-ORD-1', '確認を待っている'], ['ISS-K', '結合試験を流した'], ['ISS-ORD-2', '画面を直した']]) {
      const res = await page.request.post(`/api/daily/${day}/entries`, { headers: { 'x-tadori': '1', 'content-type': 'application/json' }, data: { who: '設計担当', section: 'today', issue, text, tag: 'doing' } })
      expect(res.ok()).toBe(true)
    }
    await page.goto('/#daily')
    await expect(page.locator('#daily-date')).toBeVisible()
    const loaded = page.waitForResponse(r => r.url().includes(`/api/daily?date=${day}`))
    await page.locator('#daily-date').fill(day)
    await page.locator('#daily-date').dispatchEvent('change')
    await loaded
    // 見本の材料から出る自動の行の課題も並ぶので、このテストで書いた 3 つの課題の前後だけを見る
    const mine = ['ISS-ORD-1', 'ISS-K', 'ISS-ORD-2']
    await expect(page.locator('.daily-preview .tree-issue[data-issue="ISS-ORD-1"]')).toBeVisible()
    const order = (await page.locator('.daily-preview .tree-issue').evaluateAll(nodes => nodes.map(n => n.getAttribute('data-issue') ?? ''))).filter(id => mine.includes(id))
    expect(order).toEqual(['ISS-ORD-2', 'ISS-K', 'ISS-ORD-1'])
  })
})

test.describe('1 日の進行：本文の語の印（要点・注意）', () => {
  test('要点はマーカー、注意は下線で、課題ごとの要約・文の形・行の後ろに出る。コピーする文は本文のまま', async ({ page }) => {
    const day = '2026-10-24'
    const post = (data: Record<string, unknown>) => page.request.post(`/api/daily/${day}/entries`, { headers: { 'x-tadori': '1', 'content-type': 'application/json' }, data })
    expect((await post({ who: '設計担当', section: 'summary', issue: 'ISS-H', text: '結合試験を始めた。今日中に終える見込み', highlights: [{ anchor: '今日中に終える' }] })).ok()).toBe(true)
    expect((await post({ who: '設計担当', section: 'today', issue: 'ISS-H', text: '試験ケースを流した。期限は明日', tag: 'doing', highlights: [{ kind: 'note', anchor: '期限は明日' }] })).ok()).toBe(true)
    await page.goto('/#daily')
    await expect(page.locator('#daily-date')).toBeVisible()
    const loaded = page.waitForResponse(r => r.url().includes(`/api/daily?date=${day}`))
    await page.locator('#daily-date').fill(day)
    await page.locator('#daily-date').dispatchEvent('change')
    await loaded
    const issue = page.locator('.daily-issue[data-issue="ISS-H"]')
    await expect(issue.locator('.issue-now mark.daily-hl.hl-key')).toHaveText('今日中に終える')
    // 行の欄の後ろには印の語を並べない（行の続きの 1 行に見えて崩れて見えるため）。印は本文の中のマーカー・下線だけ
    await expect(issue.locator('.daily-badges mark')).toHaveCount(0)
    await expect(page.locator('.daily-preview mark.daily-hl.hl-note').first()).toHaveText('期限は明日')
    // 印は本文の流れのまま（枠で囲った 1 行にしない）
    // （画面が描き直されることがあるので、一度だけ読まずに、そうなるまで待って確かめる）
    const note = page.locator('.daily-preview mark.daily-hl.hl-note').first()
    await expect(note).toHaveCSS('display', 'inline')
    await expect(note).toHaveCSS('border-top-width', '0px')
  })
})

test.describe('1 日の進行：人が画面で引く印', () => {
  /** 要素の中の文字 word を選ぶ（人がドラッグで選んだのと同じ形）。選んだ所の真ん中の位置を返す */
  const selectWord = async (locator: import('@playwright/test').Locator, word: string) => { await locator.scrollIntoViewIfNeeded(); return locator.evaluate((root, w) => {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const at = (node.textContent ?? '').indexOf(w)
      if (at < 0) continue
      const range = document.createRange()
      range.setStart(node, at)
      range.setEnd(node, at + w.length)
      const selection = window.getSelection()
      selection?.removeAllRanges()
      selection?.addRange(range)
      const box = range.getBoundingClientRect()
      return { x: box.left + box.width / 2, y: box.top + box.height / 2 }
    }
    return null
  }, word) }
  /** 選んだ所の上で右クリックする（人と同じく、選んだ文字の上で） */
  /**
   * word を選んで、その上で右クリックし、メニューの item を押す。
   * 別の所の変更の読み直しで画面が描き直されると、選んだ所とメニューが消えることがあるので、メニューが出るまでまとめてやり直す
   */
  const markWith = async (page: import('@playwright/test').Page, tree: import('@playwright/test').Locator, word: string, item: string) => {
    await expect(async () => {
      await page.keyboard.press('Escape')
      const at = await selectWord(tree, word)
      expect(at).not.toBeNull()
      await page.mouse.click(at?.x ?? 0, at?.y ?? 0, { button: 'right' })
      await expect(page.locator('.mark-menu').getByRole('menuitem', { name: item })).toBeVisible({ timeout: 1000 })
    }).toPass({ timeout: 15_000 })
    await page.locator('.mark-menu').getByRole('menuitem', { name: item }).click()
  }

  test('文字を選んで右クリックでマーカー・下線を引け、引いた印を右クリックで外せる。印は日ごとのファイルに人の印として残る', async ({ page }) => {
    // やり直し（retry）や繰り返しでも前の回の行と混ざらないよう、回ごとに別の日にする
    const run = test.info().retry * 10 + test.info().repeatEachIndex
    const day = `2026-09-${String(1 + run).padStart(2, '0')}`
    const post = (data: Record<string, unknown>) => page.request.post(`/api/daily/${day}/entries`, { headers: { 'x-tadori': '1', 'content-type': 'application/json' }, data })
    expect((await post({ who: '設計担当', section: 'today', issue: 'ISS-M', text: '結合試験を始めた。残りは 2 件で、期限は明日', tag: 'doing' })).ok()).toBe(true)
    await page.goto('/#daily')
    await expect(page.locator('#daily-date')).toBeVisible()
    const loaded = page.waitForResponse(r => r.url().includes(`/api/daily?date=${day}`))
    await page.locator('#daily-date').fill(day)
    await page.locator('#daily-date').dispatchEvent('change')
    await loaded
    await page.locator('[data-group="issue"]').click()
    const tree = page.locator('.daily-preview .tree-issue[data-issue="ISS-M"]')
    await expect(tree).toContainText('残りは 2 件')

    await markWith(page, tree, '残りは 2 件', 'マーカー')
    await expect(tree.locator('mark.daily-hl.hl-key')).toHaveText('残りは 2 件')
    const saved = await (await page.request.get(`/api/daily?date=${day}`)).json() as { entries: Array<{ issue?: string; highlights?: unknown[] }> }
    expect(saved.entries.find(e => e.issue === 'ISS-M')?.highlights).toEqual([{ kind: 'key', anchor: '残りは 2 件', by: 'person' }])

    await markWith(page, tree, '期限は明日', '下線')
    await expect(tree.locator('mark.daily-hl.hl-note')).toHaveText('期限は明日')

    await expect(async () => {
      await page.keyboard.press('Escape')
      await tree.locator('mark.daily-hl.hl-key').click({ button: 'right', timeout: 1000 })
      await expect(page.locator('.mark-menu').getByRole('menuitem', { name: '印を外す' })).toBeVisible({ timeout: 1000 })
    }).toPass({ timeout: 15_000 })
    await page.locator('.mark-menu').getByRole('menuitem', { name: '印を外す' }).click()
    await expect(tree.locator('mark.daily-hl.hl-key')).toHaveCount(0)
    await expect(tree.locator('mark.daily-hl.hl-note')).toHaveText('期限は明日')
  })
})

test.describe('1 日の進行：その日の予定', () => {
  test('カレンダーの定例とその日の予定が、1 日の流れとして時刻の順に並び、課題を結んだ予定には行を書いた時刻、今日なら今の時刻の印が出る', async ({ page }) => {
    // 見本のカレンダー（examples/lend-v12/.tadori/calendar/）：平日の朝会 09:30・昼休み 12:00・木の週次の定例 14:00・夕会 18:00、
    // 2026-09-24（木）の予定 09:00・10:00・15:30。課題を結んだ予定と、行を書いた時刻は、届いた答えに足して描かせる
    const day = '2026-09-24'
    await page.route(`**/api/daily?date=${day}*`, async route => {
      const response = await route.fetch()
      const body = await response.json() as { timeline: Array<Record<string, unknown>> }
      const timeline = body.timeline.map(row => (row.id === 'e1' && row.source === 'day' ? { ...row, issue: 'ISS-T', written: ['09:12', '11:40'] } : row.id === 'e3' && row.source === 'day' ? { ...row, issue: 'ISS-U', written: [] } : row))
      await route.fulfill({ response, json: { ...body, timeline } })
    })
    // 今日がその日の 12:30 だとして見る（今の時刻の印と、過ぎた予定の「まだ行が無い」を確かめるため）
    await page.clock.setFixedTime(new Date(`${day}T12:30:00`))
    await page.goto('/#daily')
    await expect(page.locator('#daily-date')).toBeVisible()
    const loaded = page.waitForResponse(r => r.url().includes(`/api/daily?date=${day}`))
    await page.locator('#daily-date').fill(day)
    await page.locator('#daily-date').dispatchEvent('change')
    await loaded
    const panel = page.getByRole('region', { name: 'その日の予定' })
    await expect(panel.locator('.dl-item .dl-title')).toHaveText(['試験の結果を読む', '朝会', '観点表を書く', '昼休み', '週次の定例', '画面の直し', '夕会'], { timeout: 10_000 })
    await expect(panel.locator('.dl-item.kind-meeting')).toHaveCount(3)
    await expect(panel.locator('.dl-item.kind-break')).toHaveCount(1)
    await expect(panel.locator('[data-event="e1"][data-source="day"]')).toContainText('行を書いた時刻 09:12・11:40')
    // 15:30 の予定はまだ始まっていないので「まだ行が無い」とは言わない。今の時刻の印は、まだ始まっていない最初の予定の前に置く
    await expect(panel.locator('[data-event="e3"][data-source="day"]')).not.toContainText('まだ行が無い')
    await expect(panel.locator('.dl-list > li').nth(4)).toHaveClass(/dl-now/)
    await expect(panel.locator('.dl-now')).toContainText('12:30')
    await expect(panel.locator('.dl-item').nth(0)).toHaveClass(/past/)
  })
})

test.describe('カレンダー', () => {
  test('読み直しの途中で予定の窓を開いても、読み直しの描き直しで窓が消えない', async ({ page }) => {
    const day = '2026-09-24'
    await page.clock.setFixedTime(new Date(`${day}T08:00:00`))
    await page.goto(`/#calendar-${day}`)
    const event = page.locator('.cal-col[data-date="2026-09-24"] .cal-event', { hasText: '観点表を書く' })
    await expect(event).toBeVisible()
    // ここから先のカレンダーの読み込みを 1.5 秒遅らせる（遅い PC・大きい案件の代わり）
    await page.route('**/api/calendar?**', async route => { await new Promise(r => setTimeout(r, 1500)); await route.continue() })
    // ほかのアプリ（ここではエージェントの代わりに API）が案件の TSV を書き、画面が読み直しを始める
    const reloading = page.waitForRequest(r => r.url().includes('/api/calendar?'))
    const res = await page.request.post('/api/daily/2026-09-24/entries', { headers: { 'x-tadori': '1', 'content-type': 'application/json' }, data: { who: '検証担当', section: 'today', text: '読み直しの途中に書いた行' } })
    expect(res.ok()).toBe(true)
    await reloading
    // 読み直しが終わる前に、人が予定を押して窓を開く
    await event.click()
    const edit = page.getByRole('dialog', { name: '予定を直す' })
    await expect(edit).toBeVisible()
    await page.waitForTimeout(2500)
    await expect(edit).toBeVisible()
    await expect(edit.locator('input[name="title"]')).toHaveValue('観点表を書く')
    await edit.getByRole('button', { name: 'やめる' }).click()
    await expect(edit).toHaveCount(0)
    await expect(page.locator('.cal-week')).toBeVisible()
  })

  test('週の画面に定例とその日の予定が出て、空いた時刻を押して足した予定を、押して直し、消せる', async ({ page }) => {
    const day = '2026-09-24'
    await page.clock.setFixedTime(new Date(`${day}T08:00:00`))
    await page.goto(`/#calendar-${day}`)
    const week = page.locator('.cal-week')
    await expect(week.locator('.cal-day-head')).toHaveCount(7)
    // 月曜から日曜。2026-09-24 は木曜（4 列目）
    const thursday = week.locator('.cal-col[data-date="2026-09-24"]')
    await expect(thursday.locator('.cal-event .cal-event-title')).toContainText(['試験の結果を読む', '朝会', '観点表を書く', '昼休み', '週次の定例', '画面の直し', '夕会'])
    await expect(thursday.locator('.cal-event.regular')).toHaveCount(4)
    // 空いた所（金曜の 16 時）を押して足す
    await week.locator('.cal-slot[data-date="2026-09-25"][data-hour="16"]').click({ position: { x: 10, y: 5 } })
    const form = page.getByRole('dialog', { name: '予定を足す' })
    await expect(form.locator('input[name="start"]')).toHaveValue('16:00')
    await form.locator('input[name="title"]').fill('リリースの手順を読む')
    await form.getByRole('button', { name: '保存' }).click()
    const added = week.locator('.cal-col[data-date="2026-09-25"] .cal-event', { hasText: 'リリースの手順を読む' })
    await expect(added).toHaveCount(1)
    // 押して直す
    await added.click()
    const edit = page.getByRole('dialog', { name: '予定を直す' })
    await edit.locator('input[name="title"]').fill('リリースの手順を書く')
    await edit.getByRole('button', { name: '保存' }).click()
    await expect(week.locator('.cal-col[data-date="2026-09-25"] .cal-event', { hasText: 'リリースの手順を書く' })).toHaveCount(1)
    // 消す
    await week.locator('.cal-col[data-date="2026-09-25"] .cal-event', { hasText: 'リリースの手順を書く' }).click()
    await page.getByRole('dialog', { name: '予定を直す' }).getByRole('button', { name: '消す' }).click()
    await expect(week.locator('.cal-event', { hasText: 'リリースの手順' })).toHaveCount(0)
    // 月の画面にも出る。日付を押すとその週へ戻る
    await page.getByRole('button', { name: '月', exact: true }).click()
    await expect(page.locator('.cal-cell[data-date="2026-09-24"] .cal-chip').first()).toBeVisible()
    await expect(page.locator('.cal-cell[data-date="2026-09-24"] .cal-more')).toContainText('ほか 4 件')
  })
})

test.describe('1 日の進行：工程の状態と行の印の食い違い', () => {
  test('未着手の工程に「作業中」の行があると、待ちの注意と同じ並びに 1 行で知らせる', async ({ page }) => {
    const day = '2026-10-23'
    // 見本の W-09「試験ケースの作成」は todo（statuses.tsv のいちばん上＝未着手）
    const res = await page.request.post(`/api/daily/${day}/entries`, { headers: { 'x-tadori': '1', 'content-type': 'application/json' }, data: { who: '検証担当', section: 'today', text: '試験ケースを書き始めた', tag: 'doing', wbs: 'W-09' } })
    expect(res.ok()).toBe(true)
    await page.goto('/#daily')
    await expect(page.locator('#daily-date')).toBeVisible()
    const loaded = page.waitForResponse(r => r.url().includes(`/api/daily?date=${day}`))
    await page.locator('#daily-date').fill(day)
    await page.locator('#daily-date').dispatchEvent('change')
    await loaded
    await expect(page.locator('.daily-mismatch-note')).toContainText('（W-09）は「未着手」なのに 作業中 の行があります')
  })
})

test.describe('画面の見た目を返す（capture）', () => {
  test('開いている画面・押されている並べ方・中身の文字を返す。範囲を決めればその部分だけ', async ({ page }) => {
    await openDaily(page)
    await page.getByRole('button', { name: '欄ごと' }).click()
    // capture は開いている画面のうち最初に答えたものを返す。ほかの試験（i18n.spec など）の画面が同時に開いていると
    // そちらが答えることがあるので、この画面（#daily）が答えるまで聞き直す
    let capture = { hash: '', heading: '', pressed: [] as string[], text: '' }
    await expect.poll(async () => {
      const res = await page.request.post('/api/capture', { headers: { 'x-tadori': '1', 'content-type': 'application/json' }, data: {} })
      if (!res.ok()) return ''
      capture = (await res.json() as { capture: typeof capture }).capture
      return `${capture.hash} ${capture.pressed.includes('欄ごと')}`
    }, { timeout: 15_000 }).toBe('#daily true')
    expect(capture.heading).toBe('1 日の進行')
    expect(capture.pressed).toContain('欄ごと')
    expect(capture.text).toContain('次の作業日')
    let part = { hash: '', found: false, text: '' }
    await expect.poll(async () => {
      const res = await page.request.post('/api/capture', { headers: { 'x-tadori': '1', 'content-type': 'application/json' }, data: { area: '.daily-preview' } })
      if (!res.ok()) return false
      part = (await res.json() as { capture: typeof part }).capture
      return part.hash === '#daily' && part.found
    }, { timeout: 15_000 }).toBe(true)
    expect(part.text).not.toContain('文をコピー')
  })

  test('image を付けると、同じ所の PNG の画像を一時フォルダのファイルにして、その場所を返す', async ({ page }) => {
    await openDaily(page)
    let shot = { hash: '', imagePath: '', imageError: '' }
    await expect.poll(async () => {
      const res = await page.request.post('/api/capture', { headers: { 'x-tadori': '1', 'content-type': 'application/json' }, data: { area: '.daily-preview', image: true } })
      if (!res.ok()) return ''
      shot = (await res.json() as { capture: typeof shot }).capture
      return shot.hash === '#daily' ? (shot.imagePath ? 'image' : `no image: ${shot.imageError}`) : 'other screen'
    }, { timeout: 30_000 }).toBe('image')
    const png = await readFile(shot.imagePath)
    // PNG の頭の 8 バイトと、白紙でない大きさ
    expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
    expect(png.length).toBeGreaterThan(2000)
  })
})

test.describe('幅の狭い窓', () => {
  test('左の案内は上に 1 行で畳まれ、本文に重ならず、ページが横に動かない', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 })
    await page.goto('/#daily')
    await expect(page.locator('#view h1').first()).toBeVisible()
    const aside = await page.locator('aside').boundingBox()
    const main = await page.locator('.main').boundingBox()
    // 左の案内は窓の幅いっぱいの上の段になり、本文はその下から始まる
    expect(aside?.width ?? 0).toBeGreaterThan(380)
    expect(main?.x ?? -1).toBe(0)
    expect(main?.y ?? 0).toBeGreaterThanOrEqual((aside?.y ?? 0) + (aside?.height ?? 0) - 1)
    // 案内は 1 行（折り返さず横に送る）
    expect(aside?.height ?? 999).toBeLessThan(70)
    // ページ全体は横にはみ出さない
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
    // 開いている画面の案内は、上の段の見える所にある
    const current = await page.locator('nav a[aria-current="page"]').boundingBox()
    expect((current?.x ?? -1) + (current?.width ?? 0)).toBeLessThanOrEqual(390)
  })
})

test.describe('上の帯と左の列は動かない', () => {
  test('中身が長い画面でスクロールしても、上の帯は窓の上に残り、動くのは上の帯の下の中身だけ', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 600 })
    await page.goto('/#glossary')
    await expect(page.getByRole('heading', { name: '用語' })).toBeVisible()
    const scroller = page.locator('.main > main')
    // 用語の一覧が描き終わって、中身が窓より長くなってから送る（描く前に送ると 0 のままで落ちることがあった）
    await expect.poll(() => scroller.evaluate(el => el.scrollHeight - el.clientHeight)).toBeGreaterThan(600)
    // 描き直しで位置が 0 に戻ることがあるので、送って読むのを、動くまでくり返して確かめる
    await expect.poll(() => scroller.evaluate(el => { el.scrollTop = 600; return el.scrollTop })).toBeGreaterThan(0)
    // ページ全体は動かない（スクロールバーが上の帯にかからない）
    expect(await page.evaluate(() => document.scrollingElement?.scrollTop ?? 0)).toBe(0)
    const bar = await page.locator('.topbar').boundingBox()
    expect(bar?.y).toBe(0)
    // スクロールする所は、上の帯より下から始まる
    const area = await scroller.boundingBox()
    expect(area?.y ?? 0).toBeGreaterThanOrEqual((bar?.y ?? 0) + (bar?.height ?? 0) - 1)
  })
})

test.describe('リリースまでの残課題', () => {
  test('工程ごとに漏れと承認待ちを出し、割合や点数は出さない', async ({ page }) => {
    await page.goto('/#phases')
    await expect(page.locator('#view')).toContainText('基本設計')
    await expect(page.locator('#summary')).toContainText('漏れ 4 件')
    await expect(page.locator('#view')).not.toContainText('%')
  })

  test('上の帯に、最後のチェック（いつ・誰）を出し、押すとチェックの記録へ移る', async ({ page }) => {
    await page.goto('/#phases')
    const chip = page.locator('.last-check')
    await expect(chip).toContainText('最後のチェック')
    await chip.click()
    await expect(page).toHaveURL(/#log$/)
  })
})

test.describe('つながりを辿る', () => {
  test('正本の表にある行は、正本へのリンク（新しいタブ）と反映の記録を出す。記録が無ければ「古い」', async ({ page }) => {
    await page.goto('/#trace-F-02')
    const link = page.locator('.sp-card .origin-link')
    await expect(link).toHaveAttribute('href', 'https://issues.example.com/lend-v12')
    await expect(link).toHaveAttribute('target', '_blank')
    await expect(link).toHaveAttribute('rel', /noopener/)
    await expect(page.locator('.sp-card .origin.stale')).toContainText('古い')
  })
})

test.describe('1 日の進行', () => {
  test('文の形は見出し・番号付きの一覧・印の札で描き、WBS の番号は画面の中のその場所へのリンクにする', async ({ page }) => {
    await openDaily(page)
    const preview = page.locator('.daily-preview')
    await expect(preview.locator('h3').first()).toContainText('今日')
    await expect(preview.locator('.daily-preview-list li').first()).toBeVisible()
    await expect(preview.locator('.daily-pill').first()).toHaveText(/^(確認|予定)$/)
    await expect(preview.locator('a.daily-ref', { hasText: 'W-03' }).first()).toHaveAttribute('href', '#browse-W-03')
    // 文そのもの（コピーする文字）には URL や画面の飛び先を混ぜない
    await expect(preview).not.toContainText('#browse-')
  })

  test('担当で絞ると、その人の行だけになる（役割で書いた行も含む）', async ({ page }) => {
    await openDaily(page)
    // 絞る前は全員の行（行の頭の担当の札で見分ける）。設計担当の行は、絞ったあとも同じ数だけ残る
    const owners = await page.locator('.daily-entry .daily-who').allTextContents()
    const mine = owners.filter(o => o.includes('設計担当')).length
    expect(mine).toBeGreaterThan(0)
    expect(mine).toBeLessThan(owners.length)
    await page.locator('#who-filter').selectOption('設計担当')
    await expect(page.locator('.daily-entry')).toHaveCount(mine)
    await page.locator('#who-filter').selectOption('')
  })

  test('行の本文の欄は行の幅を使い、長い行も途中で切れない', async ({ page }) => {
    await openDaily(page)
    const input = page.locator('.daily-text').first()
    const fits = await input.evaluate((el: HTMLInputElement) => el.scrollWidth <= el.clientWidth + 1)
    expect(fits).toBe(true)
  })
})

test.describe('エージェントの専用カーソル', () => {
  test('窓の右端にあるものを指しても、一言の札は窓の中に収まる', async ({ page }) => {
    await openDaily(page)
    await agent(page, { action: 'point', target: 'W-03', message: '設計担当の次の作業です。W-03 はレビュー中のまま、予定より遅れています' })
    const label = page.locator('.agent-bubble')
    await expect(label).toBeVisible()
    const box = await label.boundingBox()
    const width = page.viewportSize()?.width ?? 0
    expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(width)
    expect(box?.x ?? -1).toBeGreaterThanOrEqual(0)
  })

  test('四隅と四辺の近くのものを指しても、吹き出しは窓の中に収まり、しっぽは指した所の側を向く', async ({ page }) => {
    await openDaily(page)
    const view = page.viewportSize() ?? { width: 0, height: 0 }
    // 窓の四隅と四辺の中ほどに、指す的を置く（画面の作りに左右されないように、試験のときだけ足す）
    const spots = {
      '左上': { left: '4px', top: '4px' }, '上': { left: '50%', top: '4px' }, '右上': { right: '4px', top: '4px' },
      '右': { right: '4px', top: '50%' }, '右下': { right: '4px', bottom: '4px' }, '下': { left: '50%', bottom: '4px' },
      '左下': { left: '4px', bottom: '4px' }, '左': { left: '4px', top: '50%' },
    }
    await page.evaluate(entries => {
      for (const [name, pos] of entries) {
        const b = document.createElement('button')
        b.textContent = `的${name}`
        Object.assign(b.style, { position: 'fixed', zIndex: '100', ...pos })
        document.body.appendChild(b)
      }
    }, Object.entries(spots))
    const message = 'この欄を見てください。長い一言でも、窓の端で切れずに折り返して、全文が読めるように置きます。'
    for (const name of Object.keys(spots)) {
      // 的ごとに文を変える（同じ文だと、前の的の吹き出しのまま測ってしまう）
      const text = `${name}：${message}`
      await agent(page, { action: 'point', target: `的${name}`, message: text })
      const bubble = page.locator('.agent-bubble')
      await expect(bubble).toContainText(text)
      // 動き終わるまで待つ（置き場所は動き出しで決まるが、出てくる動きの途中を測らない）
      await page.waitForTimeout(300)
      const b = await bubble.boundingBox()
      const t = await page.getByRole('button', { name: `的${name}`, exact: true }).boundingBox()
      if (!b || !t) throw new Error(`${name}: 吹き出しか的が見えない`)
      expect(b.x, `${name} の左`).toBeGreaterThanOrEqual(0)
      expect(b.y, `${name} の上`).toBeGreaterThanOrEqual(0)
      expect(b.x + b.width, `${name} の右`).toBeLessThanOrEqual(view.width)
      expect(b.y + b.height, `${name} の下`).toBeLessThanOrEqual(view.height)
      expect(b.width, `${name} の幅（折り返す）`).toBeLessThanOrEqual(281)
      // 吹き出しは指した所に重ならず、しっぽの側に的がある
      const side = await bubble.getAttribute('data-side')
      if (side === 'above') expect(b.y + b.height, name).toBeLessThanOrEqual(t.y)
      if (side === 'below') expect(b.y, name).toBeGreaterThanOrEqual(t.y + t.height)
      if (side === 'right') expect(b.x, name).toBeGreaterThanOrEqual(t.x + t.width)
      if (side === 'left') expect(b.x + b.width, name).toBeLessThanOrEqual(t.x)
    }
  })

  test('吹き出しは文の長さに応じて残る（短い既定で消えない）。押すと消える', async ({ page }) => {
    await openDaily(page)
    const message = '設計担当の次の作業です。W-03 はレビュー中のまま、予定より遅れています。理由と次の手を確かめてください。'
    await agent(page, { action: 'point', target: 'W-03', message })
    const bubble = page.locator('.agent-bubble')
    await expect(bubble).toContainText(message)
    // 前の既定（2.6 秒）を過ぎても残る（最低 5 秒＋文の長さ）
    await page.waitForTimeout(3500)
    await expect(bubble).toBeVisible()
    await bubble.click()
    await expect(bubble).toBeHidden()
  })

  test('seconds を渡すとその秒数で消え、マウスを乗せている間は消えない。× でも消える', async ({ page }) => {
    await openDaily(page)
    const bubble = page.locator('.agent-bubble')
    await agent(page, { action: 'point', target: 'W-03', message: '一秒だけ出す一言', seconds: 1 })
    await expect(bubble).toContainText('一秒だけ出す一言')
    await bubble.hover()
    await page.waitForTimeout(1800)
    await expect(bubble).toBeVisible()
    await page.mouse.move(2, 2)
    await expect(bubble).toBeHidden({ timeout: 4000 })

    await agent(page, { action: 'point', target: 'W-03', message: '× で閉じる一言', seconds: 30 })
    await expect(bubble).toContainText('× で閉じる一言')
    await bubble.getByRole('button', { name: '閉じる' }).click()
    await expect(bubble).toBeHidden()
  })

  test('filter で、どの画面もその人の分に絞る', async ({ page }) => {
    await page.goto('/#phases')
    await agent(page, { action: 'filter', value: '検証担当' })
    await expect(page.locator('#who-filter')).toHaveValue('検証担当')
    await agent(page, { action: 'filter', value: '' })
    await expect(page.locator('#who-filter')).toHaveValue('')
  })
})

test.describe('1 日の進行の行のリンクと担当', () => {
  test('担当で絞っていないときは、見出しの横に「全員」、各行の頭に担当の札を出す。絞ると出さない', async ({ page }) => {
    await openDaily(page)
    await expect(page.locator('.daily-section h2 .daily-scope').first()).toHaveText('全員')
    await expect(page.locator('.daily-entry .daily-who').first()).toBeVisible()
    await page.locator('#who-filter').selectOption('設計担当')
    await expect(page.locator('.daily-section h2 .daily-scope').first()).toHaveText('設計担当')
    await expect(page.locator('.daily-entry .daily-who')).toHaveCount(0)
    await page.locator('#who-filter').selectOption('')
  })

  test('印の選び欄にカーソルが残っていても、エージェントが行を足せば、読み直さずに画面に出る', async ({ page }) => {
    await openDaily(page)
    // 印を選んだあとのように、画面の欄（打っている途中ではないもの）にカーソルを残す
    await page.locator('.daily-entry .daily-tag').first().focus()
    const res = await page.request.post('/api/daily/2026-10-30/entries', {
      headers: { 'x-tadori': '1', 'content-type': 'application/json' },
      data: { section: 'today', who: '設計担当', text: 'エージェントがほかで書いた行' },
    })
    expect(res.ok()).toBe(true)
    // 見張りの知らせ（TSV が変わった）で読み直す。押し直しも窓の切り替えもしない
    await expect(page.locator('.daily-preview')).toContainText('エージェントがほかで書いた行')
  })

  test('links を付けた行は、行の末尾に「表示名 ↗」を出し、押すと新しいタブで開く。URL は文字に出さない', async ({ page }) => {
    const res = await page.request.post('/api/daily/2026-10-30/entries', {
      headers: { 'x-tadori': '1', 'content-type': 'application/json' },
      data: { section: 'today', who: '設計担当', text: 'QA を返した', links: [{ label: 'QA表', url: 'https://sheets.example.com/qa#row=12' }] },
    })
    expect(res.ok()).toBe(true)
    await openDaily(page)
    const link = page.locator('.daily-entry .daily-link', { hasText: 'QA表 ↗' })
    await expect(link).toHaveAttribute('href', 'https://sheets.example.com/qa#row=12')
    await expect(link).toHaveAttribute('target', '_blank')
    await expect(page.locator('.daily-entry').filter({ hasText: 'QA表' })).not.toContainText('https://')
    // 文の形では、補足の「QA表：URL」も「QA表 ↗」のリンクにする
    await expect(page.locator('.daily-preview a', { hasText: 'QA表 ↗' })).toHaveAttribute('href', 'https://sheets.example.com/qa#row=12')
  })

  test('待ちの行に結んだチャットのスレッドは「Slack のスレッド ↗」のリンクで出し、チャットの投稿でない URL は断る', async ({ page }) => {
    const thread = 'https://example.slack.com/archives/C0123ABCD/p1700000000123456'
    const res = await page.request.post('/api/daily/2026-10-30/entries', {
      headers: { 'x-tadori': '1', 'content-type': 'application/json' },
      data: { section: 'today', who: '設計担当', text: '〈A さんの確認待ち〉', thread },
    })
    expect(res.ok()).toBe(true)
    const wrong = await page.request.post('/api/daily/2026-10-30/entries', {
      headers: { 'x-tadori': '1', 'content-type': 'application/json' },
      data: { section: 'today', who: '設計担当', text: 'x', thread: 'https://example.com/a' },
    })
    expect(wrong.status()).toBe(400)
    await openDaily(page)
    const link = page.locator('.daily-entry .thread-link', { hasText: 'Slack のスレッド ↗' })
    await expect(link).toHaveAttribute('href', thread)
    await expect(link).toHaveAttribute('target', '_blank')
    // トークンを置いていない試験の server では、返事の有無は未確認と出る
    const row = page.locator('.daily-entry').filter({ has: page.locator('.thread-link') }).first()
    await expect(row.locator('.reply-chip')).toHaveText('返事は未確認')
  })

  test('Slack の口が答えた返事の有無を、スレッドのリンクの横に札で出す（返事あり・まだ・読めない）', async ({ page }) => {
    const thread = 'https://example.slack.com/archives/C0123ABCD/p1700000000999999'
    const res = await page.request.post('/api/daily/2026-10-30/entries', {
      headers: { 'x-tadori': '1', 'content-type': 'application/json' },
      data: { section: 'today', who: '設計担当', text: '〈B さんの確認待ち〉', thread },
    })
    const { entry } = await res.json() as { entry: { id: string } }
    // 実際の Slack にはつながないので、server の答えの replies だけを差し替えて、画面の出し方を見る
    await page.route('**/api/daily?*', async route => {
      const body = await (await route.fetch()).json() as Record<string, unknown>
      await route.fulfill({ json: { ...body, replies: { [entry.id]: { state: 'answered', by: 'B さん', at: '2026-10-30T10:05' } } } })
    })
    await openDaily(page)
    const row = page.locator('.daily-entry').filter({ has: page.locator(`[data-entry="${entry.id}"]`) })
    await expect(row.locator('.reply-chip')).toHaveText('返事あり：B さん 10/30 10:05')
    await expect(row.locator('.reply-chip')).toHaveClass(/ok/)
    // 描き直しの読み込みが試験の終わりをまたいで差し替えに入らないよう、外してから終える
    await page.unrouteAll({ behavior: 'ignoreErrors' })
  })

  test('デスクトップアプリの窓では、リンクを押すといつものブラウザの小さな窓で開き、Ctrl＋クリックならふつうのタブで開く', async ({ page }) => {
    // Tauri の窓の代わり：呼ばれた命令と URL を覚えるだけ。窓の操作は何もしない
    await page.addInitScript(() => {
      const w = window as unknown as { __invoked: string[], __TAURI__: unknown }
      w.__invoked = []
      const win = new Proxy({}, { get: () => () => Promise.resolve(false) })
      w.__TAURI__ = {
        window: { getCurrentWindow: () => win },
        core: { invoke: (command: string, args?: { url?: string }) => { w.__invoked.push(`${command} ${args?.url ?? ''}`.trim()); return Promise.resolve([]) } },
      }
    })
    await page.request.post('/api/daily/2026-10-30/entries', {
      headers: { 'x-tadori': '1', 'content-type': 'application/json' },
      data: { section: 'today', who: '設計担当', text: '課題を見た', links: [{ label: '課題', url: 'https://tracker.example.com/view/A-1' }] },
    })
    await openDaily(page)
    const link = page.locator('.daily-entry .daily-link', { hasText: '課題 ↗' }).first()
    await link.click()
    await link.click({ modifiers: ['Control'] })
    const invoked = await page.evaluate(() => (window as unknown as { __invoked: string[] }).__invoked)
    expect(invoked.filter(c => c.includes('tracker.example.com'))).toEqual(['peek_external https://tracker.example.com/view/A-1', 'open_external https://tracker.example.com/view/A-1'])
    await expect(link).toHaveAttribute('title', /Ctrl＋クリック/)
  })

  test('小さな窓の命令を持たない古いアプリでは、リンクを押すとふつうのタブで開き、断りの知らせは出さない', async ({ page }) => {
    await page.addInitScript(() => {
      const w = window as unknown as { __invoked: string[], __TAURI__: unknown }
      w.__invoked = []
      const win = new Proxy({}, { get: () => () => Promise.resolve(false) })
      w.__TAURI__ = {
        window: { getCurrentWindow: () => win },
        core: { invoke: (command: string, args?: { url?: string }) => {
          w.__invoked.push(`${command} ${args?.url ?? ''}`.trim())
          return command === 'peek_external' ? Promise.reject(new Error(`${command} not allowed. Command not found`)) : Promise.resolve([])
        } },
      }
    })
    await page.request.post('/api/daily/2026-10-30/entries', {
      headers: { 'x-tadori': '1', 'content-type': 'application/json' },
      data: { section: 'today', who: '設計担当', text: '古いアプリで課題を見た', links: [{ label: '古い課題', url: 'https://tracker.example.com/view/A-2' }] },
    })
    await openDaily(page)
    await page.locator('.daily-entry .daily-link', { hasText: '古い課題 ↗' }).first().click()
    await expect.poll(() => page.evaluate(() => (window as unknown as { __invoked: string[] }).__invoked.filter(c => c.includes('A-2'))))
      .toEqual(['peek_external https://tracker.example.com/view/A-2', 'open_external https://tracker.example.com/view/A-2'])
    await expect(page.getByText('Command not found')).toHaveCount(0)
  })

  test('足した行には最後に直した時刻を「HH:MM 更新」で出し、古いままの待ちの行には印と件数の知らせを出す', async ({ page }) => {
    const res = await page.request.post('/api/daily/2026-10-30/entries', {
      headers: { 'x-tadori': '1', 'content-type': 'application/json' },
      data: { section: 'today', who: '設計担当', text: '上長に確認', badges: [{ text: '確認中', tone: 'wait' }] },
    })
    const { entry } = await res.json() as { entry: { id: string } }
    // 古さは時刻で決まるので、server の答えに「古い待ち」を足して画面の出し方だけを見る
    await page.route('**/api/daily?*', async route => {
      const body = await (await route.fetch()).json() as Record<string, unknown>
      await route.fulfill({ json: { ...body, stale: { ids: [entry.id], hours: 3 } } })
    })
    await openDaily(page)
    const row = page.locator('.daily-entry').filter({ has: page.locator(`[data-entry="${entry.id}"]`) })
    await expect(row.locator('.daily-updated')).toHaveText(/^(\d{1,2}\/\d{1,2} )?\d{2}:\d{2} 更新$/)
    await expect(row).toHaveClass(/stale/)
    await expect(row.locator('.daily-stale')).toHaveText('3 時間以上 更新なし')
    await expect(page.locator('.daily-stale-note')).toContainText('待ちの行のうち 1 件が 3 時間以上 更新されていません')
    // 描き直しの読み込みが試験の終わりをまたいで差し替えに入らないよう、外してから終える
    await page.unrouteAll({ behavior: 'ignoreErrors' })
  })

  test('チェックの記録をつないだ行にはしるしの札を出し、押すとチェックの記録の画面でその回を開く', async ({ page }) => {
    const run = '20261028100000-1' // 見本の案件の節目の記録
    const res = await page.request.post('/api/daily/2026-10-30/entries', {
      headers: { 'x-tadori': '1', 'content-type': 'application/json' },
      data: { section: 'today', who: '設計担当', text: '試験ケースを確かめた', tag: 'done', checks: [run] },
    })
    const { entry } = await res.json() as { entry: { id: string } }
    await openDaily(page)
    const row = page.locator('.daily-entry').filter({ has: page.locator(`[data-entry="${entry.id}"]`) })
    const mark = row.locator('.daily-mark')
    await expect(mark).toHaveText('チェック済み')
    await expect(page.locator('.daily-preview')).toContainText('試験ケースを確かめた〈チェック済み〉')
    await mark.click()
    await expect(page).toHaveURL(new RegExp(`#log-${run}$`))
    const opened = page.locator(`.cp-run[data-run="${run}"]`)
    await expect(opened).toHaveAttribute('open', '')
    await expect(opened).toHaveClass(/cp-focus/)
  })
})

test.describe('1 日の進行の文の形の担当', () => {
  test('担当で絞っていないときは、文の形の行の頭の担当名を札にする（「：」は札に出さない）。絞ると出さない', async ({ page }) => {
    await openDaily(page)
    const who = page.locator('.daily-preview .daily-who').first()
    await expect(who).toBeVisible()
    await expect(who).not.toContainText('：')
    await page.locator('#who-filter').selectOption('設計担当')
    await expect(page.locator('.daily-preview .daily-who')).toHaveCount(0)
    await page.locator('#who-filter').selectOption('')
  })

  test('前の読み込みの返事が後から届いても、あとで選んだ担当の画面を上書きしない', async ({ page }) => {
    await openDaily(page)
    await page.locator('#who-filter').selectOption('設計担当')
    await expect(page.locator('.daily-preview .daily-who')).toHaveCount(0)
    // 担当で絞らない読み込みだけを遅らせる（絞った読み込みより後に返る）
    const unfiltered = (url: URL) => url.pathname === '/api/daily' && !url.searchParams.has('who')
    await page.route(unfiltered, async route => {
      await new Promise(resolve => setTimeout(resolve, 1500))
      await route.continue()
    })
    const late = page.waitForResponse(res => res.url().includes('/api/daily?date=2026-10-30') && !res.url().includes('who='))
    await page.locator('#who-filter').selectOption('')
    await page.locator('#who-filter').selectOption('設計担当')
    await late
    await page.unroute(unfiltered)
    await expect(page.locator('#who-filter')).toHaveValue('設計担当')
    await expect(page.locator('.daily-preview .daily-who')).toHaveCount(0)
    await page.locator('#who-filter').selectOption('')
  })
})

test.describe('バージョンと更新', () => {
  const newer = { current: '0.1.0', latest: '0.2.0', isNewer: true, releaseUrl: 'https://github.com/meta-taro/tadori/releases/tag/v0.2.0', downloadUrl: 'https://meta-taro.github.io/tadori/download.html' }

  test('新しい版があれば上の帯に札を出し、押すと配布のページを開くリンクを出す', async ({ page }) => {
    await page.route('**/api/update', route => route.fulfill({ json: newer }))
    await page.goto('/#phases')
    const chip = page.locator('.update-chip')
    await expect(chip).toHaveText('新しい版 0.2.0')
    await chip.click()
    const panel = page.getByRole('dialog', { name: 'バージョンと更新' })
    await expect(panel).toContainText('新しい版 0.2.0 があります')
    await expect(panel.getByRole('link', { name: '配布のページを開く' })).toHaveAttribute('href', newer.downloadUrl)
    // ブラウザで開いた画面には、入れ替えのボタンを出さない（入れ替えられるのはデスクトップアプリだけ）
    await expect(panel.getByRole('button', { name: '更新して再起動' })).toHaveCount(0)
    await panel.getByRole('button', { name: '閉じる' }).click()
    await expect(panel).toHaveCount(0)
  })

  test('デスクトップアプリの窓なら、押すだけで新しい版に入れ替えて再起動するボタンを出す', async ({ page }) => {
    // Tauri の窓の代わり：呼ばれた命令を覚えるだけ（窓の帯の部品は無いので、帯は作らない）
    await page.addInitScript(() => {
      const w = window as unknown as { __invoked: string[], __TAURI__: unknown }
      w.__invoked = []
      w.__TAURI__ = { core: { invoke: (command: string) => { w.__invoked.push(command); return new Promise(() => {}) } } }
    })
    await page.route('**/api/update', route => route.fulfill({ json: newer }))
    await page.goto('/#phases')
    await page.locator('.update-chip').click()
    const panel = page.getByRole('dialog', { name: 'バージョンと更新' })
    const install = panel.getByRole('button', { name: '更新して再起動' })
    await install.click()
    await expect(panel).toContainText('新しい版を入れています')
    await expect(install).toBeDisabled()
    expect(await page.evaluate(() => (window as unknown as { __invoked: string[] }).__invoked)).toEqual(['install_update'])
  })

  test('最新なら札を出さず、確かめられないときは理由を出す（「最新」と決めつけない）', async ({ page }) => {
    await page.goto('/#phases')
    await expect(page.locator('#summary')).toContainText('漏れ')
    await expect(page.locator('.update-chip')).toHaveCount(0)
    // 画面が配る update.js を、ブラウザの中で読み込んで開く（型の検査では、ブラウザの URL は解決できないので文字で渡す）
    await page.evaluate(async path => { const m = await import(path); await m.showUpdatePanel() }, '/update.js')
    const panel = page.getByRole('dialog', { name: 'バージョンと更新' })
    await expect(panel).toContainText('tadori 0.1.0')
    await expect(panel).toContainText('切ってあります')
  })
})

test.describe('server の中の例外と版', () => {
  test('server が落ちたら、画面に例外の要点と記録の場所を出す（「ターミナルを見て」ではなく）', async ({ page }) => {
    await page.route('**/api/daily?*', route => route.fulfill({ status: 500, json: { error: 'サーバーの中で問題が起きました：x is not a function', logFile: 'C:/logs/server-2026-11-09.log' } }))
    await page.goto('/#daily')
    await expect(page.locator('#view')).toContainText('x is not a function')
    await expect(page.locator('#view')).toContainText('server-2026-11-09.log')
  })

  test('server が元のコードより古い版なら、上の帯に知らせる', async ({ page }) => {
    await page.route('**/api/version', route => route.fulfill({ json: { version: '0.1.0', builtAt: '2026-11-09T04:50:00.000Z', commit: 'abc1234', isStale: true } }))
    await page.goto('/#phases')
    await expect(page.locator('.stale-chip')).toHaveText('server が古い版です')
  })
})

test.describe('別の所の変更の反映と、書きかけのフォーム', () => {
  test('選び直しただけのフォームも、別の所の変更を読み直したときに消えない', async ({ page }) => {
    // 別の所で変わったという知らせ（changed）を、つなぐたびに 1 回送る（切れると EventSource がつなぎ直す）
    let connects = 0
    await page.route('**/api/events', route => { connects += 1; return route.fulfill({ headers: { 'content-type': 'text/event-stream' }, body: 'retry: 200\nevent: changed\ndata: x\n\n' }) })
    await page.goto('/#rules')
    await page.getByRole('button', { name: 'ルールを足す' }).click()
    const form = page.locator('#rule-form')
    await form.locator('[name="kind"]').selectOption('filled')
    await form.locator('[name="kind"]').evaluate(el => (el as HTMLSelectElement).blur())
    const before = connects
    await expect.poll(() => connects, { timeout: 10_000 }).toBeGreaterThan(before + 1)
    await expect(form).toBeVisible()
    await expect(form.locator('[name="kind"]')).toHaveValue('filled')
  })
})

test.describe('ルールを画面から足す・直す・消す', () => {
  test('空いている ID で足すと、すぐ一覧に出る。直す・消すもできる', async ({ page }) => {
    await page.goto('/#rules')
    await page.getByRole('button', { name: 'ルールを足す' }).click()
    const form = page.locator('#rule-form')
    await expect(form.locator('[name="id"]')).toHaveValue(/^R\d+$/)
    const id = await form.locator('[name="id"]').inputValue()
    await form.locator('[name="phase"]').selectOption('it')
    await form.locator('[name="kind"]').selectOption('filled')
    await form.locator('[name="from"]').fill('TC')
    await form.locator('[name="field"]').fill('verifier')
    await form.locator('[name="owner"]').fill('検証担当')
    await form.locator('[name="label"]').fill('試験ケースに確かめる人がいる')
    await form.getByRole('button', { name: '保存' }).click()
    const row = page.locator('tr', { hasText: id })
    await expect(row).toContainText('試験ケースに確かめる人がいる')

    await row.getByRole('button', { name: '直す' }).click()
    await form.locator('[name="owner"]').fill('開発担当')
    await form.getByRole('button', { name: '保存' }).click()
    await expect(page.locator('tr', { hasText: id })).toContainText('開発担当')

    // 消すのは 2 回押す（1 回目で「もう一度押すと消す」に変わる）
    // 直した直後は、ファイルの変化の知らせで画面が描き直されるが、1 回目に押した状態は保たれる
    await page.locator('tr', { hasText: id }).getByRole('button', { name: '消す' }).click()
    await page.waitForTimeout(800)
    await page.locator('tr', { hasText: id }).getByRole('button', { name: 'もう一度押すと消す' }).click()
    await expect(page.locator('tr', { hasText: id })).toHaveCount(0)
  })

  test('書いてはいけない語（forbidden）のルールを足すと、一覧に語が出て、当たった行が漏れに数えられる', async ({ page }) => {
    await page.goto('/#rules')
    const before = await page.locator('#summary').innerText()
    await page.getByRole('button', { name: 'ルールを足す' }).click()
    const form = page.locator('#rule-form')
    const id = await form.locator('[name="id"]').inputValue()
    await form.locator('[name="phase"]').selectOption('it')
    await form.locator('[name="kind"]').selectOption('forbidden')
    await form.locator('[name="from"]').fill('TC')
    await form.locator('[name="field"]').fill('title')
    await form.locator('[name="values"]').fill('/./')
    await form.locator('[name="label"]').fill('試験ケースの名前に語を書かない（試験用）')
    await form.getByRole('button', { name: '保存' }).click()
    const row = page.locator('tr', { hasText: id })
    await expect(row).toContainText('書いてはいけない語')
    await expect(row).toContainText('/./ を含まない')
    await expect(page.locator('#summary')).not.toHaveText(before)
    // あとの試験の漏れの数を変えないよう、消して終える
    await row.getByRole('button', { name: '消す' }).click()
    await page.waitForTimeout(800)
    await page.locator('tr', { hasText: id }).getByRole('button', { name: 'もう一度押すと消す' }).click()
    await expect(page.locator('tr', { hasText: id })).toHaveCount(0)
  })

  test('生まれた元（source）のあるルールは、一覧から元の行へ辿れ、辿る画面にその行から生まれたルールが出る', async ({ page }) => {
    const headers = { 'x-tadori': '1', 'content-type': 'application/json' }
    const res = await page.request.post('/api/rules', { headers, data: { id: 'N95', kind: 'note', label: '指摘を閉じる前に再現の手順を残す（試験用）', source: 'F-02' } })
    expect(res.ok()).toBe(true)
    await page.goto('/#rules')
    const link = page.locator('tr', { hasText: 'N95' }).locator('.rule-source')
    await expect(link).toHaveText('F-02 から生まれた')
    await link.click()
    await expect(page).toHaveURL(/#trace-F-02$/)
    await expect(page.locator('.trace-lessons')).toContainText('この行から生まれたルール：1 件')
    await expect(page.locator('.trace-lessons')).toContainText('N95')
    await page.request.delete('/api/rules/N95', { headers })
  })

  test('source に複数の失敗を書いたルールは、元の行ごとに辿る入口を出す', async ({ page }) => {
    const headers = { 'x-tadori': '1', 'content-type': 'application/json' }
    const res = await page.request.post('/api/rules', { headers, data: { id: 'N97', kind: 'note', label: '束ねた約束（試験用）', source: 'F-02|TC-04' } })
    expect(res.ok()).toBe(true)
    await page.goto('/#rules')
    await expect(page.locator('tr', { hasText: 'N97' }).locator('.rule-source')).toHaveText(['F-02 から生まれた', 'TC-04 から生まれた'])
    await page.request.delete('/api/rules/N97', { headers })
  })

  test('この 30 日に節目でミスを見つけたルールには、回数の札を出す（数えるのは server。日付で変わるので答えを差し替えて見る）', async ({ page }) => {
    await page.route('**/api/state*', async route => {
      const body = await (await route.fetch()).json() as Record<string, unknown>
      await route.fulfill({ json: { ...body, ruleMisses: { N2: { count: 2, last: '2026-10-29', included: [] }, N1: { count: 3, last: '2026-11-01', included: ['N-old1', 'N-old2'] } } } })
    })
    await page.goto('/#rules')
    const chip = page.locator('tr', { hasText: 'N2' }).locator('.rule-misses')
    await expect(chip).toHaveText('30 日で 2 回ミス')
    await expect(chip).toHaveAttribute('title', '最後のミス：2026-10-29')
    // 束ねる前のルールの分を含むときは、どの ID の分かを添える
    await expect(page.locator('tr', { hasText: 'N1' }).locator('.rule-misses')).toHaveText('30 日で 3 回ミス（N-old1・N-old2 を含む）')
    await expect(page.locator('tr', { hasText: 'N3' }).locator('.rule-misses')).toHaveCount(0)
    await page.unrouteAll({ behavior: 'ignoreErrors' })
  })

  test('失敗の行（FL）のうち、生まれたルールの無い行を、ルールの画面の下に件数とつながりを辿る入口で並べる', async ({ page }) => {
    await page.route('**/api/state*', async route => {
      const body = await (await route.fetch()).json() as { items: Array<Record<string, unknown>>; rules: Array<Record<string, unknown>> }
      const fl = (id: string) => ({ id, kind: 'FL', title: `${id} の失敗（試験用）`, source: '', refs: [], fields: {} })
      const rules = [...body.rules, { ...body.rules[0], id: 'N96', kind: 'note', source: 'FL-91' }]
      await route.fulfill({ json: { ...body, items: [...body.items, fl('FL-91'), fl('FL-92')], rules } })
    })
    await page.goto('/#rules')
    const section = page.locator('#rules-unruled')
    await expect(section).toContainText('失敗の行（FL）2 件のうち 1 件に、生まれたルールがありません')
    await expect(section.locator('li')).toHaveCount(1)
    // 枠の内側に余白があり、ID はリンクの色で下線なし（見た目が当たっていないまま出さない）
    await expect(section).toHaveCSS('padding-left', '16px')
    await expect(section.getByRole('link', { name: 'FL-92' })).toHaveCSS('text-decoration-line', 'none')
    await section.getByRole('link', { name: 'FL-92' }).click()
    await expect(page).toHaveURL(/#trace-FL-92$/)
    await page.unrouteAll({ behavior: 'ignoreErrors' })
  })

  test('繰り返した漏れが無ければ、ルールの画面の下に無いと出す', async ({ page }) => {
    await page.goto('/#rules')
    const section = page.locator('#rules-repeat')
    await expect(section.locator('h2')).toHaveText('繰り返した漏れ')
    await expect(section).toContainText('繰り返した指摘はありません')
  })

  test('繰り返した漏れは、最初の指摘の下に繰り返しと再発防止を並べ、どれも辿る画面へ行ける', async ({ page }) => {
    const item = (id: string, kind: string, title: string, refs: string[] = []) => ({ id, kind, title, source: '', refs, fields: {} })
    await page.route('**/api/repeat', route => route.fulfill({ json: { groups: [{
      origin: item('F-02', 'F', '延滞中なのに借りられた（受入）'),
      preventions: [item('R-01', 'R', '延滞の判定を試験に足す', ['F-02'])],
      rules: [],
      repeats: [{ item: item('F-09', 'F', 'また延滞中に借りられた（試験用）', ['R-01']), via: ['R-01'] }],
    }] } }))
    await page.goto('/#rules')
    const section = page.locator('#rules-repeat')
    await expect(section).toContainText('1 回繰り返した')
    await expect(section).toContainText('再発防止：R-01 延滞の判定を試験に足す')
    await expect(section).toContainText('（つながり：R-01）')
    await expect(section).toHaveCSS('padding-left', '16px')
    await section.getByRole('link', { name: 'F-09' }).click()
    await expect(page).toHaveURL(/#trace-F-09$/)
    await page.unrouteAll({ behavior: 'ignoreErrors' })
  })

  test('辿る画面で、改修の行から下流に出た過去の指摘と、再発防止が無いことを出す', async ({ page }) => {
    await page.goto('/#trace-TC-07')
    const section = page.locator('#trace-before-list')
    await expect(section).toContainText('TC-07 に手を付ける前に読む過去の指摘 1 件')
    await expect(section).toContainText('F-02')
    await expect(section).toContainText('再発防止の行はまだありません')
    await section.getByRole('link', { name: 'F-02' }).click()
    await expect(page).toHaveURL(/#trace-F-02$/)
  })

  test('知らない種類のルールなど、保存できないときは理由を出し、一覧は変えない', async ({ page }) => {
    await page.goto('/#rules')
    await page.getByRole('button', { name: 'ルールを足す' }).click()
    const form = page.locator('#rule-form')
    await form.locator('[name="id"]').fill('R9')
    await form.locator('[name="label"]').fill('x')
    await form.getByRole('button', { name: '保存' }).click()
    await expect(form.locator('.form-problems')).toContainText('R9')
  })
})

test.describe('1 日の進行の本文の語のリンク（anchor）', () => {
  test('本文の語（何回目か）をリンクにし、行末には出さない。本文に無い語は行末に「表示名 ↗」で出す', async ({ page }) => {
    const res = await page.request.post('/api/daily/2026-10-30/entries', {
      headers: { 'x-tadori': '1', 'content-type': 'application/json' },
      data: { section: 'today', who: '設計担当', text: 'QA を読んで QA を返した', links: [{ label: 'QA表', url: 'https://sheets.example.com/qa', anchor: 'QA', nth: 2 }, { label: 'MR', url: 'https://git.example.com/mr/3', anchor: 'プルリク' }] },
    })
    expect(res.ok()).toBe(true)
    await openDaily(page)
    const anchor = page.locator('.daily-preview a.daily-anchor', { hasText: 'QA' })
    await expect(anchor).toHaveCount(1)
    await expect(anchor).toHaveAttribute('href', 'https://sheets.example.com/qa')
    // 2 回目の QA だけがリンクで、1 回目は文字のまま
    const li = page.locator('.daily-preview li', { hasText: 'QA を読んで' })
    await expect(li).toContainText('QA を読んで QA を返した')
    expect(await li.innerHTML()).toMatch(/QA を読んで <a class="daily-anchor"[^>]*>QA<\/a> を返した/)
    // 行の一覧：語が見つかったリンクは行末に出さず、見つからないリンクは出す
    const row = page.locator('.daily-entry').filter({ has: page.locator('input[value="QA を読んで QA を返した"]') })
    await expect(row.locator('.daily-link', { hasText: 'QA表' })).toHaveCount(0)
    await expect(row.locator('.daily-link', { hasText: 'MR ↗' })).toHaveCount(1)
  })
})

test.describe('プロダクトの WBS', () => {
  test('各タスクの行に担当を出し、担当順に並べ替えられる', async ({ page }) => {
    await page.goto('/#browse')
    await expect(page.locator('#task-W-01 .owner')).toHaveText('設計担当')
    await page.locator('#wbs-sort').selectOption('owner')
    // 工程ごとに、担当の名前順（担当の無いタスクは最後）
    const owners = await page.locator('.wbs-task .owner').first().locator('xpath=../..').locator('.wbs-task .owner').allTextContents()
    const named = owners.filter(Boolean)
    expect(named).toEqual([...named].sort((a, b) => a.localeCompare(b)))
    expect(owners.slice(named.length).every(o => o === '')).toBe(true)
  })
})

test.describe('判定しない文のルールと分類', () => {
  test('分類で絞ると、その分類のルールだけになり、文のルールは「判定しない」と出る', async ({ page }) => {
    await page.goto('/#rules')
    await page.locator('[data-filter="group"][data-value="agreement"]').click()
    const rows = page.locator('.rules-list tbody tr')
    await expect(rows).toHaveCount(2)
    await expect(rows.first()).toContainText('N3')
    await expect(rows.first()).toContainText('判定しない')
    await expect(rows.first()).toContainText('人とエージェントの間の約束')
    await page.locator('[data-filter="group"][data-value="all"]').click()
  })

  test('工程なしで文のルールを足せる', async ({ page }) => {
    await page.goto('/#rules')
    await page.getByRole('button', { name: 'ルールを足す' }).click()
    const form = page.locator('#rule-form')
    await form.locator('[name="id"]').fill('N9')
    await form.locator('[name="phase"]').selectOption('')
    await form.locator('[name="kind"]').selectOption('note')
    await form.locator('[name="group"]').selectOption('visible')
    await form.locator('[name="label"]').fill('報告は結論を先に書く')
    await form.getByRole('button', { name: '保存' }).click()
    await expect(page.locator('tr', { hasText: 'N9' })).toContainText('報告は結論を先に書く')
  })

  test('ルールの本文は表の幅の大半を使い、手順の形（(1)〜(5)）は段ごとに改行する。ID・種類・ボタンは中身の幅だけ', async ({ page }) => {
    await page.setViewportSize({ width: 1350, height: 900 })
    await page.goto('/#rules')
    await page.getByRole('button', { name: 'ルールを足す' }).click()
    const form = page.locator('#rule-form')
    await form.locator('[name="id"]').fill('N8')
    await form.locator('[name="phase"]').selectOption('')
    await form.locator('[name="kind"]').selectOption('note')
    await form.locator('[name="label"]').fill('MR までの流れ：(1) 過去の指摘と照らす (2) コミット文を人に見せる (3) push のコマンドを出す (4) MR の URL を出す (5) レビューが通ったら報告の文案を出し、課題に MR のリンクを書く')
    await form.getByRole('button', { name: '保存' }).click()
    const row = page.locator('tr', { has: page.locator('.rule-id', { hasText: /^N8$/ }) })
    await expect(row).toContainText('過去の指摘と照らす')
    // 段ごとに 1 行（前置きの「MR までの流れ：」は見出しとして残す）
    await expect(row.locator('.rule-step')).toHaveCount(5)
    await expect(row.locator('.rule-step').first()).toContainText('(1) 過去の指摘と照らす')
    // 本文の欄が表の幅の半分以上を使う（以前は 2 割ほどで、1 行 10 文字前後に折り返されていた）
    const table = await row.locator('xpath=ancestor::table').boundingBox()
    const body = await row.locator('.rule-body').boundingBox()
    expect(table && body).toBeTruthy()
    expect((body?.width ?? 0) / (table?.width ?? 1)).toBeGreaterThan(0.5)
    // 1 件の高さは、5 段と見出しの行に収まる（折り返しで 15 行にならない）
    expect(body?.height ?? 0).toBeLessThan(200)
    // 種類（判定しない）は本文の下にまとめる
    await expect(row.locator('.rule-body')).toContainText('判定しない')
    // 右の列（担当・状態・ボタン）が表からはみ出さず、ID が本文に重ならない
    const actions = await row.locator('.rule-actions').boundingBox()
    expect((actions?.x ?? 0) + (actions?.width ?? 0)).toBeLessThanOrEqual((table?.x ?? 0) + (table?.width ?? 0) + 1)
    const id = await row.locator('.rule-id').boundingBox()
    expect((id?.x ?? 0) + (id?.width ?? 0)).toBeLessThanOrEqual(body?.x ?? 0)
    await row.scrollIntoViewIfNeeded()
    await expect(row.getByRole('button', { name: '直す' })).toBeInViewport({ ratio: 1 })
  })
})

test.describe('チェックの記録', () => {
  test('1 回の実行（時刻・だれ・なぜが同じ）を 1 枚にまとめ、見出しは漏れの合計。満たすルールは畳み、新しいものが上', async ({ page }) => {
    await page.goto('/#log')
    const entries = page.locator('.log-entry')
    await expect(entries).toHaveCount(2)
    const run = entries.first()
    await expect(run.locator('.log-head')).toContainText('漏れ 4 件')
    await expect(run.locator('.log-head')).toContainText('満たす 2 件')
    await expect(run.locator('.log-rule')).toHaveCount(4)
    await expect(run.locator('.log-met')).not.toHaveAttribute('open', '')
    await expect(run.locator('.log-meta')).toContainText('2026-10-30')
    await expect(entries.last().locator('.log-meta')).toContainText('2026-10-20')
    const ids = run.locator('.log-ids').first()
    await ids.click()
    await expect(ids).toHaveAttribute('aria-expanded', 'true')
  })
})

test.describe('資料の版と差分', () => {
  // 画面のテストの案件は git の外なので、版と差分の答えは差し替えて見る（git から読む所は cli のテストで見る）
  const DOC = {
    file: 'docs/basic-design.md', items: ['BD-2', 'BD-3'],
    approval: { rule: 'R90', when: '2026-10-10', commit: 'c1c1c1c' },
    versions: [
      { commit: 'c2c2c2c', date: '2026-10-15T09:00:00+09:00', subject: '貸出の上限を直す' },
      { commit: 'c1c1c1c', date: '2026-10-01T09:00:00+09:00', subject: '基本設計の初版' },
    ],
    from: 'c1c1c1c', to: '', diff: '@@ -1,2 +1,2 @@\n ## 2 貸出\n-上限は 5 冊\n+上限は 10 冊',
  }

  test('つながりを辿る画面の行から開き、版を新しい順に、承認した版に印、承認した版からの差分を色分けして出す。別の版を選べばそこからの差分', async ({ page }) => {
    const asked: string[] = []
    await page.route('**/api/doc?*', async route => {
      const url = new URL(route.request().url())
      asked.push(url.search)
      const from = url.searchParams.get('from')
      await route.fulfill({ json: from ? { ...DOC, from, diff: '' } : DOC })
    })
    await page.goto('/#trace-BD-2')
    await page.locator('.sp-card', { hasText: 'BD-2' }).locator('.doc-link').click()
    await expect(page).toHaveURL(/#doc-BD-2$/)
    await expect(page.locator('h1')).toHaveText('資料の版と差分')
    await expect(page.locator('.lede')).toContainText('docs/basic-design.md')
    const versions = page.locator('.doc-version')
    await expect(versions).toHaveCount(2)
    await expect(versions.nth(0)).toContainText('貸出の上限を直す')
    await expect(versions.nth(1)).toContainText('承認した版')
    await expect(page.locator('#doc-diff h2')).toHaveText('2026-10-10 に承認した版（R90）からの差分')
    await expect(page.locator('.diff-del')).toHaveText('-上限は 5 冊')
    await expect(page.locator('.diff-add')).toHaveText('+上限は 10 冊')

    await versions.nth(0).getByRole('link', { name: 'この版からの差分' }).click()
    await expect(page).toHaveURL(/#doc-BD-2~c2c2c2c$/)
    await expect(page.locator('#doc-diff')).toContainText('変わりなし')
    expect(asked.at(-1)).toContain('from=c2c2c2c')
    await page.unrouteAll({ behavior: 'ignoreErrors' })
  })

  test('台帳に名前の無いファイルは server が断り、その理由を出す', async ({ page }) => {
    await page.goto('/#doc-package.json')
    await expect(page.locator('.form-problems')).toContainText('台帳に名前のある文書ではありません')
  })
})

test.describe('案件の一覧', () => {
  // 最近の案件はデスクトップアプリが書く PC ごとのファイルなので、答えは差し替えて見る（読む所は cli のテストで見る）
  const PROJECTS = {
    projects: [
      { dir: 'C:/work/lend', current: true, summary: { name: '備品貸出アプリ', leaks: 4, pendingApprovals: 3, late: [{ id: 'W-03', name: '基本設計レビュー', phase: 'bd', owner: '設計担当', days: 3 }], dueToday: [{ id: 'W-04', name: '詳細設計', phase: 'dd', owner: '設計担当' }] } },
      { dir: 'C:/work/other', current: false, summary: { name: '別の案件', leaks: 0, pendingApprovals: 0, late: [], dueToday: [] } },
      { dir: 'C:/work/gone', current: false, problem: '.tadori が無いので飛ばしました' },
    ],
  }

  test('案件ごとにカードを出し、件数・遅れ・今日が期日を並べる。いま開いている案件に印、ブラウザでは開くコマンドを出す。合計や割合は出さない', async ({ page }) => {
    await page.route('**/api/projects', route => route.fulfill({ json: PROJECTS }))
    await page.goto('/#phases')
    await page.locator('nav a[href="#projects"]').click()
    await expect(page.locator('h1')).toHaveText('案件の一覧')
    const cards = page.locator('.pj-card')
    await expect(cards).toHaveCount(3)

    const current = cards.nth(0)
    await expect(current).toHaveClass(/is-current/)
    await expect(current).toContainText('いま開いている')
    await expect(current.locator('.pj-counts')).toContainText('漏れ 4')
    await expect(current.locator('.pj-late')).toHaveText('3 日遅れ: W-03 基本設計レビュー（設計担当）')
    await expect(current.locator('.pj-due')).toHaveText('今日が期日: W-04 詳細設計（設計担当）')
    await expect(current.locator('.pj-command')).toHaveCount(0)

    const other = cards.nth(1)
    await expect(other).toContainText('遅れているタスクも、今日が期日のタスクもありません')
    await expect(other.locator('.pj-command')).toHaveText('tadori serve "C:/work/other"')

    await expect(cards.nth(2).locator('h2')).toHaveText('gone')
    await expect(cards.nth(2).locator('.form-problems')).toHaveText('.tadori が無いので飛ばしました')
    await expect(page.locator('#view')).not.toContainText('%')
    await page.unrouteAll({ behavior: 'ignoreErrors' })
  })
})

test.describe('節目の確かめの記録', () => {
  test('1 行 = 1 回の確かめで新しい順。結果を一言で出し、押すと当てたルールと根拠が開く', async ({ page }) => {
    await page.goto('/#log')
    const rows = page.locator('.cp-run')
    await expect(rows).toHaveCount(3)
    // いちばん新しいのは W-04 の投稿の前で、ミスが未対応
    const newest = rows.first()
    await expect(newest).toContainText('2026-10-30')
    await expect(newest).toContainText('W-04')
    await expect(newest).toContainText('外へ投稿する前')
    await expect(newest.locator('.cp-result')).toContainText('2 件中 1 件ミス → 未対応')
    await expect(newest).toHaveClass(/hole/)
    // 対応済みのミス・すべて OK
    await expect(rows.nth(1).locator('.cp-result')).toContainText('2 件中 1 件ミス → 対応済み')
    await expect(rows.nth(2).locator('.cp-result')).toContainText('該当ルール 2 件すべて OK')
    await expect(rows.nth(2)).toHaveClass(/ok/)

    // 開くと、当てたルール・結果・根拠の場所・何をしたか、と当時のルールセットの版
    await rows.nth(1).locator('summary').click()
    const detail = rows.nth(1).locator('.cp-rules')
    await expect(detail).toBeVisible()
    await expect(detail.locator('tbody tr')).toHaveCount(2)
    await expect(detail).toContainText('docs/briefing.md:4')
    await expect(detail).toContainText('理由と次の手を 1 行ずつ足した')
    await expect(rows.nth(1)).toContainText('a1b2c3d')
  })

  test('別のリポジトリのコミット前の記録には［差分を見る］。見た所とメモの URL はリンクになる', async ({ page }) => {
    const tree = 'a'.repeat(40)
    await page.route('**/api/state*', async route => {
      const body = await (await route.fetch()).json() as { checkpointLog: Array<Record<string, string>> }
      const base = { run: 'r-staged', when: '2026-10-31 10:00:00', who: 'エージェント', at: 'before-commit', target: `other-repo@${tree}`, ruleset: '', issue: 'F-02' }
      const checkpointLog = [...body.checkpointLog,
        { ...base, rule: 'N1', result: 'ok', where: 'MR https://git.example.com/mr/7', note: '' },
        { ...base, rule: '*', result: 'clear', where: '', note: 'N1' }]
      await route.fulfill({ json: { ...body, checkpointLog } })
    })
    await page.route('**/api/staged-diff*', route => route.fulfill({ json: { state: 'staged', target: `other-repo@${tree}`, message: 'まだコミットされていません', diff: 'diff --git a/a.txt b/a.txt\n-one\n+two' } }))
    await page.goto('/#log')
    const row = page.locator('.cp-run[data-run="r-staged"]')
    await expect(row.locator('.cp-target')).toContainText('other-repo のコミット前の変更（aaaaaaaa）')
    await row.locator('summary').click()
    await expect(row.locator('.cp-where a')).toHaveAttribute('href', 'https://git.example.com/mr/7')
    await row.getByRole('button', { name: '差分を見る' }).click()
    await expect(row.locator('.cp-diff-body')).toContainText('まだコミットされていません')
    await expect(row.locator('.cp-diff-body .diff-add')).toHaveText('+two')
    // 課題を付けた記録は、#log?issue=ID でその課題だけに絞って開ける
    await expect(row.locator('.cp-issue')).toHaveText('F-02')
    await page.goto('/#log?issue=F-02')
    await expect(page.locator('#cp-target')).toHaveValue('F-02')
    await expect(page.locator('.cp-run')).toHaveCount(1)
    await page.unrouteAll({ behavior: 'ignoreErrors' })
  })

  test('信号：エージェントの申告は黄、人が［見た］を押すと青（名前と時刻つき）。名前を選ぶまでは押せない', async ({ page }) => {
    const posted: unknown[] = []
    await page.route('**/api/seen', async route => { posted.push(route.request().postDataJSON()); await route.fulfill({ json: { commit: null } }) })
    await page.goto('/#log')
    const row = page.locator('.cp-run').nth(2)
    await expect(row.locator('.cp-signals .light.yellow')).toHaveCount(1)
    await row.locator('summary').click()
    await expect(row.locator('tr[data-signal="yellow"]')).toHaveCount(2)
    await row.locator('tr[data-signal="yellow"] .cp-seen').first().click()
    await expect(page.locator('#toast')).toContainText('名前を選んで')
    expect(posted).toHaveLength(0)

    await page.locator('#who-filter').selectOption('設計担当')
    const again = page.locator('.cp-run').nth(2)
    if (!(await again.evaluate(el => (el as HTMLDetailsElement).open))) await again.locator('summary').click()
    await again.getByRole('button', { name: '黄を全部見た' }).click()
    await expect(again.locator('tr[data-signal="blue"]')).toHaveCount(2)
    await expect(again.locator('tr[data-signal="blue"]').first()).toContainText('設計担当')
    await expect(again.locator('.cp-signals .light.blue')).toHaveCount(1)
    expect(posted).toHaveLength(1)
    expect((posted[0] as { rules: string[]; who: string }).who).toBe('設計担当')
    await page.locator('#who-filter').selectOption('')
    await page.unrouteAll({ behavior: 'ignoreErrors' })
  })

  test('タスクで絞ると行と報告用のまとめが変わり、まとめは事実だけの文', async ({ page }) => {
    await page.goto('/#log')
    await page.locator('#cp-target').selectOption('W-05')
    await expect(page.locator('.cp-run')).toHaveCount(2)
    const report = page.locator('#cp-report')
    await expect(report).toHaveValue(/節目の確かめ 2 回/)
    await expect(report).toHaveValue(/当てたルール 延べ 4 件/)
    await expect(report).toHaveValue(/ミス 1 件（対応済み 1・未対応 0）/)
    await expect(report).toHaveValue(/N2/)
    await expect(report).not.toHaveValue(/%|点/)
    await page.locator('#cp-target').selectOption('')
    await expect(page.locator('.cp-run')).toHaveCount(3)
  })

  test('期間で絞ると、報告用のまとめに期間中に足したルールと、その元になった失敗を並べる（足した日は server が git から読む）', async ({ page }) => {
    await page.route('**/api/state*', async route => {
      const body = await (await route.fetch()).json() as { today: string; rules: Array<Record<string, unknown>> }
      const rules = [...body.rules, { ...body.rules[0], id: 'N97', kind: 'note', check: '', label: '期待結果は画面の言葉で書く（試験用）', source: 'F-02' }]
      await route.fulfill({ json: { ...body, rules, ruleAdded: { N1: '2000-01-01', N97: body.today } } })
    })
    await page.goto('/#log')
    const report = page.locator('#cp-report')
    await expect(report).not.toHaveValue(/足したルール/) // すべての期間では出さない（全部のルールになるため）
    await page.locator('#cp-period').selectOption('7')
    await expect(report).toHaveValue(/この期間に足したルール 1 件/)
    await expect(report).toHaveValue(/- \d{4}-\d{2}-\d{2} N97 期待結果は画面の言葉で書く（試験用）（F-02 から）/)
    await expect(report).not.toHaveValue(/ N1 /)
    await page.unrouteAll({ behavior: 'ignoreErrors' })
  })
})

test.describe('ルールの分類の色と範囲', () => {
  test('分類で分けると、分類の帯に色と範囲（チーム）の札が付く', async ({ page }) => {
    await page.goto('/#rules')
    await page.locator('[data-filter="band"][data-value="group"]').click()
    const visible = page.locator('details.rules-group[data-group="g:visible"]')
    await expect(visible).toHaveClass(/band-blue/)
    await expect(visible.locator('.scope-badge')).toHaveText('チーム')
    // 前のテストで足したルールも入るので、数ではなく見本の 2 件が入っていることを見る
    await expect(visible.locator('tbody tr', { hasText: 'N1' })).toHaveCount(1)
    await expect(visible.locator('tbody tr', { hasText: 'N2' })).toHaveCount(1)
    await page.locator('[data-filter="band"][data-value="phase"]').click()
  })

  test('上の帯で担当を絞っていても、担当の無い約束（note）は分類の帯にも工程の無い帯にも出る（全員に効く約束なので）', async ({ page }) => {
    await page.goto('/#rules')
    await agent(page, { action: 'filter', value: '検証担当' })
    await page.locator('[data-filter="band"][data-value="group"]').click()
    await expect(page.locator('details.rules-group[data-group="g:visible"] tbody tr', { hasText: 'N1' })).toHaveCount(1)
    await expect(page.locator('details.rules-group[data-group="g:agreement"] tbody tr', { hasText: 'N3' })).toHaveCount(1)
    await page.locator('[data-filter="band"][data-value="phase"]').click()
    await expect(page.locator('details.rules-group[data-group=""] tbody tr', { hasText: 'N1' })).toHaveCount(1)
    await agent(page, { action: 'filter', value: '' })
  })
})

test.describe('予定の表（WBS）の無い案件', () => {
  const NO_SCHEDULE_URL = 'http://127.0.0.1:4988'
  test('プロダクトの画面は、責めずに次の一手を出し、工程ごとにルール・台帳の行・漏れ・承認待ちの骨組みを出す', async ({ page }) => {
    await page.goto(`${NO_SCHEDULE_URL}/#browse`)
    await expect(page.locator('.note').first()).toContainText('ledger/wbs.tsv を置くと、ここに工程ごとの予定が出ます')
    const rows = page.locator('.phase-outline-row')
    await expect(rows).toHaveCount(5)
    await expect(rows.nth(1)).toContainText('詳細設計')
    await expect(rows.nth(1).locator('.chip.hole')).toContainText('漏れ')
    await expect(rows.nth(1).locator('.kind-count').first()).toBeVisible()
    await expect(page.locator('#wbs-sort')).toHaveCount(0)
  })
})

test.describe('承認のあとの変更と、一覧に無い状態', () => {
  /** 本物の /api/state を取り、承認のあとに見る文書が commit された形（server の判定と同じ形）に書き換えて返す */
  async function approvedThenChanged(page: Page): Promise<void> {
    await page.route('**/api/state*', async route => {
      const res = await route.fetch()
      const state = await res.json() as { approvals: { rule: string; status: string; who: string; when: string }[]; gates: { phase: { id: string }; rules: { id: string }[]; pending?: unknown[] }[] }
      state.approvals = [{ rule: 'R2', status: '承認', who: 'レビュー担当', when: '2026-10-20' }]
      const gate = state.gates.find(g => g.rules.some(r => r.id === 'R2'))
      const rule = gate?.rules.find(r => r.id === 'R2')
      if (!gate || !rule) throw new Error('見本に R2 がありません')
      gate.pending = [...(gate.pending ?? []).filter(p => (p as { rule: { id: string } }).rule.id !== 'R2'), {
        rule, status: '承認', fix: 'レビュー担当が docs/basic-design.md の変更（abc1234）を見て、approvals.tsv の R2 の日付を見た日に書き直す',
        changedAfter: { file: 'docs/basic-design.md', commit: 'abc1234', date: '2026-10-25T10:00:00+09:00' },
      }]
      await route.fulfill({ response: res, json: state })
    })
  }

  test('承認のあとに見る文書が commit されたら、「承認」ではなく「承認のあとに変わった」と、どのファイルのどの commit かを出す', async ({ page }) => {
    await approvedThenChanged(page)
    await page.goto('/#phases-bd')
    const row = page.locator('tr', { has: page.locator('.rule-id', { hasText: /^R2$/ }) })
    await expect(row).toContainText('承認のあとに変わった')
    await expect(row.locator('.changed-after')).toContainText('docs/basic-design.md')
    await expect(row.locator('.changed-after')).toContainText('abc1234')
    await expect(row).toContainText('日付を見た日に書き直す')
  })

  test('承認のあとに変わったルールは、ルールの画面でも工程のカードの札でも「承認待ち」に数える', async ({ page }) => {
    await approvedThenChanged(page)
    await page.goto('/#rules')
    const row = page.locator('tr', { has: page.locator('.rule-id', { hasText: /^R2$/ }) })
    await expect(row.locator('.chip.wait')).toContainText('承認待ち')
    await page.goto('http://127.0.0.1:4988/#phases') // 予定の表の無い案件（工程はカードで出る）
    await expect(page.locator('.pip', { hasText: /^R2$/ })).toHaveClass(/wait/)
  })

  test('WBS の状態が statuses.tsv に無ければ、予定の画面にその状態とタスクを出す', async ({ page }) => {
    await page.route('**/api/state*', async route => {
      const res = await route.fetch()
      const state = await res.json() as Record<string, unknown>
      await route.fulfill({ response: res, json: { ...state, unknownStatuses: [{ status: '保留', taskIds: ['W-01', 'W-02'] }] } })
    })
    await page.goto('/#browse')
    const note = page.locator('.note.warn')
    await expect(note).toContainText('statuses.tsv')
    await expect(note.locator('.status-unknown')).toContainText('保留')
    await expect(note.locator('.status-unknown code')).toHaveText(['W-01', 'W-02'])
    await expect(note).toBeVisible()
  })

  test('WBS に課題の違う行が混ざるときは、課題の一覧と件数を出し、課題で絞り込め、課題 → 工程 → タスクのツリーにも分けられる', async ({ page }) => {
    const issueOf: Record<string, string> = { 'W-04': 'F-02', 'W-06': 'F-02', 'W-05': 'Q-1', 'W-07': 'Q-1' }
    await page.route('**/api/state*', async route => {
      const res = await route.fetch()
      const state = await res.json() as { tasks: { id: string }[] }
      const tasks = state.tasks.map(task => (issueOf[task.id] ? { ...task, issue: issueOf[task.id] } : task))
      await route.fulfill({ response: res, json: { ...state, tasks } })
    })
    await page.goto('/#browse')
    // プロジェクトの見出しの下に、課題ごとの件数（課題の無い行もまとめて数える）
    const issues = page.locator('.wbs-issues')
    await expect(issues.locator('[data-issue="F-02"]')).toContainText('延滞中なのに借りられた')
    await expect(issues.locator('[data-issue="F-02"] .count')).toHaveText('2')
    await expect(issues.locator('[data-issue="Q-1"] .count')).toHaveText('2')
    await expect(issues.locator('[data-issue="-"] .count')).toHaveText('7')
    // 工程ごとの並びでも、どの課題の行かが見分けられる
    await expect(page.locator('#task-W-04 .task-issue')).toHaveText('F-02')
    await expect(page.locator('#task-W-01 .task-issue')).toHaveCount(0)
    // 課題で絞る
    await page.locator('#wbs-issue').selectOption('F-02')
    await expect(page.locator('.wbs-task .tid')).toHaveText(['W-04', 'W-06'])
    // 見出しの課題を押しても同じように絞れる
    await issues.locator('[data-issue="Q-1"]').click()
    await expect(page.locator('#wbs-issue')).toHaveValue('Q-1')
    await expect(page.locator('.wbs-task .tid')).toHaveText(['W-05', 'W-07'])
    await page.locator('#wbs-issue').selectOption('all')
    // 課題で分ける：課題 → 工程 → タスク
    await page.getByRole('button', { name: '課題ごと' }).click()
    const group = page.locator('.wbs-issue-group[data-issue="F-02"]')
    await expect(group.locator('> summary')).toContainText('F-02')
    await expect(group.locator('.wbs-phase')).toHaveCount(2)
    await expect(group.locator('.wbs-task .tid')).toHaveText(['W-04', 'W-06'])
    await expect(page.locator('.wbs-issue-group[data-issue="-"] .wbs-task')).toHaveCount(7)
    // 選んだ分け方は描き直しても残る
    await page.reload()
    await expect(page.getByRole('button', { name: '課題ごと' })).toHaveAttribute('aria-pressed', 'true')
  })

  test('残課題でも、漏れの行にどの課題の行かを添え、プロダクトの画面と同じ選び方で課題で絞れる', async ({ page }) => {
    // 同じ工程に、違う行の漏れが 2 つある所を選び、その 2 行をそれぞれ課題として WBS に付ける
    const base = await (await page.request.get('/api/state')).json() as { gates: { phase: { id: string }, leaks: { itemId: string }[] }[] }
    const gate = base.gates.find(g => new Set(g.leaks.map(l => l.itemId)).size >= 2)
    expect(gate).toBeTruthy()
    const [a, b] = [...new Set(gate!.leaks.map(l => l.itemId))]
    const issueOf: Record<string, string> = { 'W-01': a!, 'W-02': b! }
    await page.route('**/api/state*', async route => {
      const res = await route.fetch()
      const state = await res.json() as { tasks: { id: string }[] }
      const tasks = state.tasks.map(task => (issueOf[task.id] ? { ...task, issue: issueOf[task.id] } : task))
      await route.fulfill({ response: res, json: { ...state, tasks } })
    })
    await page.goto(`/#phases-${gate!.phase.id}`)
    await page.locator('#gate-issue').selectOption(a!)
    const rows = page.locator('.hole-row')
    await expect(rows.first()).toBeVisible()
    for (const id of await rows.locator('.leak-id').allTextContents()) expect(id.endsWith(`·${a}`)).toBe(true)
    await expect(rows.first().locator('.task-issue')).toHaveText(a!)
    // 選んだ課題はプロダクトの画面でもそのまま
    await page.goto('/#browse')
    await expect(page.locator('#wbs-issue')).toHaveValue(a!)
    await expect(page.locator('.wbs-task .tid')).toHaveText(['W-01'])
  })
})

test.describe('1 日の進行：課題ごとの要約', () => {
  test('「課題ごと」では、課題 → 要約 → 工程 → 行のツリーで出す。文の形と「文をコピー」も同じツリー。課題の付いた日は課題ごとが既定', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write'])
    const post = (data: Record<string, unknown>) => page.request.post('/api/daily/2026-10-30/entries', { headers: { 'x-tadori': '1', 'content-type': 'application/json' }, data })
    expect((await post({ who: '設計担当', section: 'today', issue: 'F-02', wbs: ['W-02'], text: '指摘を直した', tag: 'done' })).ok()).toBe(true)
    expect((await post({ who: '設計担当', section: 'today', issue: 'F-02', text: '【結合試験】再レビューを頼んだ', tag: 'wait' })).ok()).toBe(true)
    expect((await post({ who: '設計担当', section: 'next', issue: 'F-02', text: '【結合試験】再レビューの指摘を直す', tag: 'plan' })).ok()).toBe(true)
    expect((await post({ who: '設計担当', section: 'summary', issue: 'F-02', text: '指摘を直して、再レビュー待ちです' })).ok()).toBe(true)
    await openDaily(page)
    // 課題の付いた行がある日は、選ばなくても課題ごと
    await expect(page.getByRole('button', { name: '課題ごと' })).toHaveAttribute('aria-pressed', 'true')
    const group = page.locator('.daily-issue[data-issue="F-02"]')
    await expect(group.locator('h2')).toContainText('F-02')
    // 課題番号は正本の課題へ直接飛ぶ（新しいタブ）。tadori の中の行へは小さな「台帳」から
    await expect(group.locator('h2 .issue-ref')).toHaveAttribute('href', 'https://issues.example.com/lend-v12')
    await expect(group.locator('h2 .issue-ref')).toHaveAttribute('target', '_blank')
    await expect(group.locator('h2 .issue-ledger')).toHaveAttribute('href', '#trace-F-02')
    // 工程の段は WBS の並び（WBS にある作業が先、WBS に無い【工程名】はそのあと）
    await expect(group.locator('.issue-step-block').first()).toHaveAttribute('data-step', 'W-02')
    // 要約は課題の見出しの直下
    await expect(group.locator('.issue-now')).toContainText('再レビュー待ちです')
    // 工程の段：WBS の作業（状態つき）と、行の頭の【工程名】。同じ工程の今日と次の作業日は 1 つの段にまとまる
    await expect(group.locator('.issue-step-block[data-step="W-02"] .issue-step')).toContainText('基本設計書の作成')
    const step = group.locator('.issue-step-block[data-step="【結合試験】"]')
    // 待ちの行は本筋の工程に並べず、課題の最後の「待ち」の段へ
    await expect(step.locator('h4')).toHaveText(['次の作業日'])
    await expect(step.locator('.daily-text')).toHaveCount(1)
    await expect(group.locator('.issue-waits .daily-text')).toHaveCount(1)
    // 文の形もツリー：課題 → 要約 → 工程 → 行（欄の言葉と印つき）。【工程名】と課題番号は行の中で繰り返さない
    const tree = page.locator('.daily-preview .tree-issue[data-issue="F-02"]')
    await expect(tree.locator('.tree-summary')).toContainText('再レビュー待ちです')
    await expect(tree.locator('.tree-step').filter({ hasText: '結合試験' }).locator('li')).toHaveText([/次の作業日\s*予定\s*再レビューの指摘を直す$/])
    // 文をコピーもツリーの形（箇条書きを選んだとき）
    await page.getByRole('button', { name: '箇条書き' }).click()
    await expect(page.getByRole('button', { name: '箇条書き' })).toHaveAttribute('aria-pressed', 'true')
    await page.locator('#daily-copy').click()
    const copied = (await page.evaluate(() => navigator.clipboard.readText())).split(String.fromCharCode(13)).join('') // Windows のクリップボードは改行を CRLF にする
    expect(copied).toContain('■ F-02')
    expect(copied).toContain(['  ・結合試験', '    次の作業日［予定］再レビューの指摘を直す', '  ・待ち', '    再レビューを頼んだ'].join(String.fromCharCode(10)))
    // 番号に切り替えると、画面のツリーと文をコピーに同じ番号（工程 n・行 n-k。工程は課題をまたいで通し番号、待ちも工程と同じ段。課題の見出しには付けない）
    await page.getByRole('button', { name: '番号', exact: true }).click()
    await expect(page.getByRole('button', { name: '番号', exact: true })).toHaveAttribute('aria-pressed', 'true')
    const treeIssue = page.locator('.daily-preview .tree-issue[data-issue="F-02"]')
    await expect(treeIssue.locator('h3 .tree-no')).toHaveCount(0)
    const first = Number(await treeIssue.locator('.tree-step > .tree-no').first().textContent())
    expect(first).toBeGreaterThan(0)
    const n = first + 1
    await expect(treeIssue.locator('.tree-step').filter({ hasText: '結合試験' }).locator('li .tree-no')).toHaveText([`${n}-1`])
    await page.locator('#daily-copy').click()
    const numbered = (await page.evaluate(() => navigator.clipboard.readText())).split(String.fromCharCode(13)).join('')
    expect(numbered).toContain('■ F-02')
    expect(numbered).toContain([`  ${n} 結合試験`, `    ${n}-1 次の作業日［予定］再レビューの指摘を直す`, `  ${n + 1} 待ち`, `    ${n + 1}-1 再レビューを頼んだ`].join(String.fromCharCode(10)))
    // 欄ごとへ戻すと、その PC で覚える（開き直しても欄ごと）
    await page.getByRole('button', { name: '欄ごと' }).click()
    await expect(page.locator('.daily-section[data-section="today"]')).toHaveCount(1)
    await openDaily(page)
    await expect(page.getByRole('button', { name: '欄ごと' })).toHaveAttribute('aria-pressed', 'true')
  })

  test('要約は今日の上に出し、「読み上げ」では要約のある課題の細かい行をたたむ。「詳しく」で戻る', async ({ page }) => {
    const post = (data: Record<string, unknown>) => page.request.post('/api/daily/2026-10-30/entries', { headers: { 'x-tadori': '1', 'content-type': 'application/json' }, data })
    expect((await post({ who: '設計担当', section: 'today', issue: 'Q-1', text: '回答の下書きを作った' })).ok()).toBe(true)
    expect((await post({ who: '設計担当', section: 'summary', issue: 'Q-1', text: '問い合わせがあって、いまは回答の下書きまでです。今日は終わりません。終わったら送ります' })).ok()).toBe(true)
    await openDaily(page)
    // 欄ごとの並べ方で見る（課題の付いた日は課題ごとが既定なので切り替える）
    await page.getByRole('button', { name: '欄ごと' }).click()
    // 詳しく（既定）：要約の見出しの下に要約、今日の欄には細かい行
    const summaries = page.locator('.daily-section[data-section="summary"]')
    await expect(summaries.locator('.daily-text').filter({ hasText: '問い合わせがあって' })).toHaveValue(/今日は終わりません。終わったら送ります/)
    // 要約は長くなりやすいので、欄の中で折り返して全文が見える（途中で切れない）
    const clipped = await summaries.locator('.daily-text').filter({ hasText: '問い合わせがあって' }).evaluate(el => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)
    expect(clipped).toBe(false)
    await expect(page.locator('.daily-section[data-section="today"] .daily-text[value*="回答の下書きを作った"]')).toHaveCount(1)
    // 読み上げ：今日の欄の先頭に要約、その課題の細かい行は出さない。文の形も同じ
    await page.getByRole('button', { name: '読み上げ' }).click()
    const today = page.locator('.daily-section[data-section="today"]')
    await expect(today.locator('.daily-text').filter({ hasText: '問い合わせがあって' })).toHaveValue(/今日は終わりません/)
    expect(await today.locator('.daily-text').filter({ hasText: '問い合わせがあって' }).evaluate(el => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)).toBe(false)
    await expect(today.locator('.daily-text[value*="回答の下書きを作った"]')).toHaveCount(0)
    await expect(page.locator('.daily-section[data-section="summary"]')).toHaveCount(0)
    await expect(page.locator('.daily-preview')).toContainText('今日は終わりません')
    await expect(page.locator('.daily-preview')).not.toContainText('回答の下書きを作った')
    // 詳しくへ戻す
    await page.getByRole('button', { name: '詳しく' }).click()
    await expect(page.locator('.daily-section[data-section="today"] .daily-text[value*="回答の下書きを作った"]')).toHaveCount(1)
  })
})

test.describe('カレンダー：予定の前の知らせ', () => {
  test('始まりの 10 分前（設定の既定）になると、右下に知らせの札が出る。同じ予定は 2 度知らせず、remind: 0 の予定は知らせない', async ({ page }) => {
    const day = '2026-09-24'
    // 見本の 2026-09-24 の 10:00「観点表を書く」を知らせない予定にし（remind: 0）、09:30 の朝会だけが知らせの範囲に入る時刻で見る
    await page.route(`**/api/calendar?from=${day}&to=${day}*`, async route => {
      const response = await route.fetch()
      const body = await response.json() as { days: Record<string, Array<Record<string, unknown>>> }
      const rows = (body.days[day] ?? []).map(row => (row.title === '観点表を書く' ? { ...row, start: '09:25', remind: 0 } : row))
      await route.fulfill({ response, json: { ...body, days: { [day]: rows } } })
    })
    await page.addInitScript(() => { if (!sessionStorage.getItem('remind-set')) { localStorage.setItem('tadori.remind', '10'); localStorage.removeItem('tadori.reminded'); sessionStorage.setItem('remind-set', '1') } })
    await page.clock.setFixedTime(new Date(`${day}T09:22:00`))
    await page.goto('/#daily')
    const card = page.getByRole('alert').filter({ hasText: '朝会' })
    await expect(card).toBeVisible({ timeout: 10_000 })
    await expect(card).toContainText('あと 8 分（09:30）')
    await expect(card).toContainText('会議室 A')
    await expect(page.locator('.remind-card')).toHaveCount(1) // 観点表を書く（remind: 0）は知らせない
    await card.getByRole('button', { name: '閉じる' }).click()
    await expect(page.locator('.remind-card')).toHaveCount(0)
    // 読み直しても、同じ予定はもう知らせない
    await page.reload()
    await expect(page.locator('#daily-date')).toBeVisible()
    await page.waitForTimeout(1500)
    await expect(page.locator('.remind-card')).toHaveCount(0)
  })
})

test.describe('マイwiki', () => {
  test('見本のページを読み、新しいページを書いて保存し、言葉で探せる。パスワードの値を書くと保存されない', async ({ page }) => {
    await page.goto('/#wiki')
    const main = page.getByRole('region', { name: 'wiki のページ' })
    // 見本の「試験用アカウント」が開き、表として描かれる（パスワードは置き場所だけ）
    await expect(main.getByRole('heading', { name: '試験用アカウント' })).toBeVisible()
    await expect(main.locator('table td', { hasText: 'admin-test' })).toBeVisible()
    // ひな形から「ローカル環境」を作る
    await page.getByRole('button', { name: '+ ローカル環境' }).click()
    await expect(page.locator('input[name="name"]')).toHaveValue('local-env')
    await page.locator('textarea[name="text"]').fill('# ローカル環境\n\n- 起こし方：pnpm dev\n- アカウント：admin-local\n')
    await expect(page.locator('.wiki-preview h2')).toHaveText('ローカル環境')
    await page.getByRole('button', { name: '保存' }).click()
    await expect(page.getByRole('link', { name: /ローカル環境/ })).toHaveAttribute('aria-current', 'page')
    await expect(main.locator('li', { hasText: 'pnpm dev' })).toBeVisible()
    // パスワードの値を書くと断られ、書いた文は残る
    await main.getByRole('button', { name: '直す' }).click()
    await page.locator('textarea[name="text"]').fill('# ローカル環境\n\n- パスワード: Abc12345!\n')
    await page.getByRole('button', { name: '保存' }).click()
    await expect(page.locator('.toast')).toContainText('秘密の値')
    await expect(page.locator('textarea[name="text"]')).toHaveValue(/Abc12345/)
    await page.getByRole('button', { name: 'やめる' }).click()
    await expect(main.locator('li', { hasText: 'pnpm dev' })).toBeVisible()
    // 言葉で探すと、合った行と一緒に出る
    await page.getByRole('searchbox', { name: 'wiki を探す' }).fill('一般')
    await page.getByRole('searchbox', { name: 'wiki を探す' }).press('Enter')
    await expect(page.locator('.wiki-pages li')).toHaveCount(1)
    await expect(page.locator('.wiki-match').first()).toContainText('staff-test')
  })
})

test.describe('1 日の進行：残り', () => {
  test('残りの行は、いちばん上の見出しに出て、足りないもの（理由・見込み・リンク）に札が付く', async ({ page }) => {
    const day = '2026-10-21'
    const post = (data: Record<string, unknown>) => page.request.post(`/api/daily/${day}/entries`, { headers: { 'x-tadori': '1', 'content-type': 'application/json' }, data })
    expect((await post({ who: '検証担当', section: 'today', text: '貸出の試験を進めた', tag: 'doing' })).ok()).toBe(true)
    expect((await post({ who: '検証担当', section: 'remain', text: '返却の試験シート No.3' })).ok()).toBe(true)
    await page.goto('/#daily')
    await expect(page.locator('#daily-date')).toBeVisible()
    const loaded = page.waitForResponse(res => res.url().includes(`/api/daily?date=${day}`))
    await page.locator('#daily-date').fill(day)
    await page.locator('#daily-date').dispatchEvent('change')
    await loaded
    await expect(page.locator('.daily-section').first()).toHaveAttribute('data-section', 'remain')
    const marks = page.locator('.daily-section[data-section="remain"] .daily-remain-mark')
    await expect(marks).toContainText(['理由なし', '見込みなし', 'シートのリンクなし'])
  })
})

test.describe('1 日の進行：今日の一言', () => {
  test('一言は「その日の予定」のすぐ下に、行の一覧とは別の欄で出る。画面で直すと保存される', async ({ page }) => {
    const day = '2026-10-21'
    const lead = '貸出の上限は、あと少しで確かめ終わり、いまのところ問題はありません。返却の画面はもう少し確認が要ります。'
    const res = await page.request.post(`/api/daily/${day}/entries`, { headers: { 'x-tadori': '1', 'content-type': 'application/json' }, data: { who: '設計担当', section: 'lead', text: lead } })
    expect(res.ok()).toBe(true)
    await page.goto('/#daily')
    await expect(page.locator('#daily-date')).toBeVisible()
    const loaded = page.waitForResponse(r => r.url().includes(`/api/daily?date=${day}`))
    await page.locator('#daily-date').fill(day)
    await page.locator('#daily-date').dispatchEvent('change')
    await loaded
    const box = page.locator('.daily-lead')
    await expect(box.locator('textarea')).toHaveValue(lead)
    // 並び：その日の予定 → 今日の一言 → 行の一覧（一言は行の一覧に入らない）
    const order = await page.evaluate(() => {
      const [timeline, leadBox, sheet] = ['.daily-timeline', '.daily-lead', '.daily-sheet'].map(s => document.querySelector(s))
      return Boolean(timeline && leadBox && sheet && timeline.nextElementSibling === leadBox && (leadBox.compareDocumentPosition(sheet) & Node.DOCUMENT_POSITION_FOLLOWING))
    })
    expect(order).toBe(true)
    await expect(page.locator('.daily-sheet')).not.toContainText('返却の画面はもう少し')
    // 写す文でも、一言がいちばん先に出る
    await expect(page.locator('.daily-preview')).toContainText(lead)
    // 画面で直すと、その行が保存される
    const saved = page.waitForResponse(r => r.request().method() === 'PUT' && r.url().includes(`/api/daily/${day}/entries/`))
    await box.locator('textarea').fill(`${lead}直しました。`)
    await box.locator('textarea').dispatchEvent('change')
    expect((await saved).ok()).toBe(true)
  })
})

test.describe('設定の画面で CSV・TSV から台帳に起こす', () => {
  const csv = 'No,件名,元\n1,貸出の上限を超えて借りられた,TC-07\n2,,TC-07\n3,返却日が空のまま,TC-99\n'
  const pick = async (page: import('@playwright/test').Page) => {
    await page.goto('/#settings')
    const panel = page.locator('#import-panel')
    await panel.locator('[name="file"]').setInputFiles({ name: 'review.csv', mimeType: 'text/csv', buffer: Buffer.from(csv) })
    await panel.locator('[name="title"]').selectOption('件名')
    await panel.locator('[name="refs"]').selectOption('元')
    return panel
  }

  test('ファイルを選ぶと列を選べ、下見で足す行と起こさない行の理由を出す（まだ書かない）', async ({ page }) => {
    const panel = await pick(page)
    await expect(panel.locator('[name="id"] option')).toHaveText(['（使わない）', 'No', '件名', '元'])
    await panel.getByRole('button', { name: '下見' }).click()
    const result = page.locator('#import-result')
    await expect(result).toContainText('台帳に足す行 1 件（まだ書いていません）')
    await expect(result).toContainText('F-03 貸出の上限を超えて借りられた review.csv:2 ← TC-07')
    await expect(result).toContainText('3 行目：件名が空です')
    await expect(result).toContainText('4 行目：元にした行に、台帳に無い ID があります：TC-99')
  })

  test('「この行を台帳に足す」で write を付けて送る（台帳は試験の数を変えないよう、答えを差し替えて見る）', async ({ page }) => {
    const panel = await pick(page)
    await panel.getByRole('button', { name: '下見' }).click()
    let sentWrite = false
    await page.route('**/api/import', async route => {
      const body = route.request().postDataJSON() as { write?: boolean }
      if (!body.write) return route.continue()
      sentWrite = true
      await route.fulfill({ json: { rows: [], skipped: [], written: true, commit: { committed: false, reason: '' } } })
    })
    await page.getByRole('button', { name: 'この行を台帳に足す' }).click()
    await expect.poll(() => sentWrite).toBe(true)
    await page.unrouteAll({ behavior: 'ignoreErrors' })
  })

  test('無い列を選んだときなどは理由を出す', async ({ page }) => {
    await page.goto('/#settings')
    const panel = page.locator('#import-panel')
    await panel.locator('[name="file"]').setInputFiles({ name: 'memo.tsv', mimeType: 'text/plain', buffer: Buffer.from('a\tb\n1\t2\n') })
    await panel.locator('[name="kind"]').fill('')
    await panel.locator('[name="kind"]').fill('F')
    await page.route('**/api/import', route => route.fulfill({ status: 400, json: { error: '列がありません：x（列：a, b）', problems: [] } }))
    await panel.getByRole('button', { name: '下見' }).click()
    await expect(page.locator('#import-result')).toContainText('列がありません')
    await page.unrouteAll({ behavior: 'ignoreErrors' })
  })
})
