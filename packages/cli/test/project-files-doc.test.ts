import { readFile } from 'node:fs/promises'
import { describe, expect, test } from 'vitest'
import { PROJECT_FILES } from '@tadori/core'
import { DEFAULT_DAILY_FORMAT } from '../src/daily-format.js'

/**
 * 案件のファイルの説明書き（docs/project-files.md と .ja.md）が、tadori の読む・書くファイルと列に追いついているか。
 * 列やファイルを足したのに書き忘れると、1.0 の「版をまたいで頼れる」の約束が文書の上で崩れるため
 */
const DOCS = ['../../../docs/project-files.md', '../../../docs/project-files.ja.md']

/** 「### `path`」の見出しごとに、その節の本文を分ける */
function sectionsOf(text: string): Map<string, string> {
  const sections = new Map<string, string>()
  const parts = text.split(/^### /m).slice(1)
  for (const part of parts) {
    const heading = part.slice(0, part.indexOf('\n'))
    const path = /`([^`]+)`/.exec(heading)?.[1]
    if (path) sections.set(path, part)
  }
  return sections
}

describe.each(DOCS)('%s', doc => {
  test('tadori の読む・書くファイルが 1 つずつ節になっていて、その節に列（YAML のキー）がすべて書いてある', async () => {
    const sections = sectionsOf(await readFile(new URL(doc, import.meta.url), 'utf8'))
    const missing = PROJECT_FILES.flatMap(file => {
      const body = sections.get(file.path)
      if (!body) return [`${file.path}（節が無い）`]
      return file.columns.filter(column => !body.includes(`\`${column}\``)).map(column => `${file.path} の ${column}`)
    })
    expect(missing).toEqual([])
  })

  test('節の見出しは、いまの tadori のファイルだけ（消えたファイルの節を残さない）', async () => {
    const sections = sectionsOf(await readFile(new URL(doc, import.meta.url), 'utf8'))
    const known = new Set(PROJECT_FILES.map(f => f.path))
    expect([...sections.keys()].filter(path => !known.has(path))).toEqual([])
  })

  test('1 日の進行の文の形（daily-format.tsv）の key がすべて書いてある', async () => {
    const body = sectionsOf(await readFile(new URL(doc, import.meta.url), 'utf8')).get('.tadori/daily-format.tsv') ?? ''
    expect(Object.keys(DEFAULT_DAILY_FORMAT).filter(key => !body.includes(`\`${key}\``))).toEqual([])
  })
})
