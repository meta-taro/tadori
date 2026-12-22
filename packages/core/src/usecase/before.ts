import { isBornFrom, type Item, type Project, type Rule } from '../domain/model.js'

/** 既定で指摘として見る種類（台帳の指摘 F と、lesson_add が足す失敗 FL） */
export const BEFORE_FINDING_KINDS: readonly string[] = ['F', 'FL']
/** 既定で再発防止として見る種類 */
export const BEFORE_PREVENTION_KINDS: readonly string[] = ['R']

export interface BeforeOptions {
  readonly findingKinds?: readonly string[]
  readonly preventionKinds?: readonly string[]
}

/** 改修の前に読む指摘 1 件 */
export interface BeforeFinding {
  readonly item: Item
  /** なぜ出したか：改修の行（とその元）のうち、この指摘の上流にある行の ID */
  readonly via: readonly string[]
  /** この指摘を refs に持つ再発防止の行 */
  readonly preventions: readonly Item[]
  /** この指摘から生まれたルール（ルールの source がこの指摘） */
  readonly rules: readonly Rule[]
}

export interface BeforeResult {
  readonly findings: readonly BeforeFinding[]
  /** 台帳に無い ID */
  readonly missing: readonly string[]
}

/** 行から refs を辿って着く上流の行の ID（その行自身は入れない） */
function upstreamOf(start: Item, byId: ReadonlyMap<string, Item>): Set<string> {
  const seen = new Set<string>()
  const queue = [...start.refs]
  while (queue.length) {
    const id = queue.shift() as string
    if (seen.has(id)) continue
    seen.add(id)
    queue.push(...(byId.get(id)?.refs ?? []))
  }
  return seen
}

/**
 * 改修に手を付ける前に読む、過去の指摘と再発防止を並べる。
 * 改修の行（WBS のタスク・設計の節など）と、その行が直接元にしている行を「同じ場所」とみなし、
 * そこから下流に出た指摘を返す。つながりは台帳に書かれた ID だけで決め、推測でつながない。
 * 原因区分のような列は、実際の案件で形が決まるまで足さない。
 */
export function beforeChange(project: Project, ids: readonly string[], options: BeforeOptions = {}): BeforeResult {
  const byId = new Map(project.items.map(i => [i.id, i]))
  const missing = ids.filter(id => !byId.has(id))
  // 改修の行と、その行が直接元にしている行
  const anchors = [...new Set(ids.filter(id => byId.has(id)).flatMap(id => [id, ...(byId.get(id)?.refs ?? [])]))]
  const findingKinds = new Set(options.findingKinds ?? BEFORE_FINDING_KINDS)
  const preventionKinds = new Set(options.preventionKinds ?? BEFORE_PREVENTION_KINDS)

  const findings = project.items
    .filter(item => findingKinds.has(item.kind))
    .flatMap((item): BeforeFinding[] => {
      const upstream = upstreamOf(item, byId)
      const via = anchors.filter(id => upstream.has(id))
      if (!via.length) return []
      return [{
        item,
        via,
        preventions: project.items.filter(x => preventionKinds.has(x.kind) && x.refs.includes(item.id)),
        rules: project.rules.filter(r => isBornFrom(r, item.id)),
      }]
    })
  return { findings, missing }
}
