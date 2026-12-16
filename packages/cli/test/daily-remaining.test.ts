import { afterAll, beforeAll, describe, expect, test } from 'vitest'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readDaily, writeDaily } from '@tadori/core'
import { addDaily, loadDaily } from '../src/daily.js'

// 架空の最小の案件。エージェントが試験シートの残りを 1 日の進行に書き、読み上げの文の頭に出るかを見る
let dir = ''
const day = '2026-12-16'
const now = new Date(`${day}T10:00:00`)
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'tadori-remaining-'))
  const put = async (path: string, text: string) => {
    await mkdir(join(dir, path, '..'), { recursive: true })
    await writeFile(join(dir, path), text, 'utf8')
  }
  await put('.tadori/project.tsv', 'name\n架空の案件\n')
  await put('.tadori/phases.tsv', 'id\tname\torder\nst\t結合試験\t1\n')
  await put('.tadori/statuses.tsv', 'id\tname\ttone\ntodo\t未着手\tnone\ndone\t完了\tok\n')
  await put('.tadori/rulesets/st.tsv', 'id\tphase\tkind\tfrom\tto\tfield\tlabel\nR1\tst\tapproval\t\t\t\t結合試験を承認した\n')
  await put('ledger/items.tsv', 'id\tkind\ttitle\tsource\trefs\n')
  await addDaily(dir, day, { who: '検証担当', section: 'today', text: '貸出の試験を進めた' })
  await addDaily(dir, day, {
    who: '検証担当', section: 'remain', text: '貸出の試験シート No.12〜15 理由：実機の予約待ち 見込み：12/18',
    links: [{ label: '貸出の試験シート', url: 'https://sheets.example.com/lend' }],
  })
  await addDaily(dir, day, { who: '検証担当', section: 'remain', text: '返却の試験シート No.3' })
  // 直した時刻は試験を走らせた日の時刻になるので、その日に直したことにそろえる
  const written = await readDaily(dir, day)
  await writeDaily(dir, day, written.map(e => ({ ...e, updated: `${day}T09:00` })), '試験の時刻をそろえる')
})
afterAll(async () => { await rm(dir, { recursive: true, force: true }) })

describe('残り（試験シートのまだ空の欄）', () => {
  test('読み上げの文は、残りの見出しを今日より先に出す', async () => {
    const { text } = await loadDaily(dir, day, undefined, { read: true, now })
    expect(text.indexOf('残り')).toBeGreaterThanOrEqual(0)
    expect(text.indexOf('残り')).toBeLessThan(text.indexOf('今日'))
    expect(text).toContain('貸出の試験シート No.12〜15')
  })

  test('理由・見込み・リンクの無い行には、本文のうしろに足りないものを出す', async () => {
    const daily = await loadDaily(dir, day, undefined, { read: true, now })
    const lend = daily.entries.find(e => e.text.startsWith('貸出の試験シート'))
    const back = daily.entries.find(e => e.text.startsWith('返却'))
    expect(daily.remaining).toEqual([{ id: back?.id, problems: ['reason', 'due', 'link'] }])
    expect(daily.remaining.some(m => m.id === lend?.id)).toBe(false)
    expect(daily.text).toMatch(/返却の試験シート No\.3.*理由なし.*見込みなし.*シートのリンクなし/)
  })

  test('残りが無い日は見出しを出さない', async () => {
    const { text } = await loadDaily(dir, '2026-12-14', undefined, { read: true, now })
    expect(text).not.toContain('残り')
  })
})
