import './i18n.js'
import { joinList, t, type BeforeResult, type RepeatGroup } from '@tadori/core'

/** 改修の ID の並び（`、` `,` 空白で区切る）を、重ねずに読む */
export const beforeIds = (value: unknown): string[] => {
  const list = Array.isArray(value) ? value.filter((x): x is string => typeof x === 'string') : typeof value === 'string' ? [value] : []
  return [...new Set(list.flatMap(x => x.split(/[、,\s]+/)).map(x => x.trim()).filter(Boolean))]
}

/**
 * 改修の前に読む指摘を、CLI と MCP で同じ文にする。
 * 再発防止やルールが無い指摘も「無い」と書いて出す。足りているかは人が決める。
 */
export function formatBefore(ids: readonly string[], result: BeforeResult): string {
  const target = joinList([...ids], '、')
  if (!result.findings.length) return t('No past finding is linked to {ids}. Nothing to read before starting', { ids: target })
  const lines = result.findings.flatMap(f => [
    t('- {id} {title} (linked through {via})', { id: f.item.id, title: f.item.title, via: joinList([...f.via], '、') }),
    f.preventions.length
      ? `  ${t('Preventive rows: {rows}', { rows: joinList(f.preventions.map(p => `${p.id} ${p.title}`), '、') })}`
      : `  ${t('There is no preventive row yet')}`,
    ...(f.rules.length ? [`  ${t('Rules grown from it: {rules}', { rules: joinList(f.rules.map(r => r.id), '、') })}`] : []),
  ])
  return [t('Past findings to read before starting {ids}: {count}', { count: result.findings.length, ids: target }), ...lines].join('\n')
}

/**
 * 同じ漏れの繰り返しを、CLI と MCP で同じ文にする。
 * 元の指摘に再発防止やルールが無ければ「無い」と書いて出す。効いていたかは人が決める。
 */
export function formatRepeat(groups: readonly RepeatGroup[]): string {
  if (!groups.length) return t('No finding repeats an earlier one. Only findings whose refs name an earlier finding, its preventive row or a rule grown from it are counted')
  const lines = groups.flatMap(g => [
    t('- {id} {title}: repeated {count} times', { id: g.origin.id, title: g.origin.title, count: g.repeats.length }),
    g.preventions.length
      ? `  ${t('Preventive rows: {rows}', { rows: joinList(g.preventions.map(p => `${p.id} ${p.title}`), '、') })}`
      : `  ${t('There is no preventive row yet')}`,
    ...(g.rules.length ? [`  ${t('Rules grown from it: {rules}', { rules: joinList(g.rules.map(r => r.id), '、') })}`] : []),
    ...g.repeats.map(r => `  ${t('{id} {title} (linked through {via})', { id: r.item.id, title: r.item.title, via: joinList([...r.via], '、') })}`),
  ])
  return [t('Findings that came back: {count}', { count: groups.length }), ...lines].join('\n')
}
