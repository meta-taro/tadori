import { readdir } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { describe, expect, test } from 'vitest'
import {
  loadProject, readCalendarDay, readChecks, readCheckpointLog, readDaily, readDailyFormat, readHumanLogPlaces,
  beforeChange, readMembers, readRecurring, readSeen, readWikiPage, repeatedFindings, runChecks, searchHumanLogs,
} from '../src/index.js'

/**
 * 版をまたいで、案件のファイルが同じに読めるか。
 * fixtures/compat-0.5.0 は 0.5.0 の形で書いた架空の案件（0.5.0 の見本に、見本に無いファイルを 0.5.0 の形で足したもの）で、
 * 直さずに凍らせておく。いまの tadori で読んだ結果を、0.5.0 で読んだ結果（compat-0.5.0.expected.json）と比べる。
 * 食い違ったら、読み方が変わって前の版の案件が崩れたということ。期待の側を書き換えて通さない
 */
const DIR = fileURLToPath(new URL('./fixtures/compat-0.5.0', import.meta.url))
/**
 * fixtures/compat-0.12.0 は、compat-0.5.0 に 0.12.0 の書き手（lesson_add・before と repeat が読む行・import）で
 * 行とルールを足したもの。0.6〜0.12 で増えた形（失敗の行 FL・ルールの source・再発防止 R を refs に書いた指摘・
 * 「ファイル:行番号」の source）が、1.0 まで同じに読めるかを見る
 */
const DIR_0_12 = fileURLToPath(new URL('./fixtures/compat-0.12.0', import.meta.url))

/** 案件のフォルダの場所は PC ごとに違うので、比べる前に外す */
const withoutDir = (value: unknown, dir: string): unknown => JSON.parse(JSON.stringify(value).split(JSON.stringify(dir).slice(1, -1)).join('<project>'))

async function readEverything(dir = DIR): Promise<Record<string, unknown>> {
  const DIR = dir // 下の読み方は 0.5.0 のときのまま（凍らせた案件ごとに、読む場所だけを差し替える）
  const project = await loadProject(DIR)
  return withoutDir({
    project,
    leaks: runChecks(project),
    checks: await readChecks(DIR),
    checkpointLog: await readCheckpointLog(DIR),
    checkpointSeen: await readSeen(DIR),
    members: await readMembers(DIR),
    daily: await readDaily(DIR, '2026-10-21'),
    dailyFormat: await readDailyFormat(DIR),
    recurring: await readRecurring(DIR),
    calendarYaml: await readCalendarDay(DIR, '2026-09-24'),
    calendarFrom030: await readCalendarDay(DIR, '2026-09-25'),
    wiki: await readWikiPage(DIR, 'test-accounts'),
    humanLogPlaces: await readHumanLogPlaces(DIR),
    humanLogHits: await searchHumanLogs(DIR, ['TC-07']),
  }, DIR) as Record<string, unknown>
}

describe('0.5.0 で作った案件を、いまの tadori で開く', () => {
  test('どのファイルも 0.5.0 と同じに読める（台帳・ルール・漏れ・記録・1 日の進行・カレンダー・wiki・人の記録）', async () => {
    await expect(JSON.stringify(await readEverything(), null, 2) + '\n').toMatchFileSnapshot('./fixtures/compat-0.5.0.expected.json')
  })

  test('凍らせた案件は、0.5.0 で読む・書くファイルを 1 つずつ持っている（どれかを試さないまま約束しない）', async () => {
    const files = await readdir(DIR, { recursive: true })
    const has = (pattern: RegExp) => files.some(f => pattern.test(f.replace(/\\/g, '/')))
    const expected = [
      /^\.tadori\/project\.tsv$/, /^\.tadori\/phases\.tsv$/, /^\.tadori\/statuses\.tsv$/, /^\.tadori\/rulesets\/.+\.tsv$/,
      /^\.tadori\/rule-groups\.tsv$/, /^\.tadori\/checkpoints\.tsv$/, /^\.tadori\/checkpoint-log\.tsv$/, /^\.tadori\/checkpoint-seen\.tsv$/,
      /^\.tadori\/checks\.tsv$/, /^ledger\/items\.tsv$/, /^ledger\/wbs\.tsv$/, /^ledger\/approvals\.tsv$/, /^\.tadori\/kinds\.tsv$/,
      /^\.tadori\/columns\.tsv$/, /^\.tadori\/links\.tsv$/, /^\.tadori\/sources\.tsv$/, /^\.tadori\/sheets\.tsv$/, /^\.tadori\/human-logs\.tsv$/,
      /^\.tadori\/members\.tsv$/, /^\.tadori\/daily\/\d{4}-\d{2}-\d{2}\.tsv$/, /^\.tadori\/daily-format\.tsv$/, /^\.tadori\/calendar\/recurring\.yaml$/,
      /^\.tadori\/calendar\/\d{4}\/\d{2}\/\d{2}\.yaml$/, /^\.tadori\/wiki\/.+\.md$/, /^\.tadori\/howto\/.+\.md$/, /^\.tadori\/meetings\.tsv$/,
      /^\.tadori\/daily\/\d{4}-\d{2}-\d{2}\.plan\.tsv$/,
    ]
    expect(expected.filter(pattern => !has(pattern)).map(String)).toEqual([])
  })
})

describe('0.12.0 で作った案件を、いまの tadori で開く', () => {
  test('どのファイルも 0.12.0 と同じに読め、改修の前に読む過去と繰り返した漏れも同じに出る', async () => {
    const project = await loadProject(DIR_0_12)
    const everything = { ...await readEverything(DIR_0_12), before: beforeChange(project, ['TC-07']), repeat: repeatedFindings(project) }
    await expect(JSON.stringify(withoutDir(everything, DIR_0_12), null, 2) + '\n').toMatchFileSnapshot('./fixtures/compat-0.12.0.expected.json')
  })

  test('凍らせた案件は、0.6〜0.12 で増えた形を 1 つずつ持っている', async () => {
    const project = await loadProject(DIR_0_12)
    expect(project.items.some(i => i.kind === 'FL')).toBe(true)
    expect(project.rules.some(r => r.source)).toBe(true)
    expect(project.items.some(i => i.kind === 'R' && i.refs.length)).toBe(true)
    expect(project.items.some(i => /^[^:]+\.csv:\d+$/.test(i.source))).toBe(true)
    expect(repeatedFindings(project).map(g => g.origin.id)).toEqual(['F-02'])
  })
})
