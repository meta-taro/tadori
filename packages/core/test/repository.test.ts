import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { loadProject, ProjectLoadError } from '../src/infrastructure/repository.js'
import { appendChecks, saveSettings } from '../src/infrastructure/settings-store.js'

let dir = ''

async function put(path: string, text: string) {
  await mkdir(join(dir, path, '..'), { recursive: true })
  await writeFile(join(dir, path), text, 'utf8')
}

async function writeMinimalProject() {
  await put('.tadori/project.tsv', 'name\n見本の案件\n')
  await put('.tadori/phases.tsv', 'id\tname\torder\nbd\t基本設計\t1\ndd\t詳細設計\t2\n')
  await put('.tadori/statuses.tsv', 'id\tname\ttone\ntodo\t未着手\tnone\ndone\t完了\tok\n')
  await put('.tadori/rulesets/detail-design.tsv', 'id\tphase\tkind\tfrom\tto\tfield\tlabel\nR3\tdd\tcovered\tBD\tDD\t\t章から節が出ている\n')
  await put('ledger/items.tsv', 'id\tkind\ttitle\tsource\trefs\tchange\nBD-1\tBD\t章\ta.md\t\t\nDD-1\tDD\t節\tb.md\tBD-1\t変わる\n')
  await put('ledger/wbs.tsv', 'id\tphase\tname\tstart\tend\tstatus\nW-1\tbd\t作成\t2026-09-01\t2026-09-30\tdone\n')
  await put('ledger/approvals.tsv', 'rule\tstatus\twho\twhen\n')
}

beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'tadori-')) })
afterEach(async () => { await rm(dir, { recursive: true, force: true }) })

describe('loadProject の WBS の状態', () => {
  test('WBS の状態に statuses.tsv の名前が書いてあれば、その ID として読む（名前で書いても同じ扱いにする）', async () => {
    await writeMinimalProject()
    await put('ledger/wbs.tsv', 'id\tphase\tname\tstart\tend\tstatus\nW-1\tbd\t作成\t\t\t完了\nW-2\tbd\t見直し\t\t\t未確認\n')
    const project = await loadProject(dir)
    expect(project.tasks.map(t => t.status)).toEqual(['done', '未確認'])
  })
})

describe('loadProject', () => {
  test('案件のフォルダから工程・ルール・台帳・WBS を読む', async () => {
    await writeMinimalProject()
    const project = await loadProject(dir)
    expect(project.name).toBe('見本の案件')
    expect(project.phases.map(p => p.id)).toEqual(['bd', 'dd'])
    expect(project.rules.map(r => r.id)).toEqual(['R3'])
    expect(project.items.find(i => i.id === 'DD-1')).toMatchObject({ refs: ['BD-1'], fields: { change: '変わる' } })
    expect(project.tasks.at(0)).toMatchObject({ id: 'W-1', start: '2026-09-01', status: 'done' })
  })

  test('WBS のタスクは、台帳の行（種類 W）としても辿れる。台帳に書き写さなくてよい', async () => {
    await writeMinimalProject()
    const project = await loadProject(dir)
    expect(project.items.find(i => i.id === 'W-1')).toMatchObject({ kind: 'W', title: '作成', refs: [] })
  })

  test('台帳と WBS の行は、どのファイルの何行目かを覚える（# の行も数える）', async () => {
    await writeMinimalProject()
    await put('ledger/items.tsv', '# 説明\nid\tkind\ttitle\tsource\trefs\tchange\nBD-1\tBD\t章\ta.md\t\t\nDD-1\tDD\t節\tb.md\tBD-1\t変わる\n')
    const project = await loadProject(dir)
    expect(project.items.find(i => i.id === 'DD-1')).toMatchObject({ file: 'ledger/items.tsv', line: 4 })
    expect(project.items.find(i => i.id === 'W-1')).toMatchObject({ file: 'ledger/wbs.tsv', line: 2 })
  })

  test('refs は 、 か , で区切って複数書ける', async () => {
    await writeMinimalProject()
    await put('ledger/items.tsv', 'id\tkind\ttitle\tsource\trefs\nA\tBD\t章\ta.md\t\nB\tBD\t章\tb.md\t\nC\tDD\t節\tc.md\tA、B\nD\tDD\t節\td.md\tA, B\n')
    const project = await loadProject(dir)
    expect(project.items.find(i => i.id === 'C')?.refs).toEqual(['A', 'B'])
    expect(project.items.find(i => i.id === 'D')?.refs).toEqual(['A', 'B'])
  })

  test('期間の入っていないタスクは start / end を持たない', async () => {
    await writeMinimalProject()
    await put('ledger/wbs.tsv', 'id\tphase\tname\tstart\tend\tstatus\nW-1\tbd\t作成\t\t\ttodo\n')
    const task = (await loadProject(dir)).tasks.at(0)
    expect(task).not.toHaveProperty('start')
    expect(task).not.toHaveProperty('end')
  })

  test('wbs.tsv の links 列は「表示名 URL > 語 | 表示名 URL」で読む。http・https でないものは読まない', async () => {
    await writeMinimalProject()
    await put('ledger/wbs.tsv', 'id\tphase\tname\tstart\tend\tstatus\tlinks\n'
      + 'W-1\tbd\t試験ケースの作成\t\t\ttodo\t試験ケース https://sheets.example.com/tc > 試験ケース | パターン PDF https://drive.example.com/p | わるい javascript:alert(1)\n'
      + 'W-2\tbd\t見直し\t\t\ttodo\t\n')
    const [first, second] = (await loadProject(dir)).tasks
    expect(first?.links).toEqual([
      { label: '試験ケース', url: 'https://sheets.example.com/tc', anchor: '試験ケース' },
      { label: 'パターン PDF', url: 'https://drive.example.com/p' },
    ])
    expect(second).not.toHaveProperty('links')
  })

  test('ルールの判定の種類が決まった語でなければ、ファイル名と行つきで止める', async () => {
    await writeMinimalProject()
    await put('.tadori/rulesets/detail-design.tsv', 'id\tphase\tkind\tfrom\tto\tfield\tlabel\nR3\tdd\tcover\tBD\tDD\t\tx\n')
    await expect(loadProject(dir)).rejects.toThrow(ProjectLoadError)
    await expect(loadProject(dir)).rejects.toThrow(/detail-design\.tsv.*R3.*cover/)
  })

  test('ルールの only 列（列名=値）を読む', async () => {
    await writeMinimalProject()
    await put('.tadori/rulesets/implementation.tsv', 'id\tphase\tkind\tfrom\tto\tfield\tonly\tlabel\nR6\tdd\tcovered\tDD\tCOMMIT\t\tchange=変わる\tx\n')
    const rule = (await loadProject(dir)).rules.find(r => r.id === 'R6')
    expect(rule?.only).toMatchObject({ field: 'change', value: '変わる', negate: false })
  })

  test('日付が YYYY-MM-DD でなければ止める（画面に埋め込まれる値なので形を確かめる）', async () => {
    await writeMinimalProject()
    await put('ledger/wbs.tsv', 'id\tphase\tname\tstart\tend\tstatus\nW-1\tbd\t作成\t2026-09-01\t2026-09-30" onmouseover="x\tdone\n')
    await expect(loadProject(dir)).rejects.toThrow(/W-1.*日付/)
  })

  test('台帳・工程・ステータス・ルールセットが無ければ、全部漏れなしに見せずに止める', async () => {
    await writeMinimalProject()
    await rm(join(dir, 'ledger/items.tsv'))
    await expect(loadProject(dir)).rejects.toThrow(/items\.tsv/)
  })

  test('ID が重複していれば止める（WBS のタスクと台帳の行の重複も）', async () => {
    await writeMinimalProject()
    await put('ledger/items.tsv', 'id\tkind\ttitle\tsource\trefs\nBD-1\tBD\t章\ta.md\t\nW-1\tBD\t章\tb.md\t\n')
    await expect(loadProject(dir)).rejects.toThrow(/W-1.*重複/)
  })

  test('工程の order が数でなければ止める', async () => {
    await writeMinimalProject()
    await put('.tadori/phases.tsv', 'id\tname\torder\nbd\t基本設計\tいち\n')
    await expect(loadProject(dir)).rejects.toThrow(/bd.*order/)
  })

  test('種類と列の読み方（kinds.tsv・columns.tsv）を読む。無くてもよい', async () => {
    await writeMinimalProject()
    expect((await loadProject(dir)).labels).toEqual({ kinds: {}, columns: {}, workKinds: [] })
    await put('.tadori/kinds.tsv', 'id\tname\twork\nDD\t詳細設計の節\t\nRUN\t試験の記録\tyes\n')
    await put('.tadori/columns.tsv', 'id\tname\nchange\t改修後の対応\n')
    expect((await loadProject(dir)).labels).toEqual({ kinds: { DD: '詳細設計の節', RUN: '試験の記録' }, columns: { change: '改修後の対応' }, workKinds: ['RUN'] })
  })

  test('正本の表（sources.tsv）を読む。日数の既定は 14。javascript: などの URL は止める', async () => {
    await writeMinimalProject()
    await put('.tadori/sources.tsv', 'name\turl\tlocator\tstale_days\n仕様書\thttps://docs.example.com/spec\t\t\n試験シート\thttps://sheets.example.com/a\t{url}#A{num}\t7\n')
    expect((await loadProject(dir)).sources).toEqual([
      { name: '仕様書', url: 'https://docs.example.com/spec', locator: '', staleDays: 14 },
      { name: '試験シート', url: 'https://sheets.example.com/a', locator: '{url}#A{num}', staleDays: 7 },
    ])
    await put('.tadori/sources.tsv', 'name\turl\nわるい\tjavascript:alert(1)\n')
    await expect(loadProject(dir)).rejects.toThrow(/使えません/)
  })

  test('リンクの雛形（links.tsv）を読む。javascript: などは止める', async () => {
    await writeMinimalProject()
    await put('.tadori/links.tsv', 'tool\turl\nmd-business\tmd-business://open?path={path}&line={line}\n')
    expect((await loadProject(dir)).links).toEqual([{ tool: 'md-business', url: 'md-business://open?path={path}&line={line}' }])
    await put('.tadori/links.tsv', 'tool\turl\nmd-business\tjavascript:alert(1)\n')
    await expect(loadProject(dir)).rejects.toThrow(/links\.tsv.*md-business.*使えません/)
  })

  test('案件のフォルダでなければ（.tadori が無ければ）分かる言葉で止める', async () => {
    await expect(loadProject(dir)).rejects.toThrow(/\.tadori/)
  })
})

describe('appendChecks', () => {
  const record = { when: '2026-11-05 10:00', who: 'エージェント', what: 'R3', where: '.', why: '試し', how: 'tadori check', result: '満たす' }

  test('末尾に改行の無いファイルでも、前の行にくっつけずに足す', async () => {
    await writeMinimalProject()
    await put('.tadori/checks.tsv', '# 記録\nwhen\twho\twhat\twhere\twhy\thow\tresult\n2026-11-01 09:00\t人\tR2\t.\t完了判定\t目視\t承認')
    await appendChecks(dir, [record], '記録')
    const lines = (await readFile(join(dir, '.tadori/checks.tsv'), 'utf8')).trimEnd().split('\n')
    expect(lines).toHaveLength(4)
    expect(lines.at(0)).toBe('# 記録') // 人が書いた # の行は残す
    expect(lines.at(-1)).toBe('2026-11-05 10:00\tエージェント\tR3\t.\t試し\ttadori check\t満たす')
  })

  test('見出しの列が決まった形と違えば、ずらして書かずに止める', async () => {
    await writeMinimalProject()
    await put('.tadori/checks.tsv', 'who\twhen\twhat\twhere\twhy\thow\tresult\n')
    await expect(appendChecks(dir, [record], '記録')).rejects.toThrow(/見出し/)
  })
})

describe('saveSettings', () => {
  test('工程を書き戻す。git 管理外なら commit せず、その理由を返す', async () => {
    await writeMinimalProject()
    const result = await saveSettings(dir, { phases: [{ id: 'dd', name: '詳細設計', order: 1 }] }, '工程を変更')
    expect(result.committed).toBe(false)
    expect(result.reason).toMatch(/git/)
    expect(await readFile(join(dir, '.tadori/phases.tsv'), 'utf8')).toBe('id\tname\torder\ndd\t詳細設計\t1\n')
  })

  test('commit したら、push していない commit の数を返す（push 先が無ければ null）', async () => {
    await writeMinimalProject()
    const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' })
    git(dir, 'init', '-q')
    git(dir, 'config', 'user.name', 'test')
    git(dir, 'config', 'user.email', 'test@example.invalid')
    git(dir, 'add', '-A')
    git(dir, 'commit', '-q', '-m', 'init')

    const first = await saveSettings(dir, { phases: [{ id: 'bd', name: '基本', order: 1 }, { id: 'dd', name: '詳細設計', order: 2 }] }, '1 回目')
    expect(first).toMatchObject({ committed: true, unpushed: null }) // push 先がまだ無い

    // push 先（裸のリポジトリ）を足して、いまの状態を push する
    const remote = await mkdtemp(join(tmpdir(), 'tadori-remote-'))
    git(remote, 'init', '-q', '--bare')
    git(dir, 'remote', 'add', 'origin', remote)
    git(dir, 'push', '-q', '-u', 'origin', 'HEAD')
    const second = await saveSettings(dir, { phases: [{ id: 'bd', name: '基本設計', order: 1 }, { id: 'dd', name: '詳細設計', order: 2 }] }, '2 回目')
    expect(second).toMatchObject({ committed: true, unpushed: 1 })
    await rm(remote, { recursive: true, force: true })
  }, 20_000) // git を何度も起こす（clone・commit・push）ので、ほかの試験と並んで重いときは 5 秒を超えることがある

  test('案件がそれ自身の git リポジトリなら、変えたファイルを commit する', async () => {
    await writeMinimalProject()
    const git = (...args: string[]) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' })
    git('init', '-q')
    git('config', 'user.name', 'test')
    git('config', 'user.email', 'test@example.invalid')
    git('add', '-A')
    git('commit', '-q', '-m', 'init')

    const result = await saveSettings(dir, { statuses: [{ id: 'todo', name: '未着手', tone: 'none' }] }, 'ステータスを変更')
    expect(result.committed).toBe(true)
    expect(git('log', '-1', '--pretty=%s').trim()).toBe('chore(tadori): ステータスを変更')
    expect(git('status', '--porcelain').trim()).toBe('')
  })
})

describe('承認の状態の英語の値', () => {
  test('approvals.tsv の status は approved・sent back・pending（大文字・小文字は問わない）も読み、承認・差し戻し・待ちと同じに扱う', async () => {
    await writeMinimalProject()
    await put('ledger/approvals.tsv', 'rule\tstatus\twho\twhen\nR1\tApproved\tReviewer\t2026-10-20\nR2\tsent back\tReviewer\t2026-10-21\nR3\tpending\tReviewer\t2026-10-22\n')
    const project = await loadProject(dir)
    expect(project.approvals.map(a => a.status)).toEqual(['承認', '差し戻し', '待ち'])
  })
})

describe('値で判定するルールを読む', () => {
  test('only の「a|b」「!=」と、allowed の values 列を読む。allowed に values が無ければ問題にする', async () => {
    await writeMinimalProject()
    await put('.tadori/rulesets/values.tsv', 'id\tphase\tkind\tfrom\tto\tfield\tonly\tvalues\tlabel\nV1\tdd\tcovered\tBD\tDD\t\tchange=a|b\t\t複数\nV2\tdd\tcovered\tBD\tDD\t\tchange!=c\t\t否定\nV3\tdd\tallowed\tDD\t\tchange\t\t変わる|変わらない\t値\n')
    const rules = (await loadProject(dir)).rules
    expect(rules.find(r => r.id === 'V1')?.only).toEqual({ field: 'change', value: 'a|b', values: ['a', 'b'], negate: false })
    expect(rules.find(r => r.id === 'V2')?.only).toEqual({ field: 'change', value: 'c', values: ['c'], negate: true })
    expect(rules.find(r => r.id === 'V3')).toMatchObject({ kind: 'allowed', field: 'change', values: ['変わる', '変わらない'] })
    await put('.tadori/rulesets/values.tsv', 'id\tphase\tkind\tfrom\tto\tfield\tonly\tvalues\tlabel\nV3\tdd\tallowed\tDD\t\tchange\t\t\t値\n')
    await expect(loadProject(dir)).rejects.toThrow(/values/)
  })
  test('grounded は、根拠の種類（field が source か screen）と語（values 列）が要る。工程は空でよい', async () => {
    await writeMinimalProject()
    const head = 'id\tphase\tkind\tfrom\tto\tfield\tonly\tvalues\tlabel\n'
    await put('.tadori/rulesets/values.tsv', `${head}G1\t\tgrounded\t\t\tsource\t\t不可|担当外|/\\S+さんの対応/\tできないと書く前にソースを読む\n`)
    expect((await loadProject(dir)).rules.find(r => r.id === 'G1')).toMatchObject({ kind: 'grounded', field: 'source', values: ['不可', '担当外', '/\\S+さんの対応/'] })
    await put('.tadori/rulesets/values.tsv', `${head}G1\t\tgrounded\t\t\tsource\t\t\tできないと書く前にソースを読む\n`)
    await expect(loadProject(dir)).rejects.toThrow(/values/)
    await put('.tadori/rulesets/values.tsv', `${head}G1\t\tgrounded\t\t\tmood\t\t不可\tできないと書く前にソースを読む\n`)
    await expect(loadProject(dir)).rejects.toThrow(/source.*screen/)
  })
  test('forbidden は、見る列と語（values 列）が要る。正規表現が読めなければ問題にする', async () => {
    await writeMinimalProject()
    const head = 'id\tphase\tkind\tfrom\tto\tfield\tonly\tvalues\tlabel\n'
    await put('.tadori/rulesets/values.tsv', `${head}V4\tdd\tforbidden\tDD\t\tchange\t\tcolspan|/\\w+\\(\\)/\t実装の語\n`)
    expect((await loadProject(dir)).rules.find(r => r.id === 'V4')).toMatchObject({ kind: 'forbidden', field: 'change', values: ['colspan', '/\\w+\\(\\)/'] })
    await put('.tadori/rulesets/values.tsv', `${head}V4\tdd\tforbidden\tDD\t\tchange\t\t\t実装の語\n`)
    await expect(loadProject(dir)).rejects.toThrow(/values/)
    await put('.tadori/rulesets/values.tsv', `${head}V4\tdd\tforbidden\tDD\t\tchange\t\t/(/\t実装の語\n`)
    await expect(loadProject(dir)).rejects.toThrow('/(/')
  })
})

describe('md-business の検証シートを台帳の行として読む（.tadori/sheets.tsv）', () => {
  const SHEET = [
    '#! md-business:test-spec-tsv/v1',
    '#@ rowid _id',
    'ケースID\t項目\t結果:enum(OK|NG)\t仕様\t_id',
    'TC-01\t章を確かめる\tOK\tBD-1\tr00000000000a',
    '\tまだ ID の無い行\t\tDD-1\tr00000000000b',
    '',
  ].join('\n')

  test('シートの行が、書き写さずに台帳の行になる（ID・名前・つながり・ほかの列・場所・行 ID）', async () => {
    await writeMinimalProject()
    await put('qa/sheet.tsv', SHEET)
    await put('.tadori/sheets.tsv', 'path\tkind\tid\ttitle\trefs\nqa/sheet.tsv\tTC\tケースID\t項目\t仕様\n')
    const items = (await loadProject(dir)).items.filter(i => i.kind === 'TC')
    expect(items[0]).toEqual({ id: 'TC-01', kind: 'TC', title: '章を確かめる', source: 'qa/sheet.tsv', refs: ['BD-1'], fields: { 結果: 'OK' }, file: 'qa/sheet.tsv', line: 4, rowId: 'r00000000000a' })
    // ケースID が空の行は、md-business の行 ID で指す（行を落とさない）
    expect(items[1]).toMatchObject({ id: 'r00000000000b', title: 'まだ ID の無い行', refs: ['DD-1'] })
  })

  test('書いたシートが無い・検証シートでない・種類が無いときは、問題として止める', async () => {
    await writeMinimalProject()
    await put('qa/plain.tsv', '項目\nA\n')
    await put('.tadori/sheets.tsv', 'path\tkind\tid\ttitle\trefs\nqa/none.tsv\tTC\t\t\t\nqa/plain.tsv\tTC\t\t\t\nqa/plain.tsv\t\t\t\t\n')
    const error = await loadProject(dir).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ProjectLoadError)
    expect((error as ProjectLoadError).problems.join('\n')).toMatch(/qa\/none\.tsv[\s\S]*qa\/plain\.tsv[\s\S]*kind/)
  })

  test('シートの外へ出る場所は読まない', async () => {
    await writeMinimalProject()
    await put('.tadori/sheets.tsv', 'path\tkind\n../outside.tsv\tTC\n')
    await expect(loadProject(dir)).rejects.toThrow(/outside/)
  })
})

describe('判定しない文のルール（note）と、ルールの分類（group・rule-groups.tsv）', () => {
  test('note は工程が空でも読み、group 列と分類の表（並び順）を読む', async () => {
    await writeMinimalProject()
    await put('.tadori/rulesets/agreements.tsv', 'id\tphase\tkind\tfrom\tto\tfield\tgroup\tlabel\nN1\t\tnote\t\t\t\tvisible\t朝会のカンペは結論を先に書く\nN2\t\tnote\t\t\t\t\tチャットの返事は 1 行目で用件を言う\n')
    await put('.tadori/rule-groups.tsv', 'id\tname\torder\nagreement\t人とエージェントの約束\t3\nvisible\t見える化\t1\nproduct\tプロダクト向け\t2\n')
    const project = await loadProject(dir)
    expect(project.rules.find(r => r.id === 'N1')).toMatchObject({ kind: 'note', phase: '', group: 'visible' })
    expect(project.rules.find(r => r.id === 'N2')).not.toHaveProperty('group')
    expect(project.ruleGroups?.map(g => g.id)).toEqual(['visible', 'product', 'agreement'])
  })

  test('判定のルールに工程が無ければ問題にする（note だけは工程なしでよい）', async () => {
    await writeMinimalProject()
    await put('.tadori/rulesets/broken.tsv', 'id\tphase\tkind\tfrom\tto\tfield\tlabel\nX1\t\tcovered\tBD\tDD\t\t工程なし\n')
    await expect(loadProject(dir)).rejects.toThrow(/X1/)
  })

  test('merged_from を「|」で分けて読む。束ねる前の ID がまだルールとして残っていれば問題にする', async () => {
    await writeMinimalProject()
    await put('.tadori/rulesets/agreements.tsv', 'id\tphase\tkind\tfrom\tto\tfield\tmerged_from\tlabel\nN-PROOF\t\tnote\t\t\t\tN-old1|N-old2\t確かめた入口を書く\n')
    expect((await loadProject(dir)).rules.find(r => r.id === 'N-PROOF')?.mergedFrom).toEqual(['N-old1', 'N-old2'])
    await put('.tadori/rulesets/old.tsv', 'id\tphase\tkind\tfrom\tto\tfield\tlabel\nN-old1\t\tnote\t\t\t\t古い約束\n')
    await expect(loadProject(dir)).rejects.toThrow(/N-PROOF[\s\S]*N-old1/)
  })
})

describe('ルールの分類の色と範囲（rule-groups.tsv の color・scope）', () => {
  test('color は tone か決まった色の名前、scope は team か local。書かなければ持たない', async () => {
    await writeMinimalProject()
    await put('.tadori/rule-groups.tsv', 'id\tname\torder\tcolor\tscope\nvisible\t見える化\t1\tblue\tteam\nmine\t自分との約束\t2\tpurple\tlocal\nproduct\tプロダクト向け\t3\t\t\n')
    const groups = (await loadProject(dir)).ruleGroups
    expect(groups?.[0]).toMatchObject({ id: 'visible', color: 'blue', scope: 'team' })
    expect(groups?.[1]).toMatchObject({ id: 'mine', color: 'purple', scope: 'local' })
    expect(groups?.[2]).not.toHaveProperty('color')
    expect(groups?.[2]).not.toHaveProperty('scope')
  })

  test('知らない色・範囲は問題にする', async () => {
    await writeMinimalProject()
    await put('.tadori/rule-groups.tsv', 'id\tname\torder\tcolor\tscope\nx\tX\t1\tpink\tcompany\n')
    await expect(loadProject(dir)).rejects.toThrow(/pink[\s\S]*company|company[\s\S]*pink/)
  })

  test('ローカルのルール（rulesets/*.local.tsv）も読む', async () => {
    await writeMinimalProject()
    await put('.tadori/rulesets/agreements.local.tsv', 'id\tphase\tkind\tgroup\tlabel\nL1\t\tnote\tmine\t自分の約束\n')
    expect((await loadProject(dir)).rules.find(r => r.id === 'L1')).toMatchObject({ kind: 'note' })
  })
})

describe('予定の表の呼び名（project.tsv の schedule_label）', () => {
  test('書けばその名前、書かなければ持たない（画面は WBS と呼ぶ）', async () => {
    await writeMinimalProject()
    expect((await loadProject(dir)).scheduleLabel).toBeUndefined()
    await put('.tadori/project.tsv', 'name\tschedule_label\n見本の案件\t工程表\n')
    expect((await loadProject(dir)).scheduleLabel).toBe('工程表')
  })
})

describe('知らない判定の種類', () => {
  test('案件が新しい tadori で書かれている可能性と、つなぎ直す手順を添える（古い MCP のプロセスが残っているとき）', async () => {
    await writeMinimalProject()
    await put('.tadori/rulesets/new.tsv', 'id\tphase\tkind\tlabel\nZ1\tbd\tfuture\t先の版の判定\n')
    await expect(loadProject(dir)).rejects.toThrow(/future[\s\S]*tadori を新しくしてつなぎ直して/)
  })
})
