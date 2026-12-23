import { isBornFrom, sourcesOf, type Item, type Project, type Rule } from '../domain/model.js'
import { BEFORE_FINDING_KINDS, BEFORE_PREVENTION_KINDS, type BeforeOptions } from './before.js'

/** 繰り返しの指摘 1 件 */
export interface RepeatFinding {
  readonly item: Item
  /** 繰り返しとした理由：この指摘の refs のうち、前の指摘・その再発防止の行・そこから生まれたルールの ID */
  readonly via: readonly string[]
}

/** 元の指摘と、その繰り返し */
export interface RepeatGroup {
  readonly origin: Item
  /** 元の指摘を refs に持つ再発防止の行 */
  readonly preventions: readonly Item[]
  /** 元の指摘から生まれたルール */
  readonly rules: readonly Rule[]
  /** 台帳の順 */
  readonly repeats: readonly RepeatFinding[]
}

/** refs の 1 つが指す前の指摘（指摘そのもの・再発防止の行の元・ルールの元） */
function findingsBehind(ref: string, project: Project, findings: ReadonlyMap<string, Item>, preventionKinds: ReadonlySet<string>): string[] {
  if (findings.has(ref)) return [ref]
  const prevention = project.items.find(i => i.id === ref && preventionKinds.has(i.kind))
  if (prevention) return prevention.refs.filter(id => findings.has(id))
  const rule = project.rules.find(r => r.id === ref)
  return rule ? sourcesOf(rule).filter(id => findings.has(id)) : []
}

/**
 * 同じ漏れの繰り返しを並べる。
 * 人が新しい指摘の refs に、前の指摘・その再発防止の行・そこから生まれたルールの ID を書いたときだけ繰り返しとみなす。
 * 同じ場所から出ただけの指摘はつながない（推測でつながない）。原因区分の列は、実際の案件で形が決まるまで足さない。
 * 繰り返しの繰り返しは、最初の指摘の下にまとめる。
 */
export function repeatedFindings(project: Project, options: BeforeOptions = {}): RepeatGroup[] {
  const findingKinds = new Set(options.findingKinds ?? BEFORE_FINDING_KINDS)
  const preventionKinds = new Set(options.preventionKinds ?? BEFORE_PREVENTION_KINDS)
  const findings = new Map(project.items.filter(i => findingKinds.has(i.kind)).map(i => [i.id, i]))

  // 指摘ごとに、つないだ refs と、その先の前の指摘
  const links = new Map([...findings.values()].map(f => {
    const pairs = f.refs.map(ref => [ref, findingsBehind(ref, project, findings, preventionKinds).filter(id => id !== f.id)] as const)
    const hits = pairs.filter(([, behind]) => behind.length)
    return [f.id, { via: hits.map(([ref]) => ref), parent: hits[0]?.[1][0] }] as const
  }))

  // 前の指摘を辿って最初の指摘を探す。refs が輪になっていても止める
  const rootOf = (id: string): string => {
    const seen = new Set([id])
    let current = id
    for (let parent = links.get(current)?.parent; parent && !seen.has(parent); parent = links.get(current)?.parent) {
      seen.add(parent)
      current = parent
    }
    return current
  }

  const byRoot = new Map<string, RepeatFinding[]>()
  for (const f of findings.values()) {
    const link = links.get(f.id)
    if (!link?.via.length) continue
    const root = rootOf(f.id)
    if (root === f.id) continue
    byRoot.set(root, [...(byRoot.get(root) ?? []), { item: f, via: link.via }])
  }

  return [...findings.values()].filter(f => byRoot.has(f.id)).map(origin => ({
    origin,
    preventions: project.items.filter(x => preventionKinds.has(x.kind) && x.refs.includes(origin.id)),
    rules: project.rules.filter(r => isBornFrom(r, origin.id)),
    repeats: byRoot.get(origin.id) ?? [],
  }))
}
