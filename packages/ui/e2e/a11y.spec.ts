import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

// アクセシビリティの自動検査（axe-core・WCAG 2.2 AA）。
// 12 の画面を明るい配色・暗い配色の両方で開き、配布ページ（site/）の全ページも開いて、
// 読み上げ用の名前の欠け・コントラスト不足・キーボードで届かない部品などが無いかを見る。
// 自動検査で見つからないもの（読み上げソフトで聞いて分かるか）は、人が実機で確かめる。

const WCAG_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']
const SCREENS = ['browse', 'phases', 'daily', 'calendar', 'wiki', 'rules', 'log', 'trace', 'doc', 'projects', 'settings', 'glossary']
const THEMES = ['light', 'dark'] as const
const SITE_DIR = fileURLToPath(new URL('../../../site/', import.meta.url))

/** 見つかった問題を、どこの何かが読める 1 行ずつにする（落ちたときの出力を読むため） */
async function violations(page: Page): Promise<string[]> {
  // 画面の知らせ（toast）は、ほかの試験が案件のファイルを書いたときなどに勝手に出て、0.2 秒かけて出入りする。
  // その途中は半ば透けて色の比べが下がり、検査が揺れる。画面ごとの検査からは外し、出し切った知らせを下の試験で測る
  const result = await new AxeBuilder({ page }).withTags(WCAG_TAGS).exclude('#toast').analyze()
  return result.violations.flatMap(v => v.nodes.map(n => `${v.id}: ${n.target.join(' ')} — ${n.failureSummary?.split('\n')[1]?.trim() ?? v.help}`))
}

/** 出し切った画面の知らせ（toast）だけを測る（明・暗） */
for (const theme of ['light', 'dark']) {
  test(`画面の知らせ（${theme}）は、出し切った状態で WCAG 2.2 AA の自動検査で見つかる問題が無い`, async ({ page }) => {
    await page.addInitScript(value => localStorage.setItem('tadori-theme', value), theme)
    await page.goto('/#browse')
    await expect(page.locator('#view')).not.toBeEmpty()
    await page.evaluate(() => { const el = document.getElementById('toast'); if (el) { el.textContent = '変更を反映しました'; el.classList.add('show') } })
    await page.waitForFunction(() => { const el = document.getElementById('toast'); return Boolean(el) && getComputedStyle(el as HTMLElement).opacity === '1' })
    const result = await new AxeBuilder({ page }).withTags(WCAG_TAGS).include('#toast').analyze()
    expect(result.violations.flatMap(v => v.nodes.map(n => `${v.id}: ${n.failureSummary ?? v.help}`))).toEqual([])
  })
}

/** 画面が描き終わるのを待つ（画面は変更の知らせを受ける線を開いたままにするので、通信が止むのは待てない） */
async function settled(page: Page): Promise<void> {
  await expect(page.locator('#view')).not.toBeEmpty()
  await expect(page.locator('#view')).not.toContainText(/Loading…|読み込み中/)
}

function siteHtmlFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return siteHtmlFiles(path)
    return entry.name.endsWith('.html') ? [path] : []
  })
}

for (const theme of THEMES) {
  test.describe(`アクセシビリティ：画面（${theme === 'light' ? '明るい' : '暗い'}配色）`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript(value => localStorage.setItem('tadori-theme', value), theme)
    })
    for (const screen of SCREENS) {
      test(`#${screen} に WCAG 2.2 AA の自動検査で見つかる問題が無い`, async ({ page }) => {
        await page.goto(`/#${screen}`)
        await settled(page)
        expect(await violations(page)).toEqual([])
      })
    }
  })
}

test.describe('アクセシビリティ：配布ページ', () => {
  for (const file of siteHtmlFiles(SITE_DIR)) {
    test(`${relative(SITE_DIR, file).replaceAll('\\', '/')} に WCAG 2.2 AA の自動検査で見つかる問題が無い`, async ({ page }) => {
      await page.goto(pathToFileURL(file).href)
      expect(await violations(page)).toEqual([])
    })
  }
})

test.describe('アクセシビリティ：配布ページ（暗い配色）', () => {
  test.use({ colorScheme: 'dark' })
  for (const file of siteHtmlFiles(SITE_DIR)) {
    test(`${relative(SITE_DIR, file).replaceAll('\\', '/')} に WCAG 2.2 AA の自動検査で見つかる問題が無い`, async ({ page }) => {
      await page.goto(pathToFileURL(file).href)
      expect(await violations(page)).toEqual([])
    })
  }
})

/** いまキーボードの焦点がある部品の、名前と、焦点の印（枠・影）が見えるか */
async function focused(page: Page): Promise<{ name: string, visible: boolean } | null> {
  return page.evaluate(() => {
    const el = document.activeElement
    if (!el || el === document.body) return null
    const style = getComputedStyle(el)
    const hasOutline = style.outlineStyle !== 'none' && parseFloat(style.outlineWidth) > 0
    const hasShadow = style.boxShadow !== 'none'
    // スイッチは中の input に焦点が来て、隣の見た目の部品に枠を出す
    const track = el.matches('.switch input') ? el.nextElementSibling : null
    const trackOutline = track ? getComputedStyle(track).outlineStyle !== 'none' : false
    const name = `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${el.className && typeof el.className === 'string' ? `.${el.className.trim().split(/\s+/).join('.')}` : ''}`
    return { name, visible: hasOutline || hasShadow || trackOutline }
  })
}

test.describe('アクセシビリティ：キーボードだけで使う', () => {
  for (const screen of SCREENS) {
    test(`#${screen} で Tab で回る部品に、焦点の印が見える`, async ({ page }) => {
      await page.goto(`/#${screen}`)
      await settled(page)
      const unseen = new Set<string>()
      for (let i = 0; i < 60; i++) {
        await page.keyboard.press('Tab')
        const now = await focused(page)
        if (now && !now.visible) unseen.add(now.name)
      }
      expect([...unseen]).toEqual([])
    })
  }

  test('左の帯の画面の切り替えは、Tab と Enter だけで届く', async ({ page }) => {
    await page.goto('/#browse')
    await expect(page.locator('#view')).not.toBeEmpty()
    for (let i = 0; i < 30; i++) {
      await page.keyboard.press('Tab')
      if (await page.evaluate(() => document.activeElement?.getAttribute('href') === '#calendar')) break
    }
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/#calendar$/)
  })
})

test.describe('アクセシビリティ：動きを減らす設定', () => {
  test.use({ reducedMotion: 'reduce' })
  for (const screen of ['daily', 'calendar', 'phases']) {
    test(`#${screen} で、動きを減らす設定なら動いているものが無い`, async ({ page }) => {
      await page.goto(`/#${screen}`)
      await settled(page)
      const running = await page.evaluate(() => document.getAnimations().filter(a => a.playState === 'running').length)
      expect(running).toBe(0)
    })
  }
})

test.describe('アクセシビリティ：文字を 200% にしたとき', () => {
  // 1440×900 の窓で 200% に拡大したときと同じ、CSS の幅 720px で見る
  test.use({ viewport: { width: 720, height: 450 } })
  for (const screen of SCREENS) {
    test(`#${screen} が横にはみ出さない（ページ全体の横スクロールが出ない）`, async ({ page }) => {
      await page.goto(`/#${screen}`)
      await settled(page)
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      expect(overflow).toBeLessThanOrEqual(0)
    })
  }
})

test.describe('アクセシビリティ：色だけで伝えない', () => {
  test('#browse の工程の見出しは、遅れた作業があれば色の印に加えて「N 日遅れ」を文字で出す', async ({ page }) => {
    await page.goto('/#browse')
    const phases = page.locator('.wbs-phase')
    await expect(phases.first()).toBeVisible()
    let late = 0
    for (const phase of await phases.all()) {
      const lateRows = await phase.locator('.wbs-task .late').count()
      if (!lateRows) continue
      late++
      await expect(phase.locator('summary .late')).toHaveText(/\d+ 日遅れ/)
    }
    // 見本の案件には、遅れた作業のある工程が少なくとも 1 つある（無いと、この試験は何も確かめない）
    expect(late).toBeGreaterThan(0)
  })
})
