import './i18n.js'
import { checklistOf, checkpointsOf, lateDays, loadProject, t, type Project, type Task } from '@tadori/core'
import { checklistText } from './checkpoint.js'

/**
 * 朝のまとめ（tadori brief）。その日の作業に入る前に、予定の事実と、朝に確かめる手順をまとめて出す。
 * 出すのは事実だけ（期限を過ぎた・近いタスク、課題ごとの残り、案件が選んだ WBS の列）。点数や割合は作らない。
 * 朝の手順の中身（既知の詰まりどころと対処）は、案件がその節目（--at）のルールとして書く。製品は中身を持たない
 */

/** 期限が近いとみなす日数の既定（今日を含めて、この日数のうちに終了予定があるもの） */
export const DEFAULT_BRIEF_DAYS = 3

export interface BriefRequest {
  readonly today: string
  readonly days?: number
  /** 朝の手順を出す節目の ID（省けば出さない） */
  readonly at?: string
}

export interface Brief {
  readonly text: string
  /** 人の画面に出す 1 行（件数だけ） */
  readonly notice: string
}

const addDays = (day: string, n: number) => {
  const d = new Date(`${day}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

/** タスクの 1 行（担当・期限と、案件が選んだ列を添える） */
function taskLine(project: Project, task: Task, extra: string): string {
  const columns = (project.briefColumns ?? []).flatMap(c => (task.fields?.[c] ? [`${c}: ${task.fields[c]}`] : []))
  const meta = [task.owner, extra, ...columns].filter(Boolean).join(t(', '))
  return `- ${task.id} ${task.name}${meta ? t(' ({meta})', { meta }) : ''}`
}

/** 課題ごとの、終わっていないタスクの数と、いちばん近い終了予定（課題の無いタスクは数えない） */
function issueLines(project: Project, open: readonly Task[]): string[] {
  const byIssue = new Map<string, Task[]>()
  for (const task of open) if (task.issue) byIssue.set(task.issue, [...(byIssue.get(task.issue) ?? []), task])
  return [...byIssue.entries()].map(([issue, tasks]) => {
    const item = project.items.find(i => i.id === issue)
    const name = item ? (item.fields.short || item.title) : ''
    const nearest = tasks.map(x => x.end ?? '').filter(Boolean).sort()[0]
    return `- ${issue}${name ? ` ${name}` : ''}: ${t('{n} left', { n: tasks.length })}${nearest ? t(', nearest end {date}', { date: nearest }) : ''}`
  })
}

export async function briefText(dir: string, request: BriefRequest): Promise<Brief> {
  const project = await loadProject(dir)
  const done = new Set(project.statuses.filter(s => s.tone === 'ok').map(s => s.id))
  const isDone = (status: string) => done.has(status)
  const open = project.tasks.filter(task => !isDone(task.status))
  const until = addDays(request.today, (request.days ?? DEFAULT_BRIEF_DAYS) - 1)
  const late = open.map(task => ({ task, days: lateDays(task, request.today, isDone) })).filter(x => x.days > 0).sort((a, b) => b.days - a.days)
  const soon = open.filter(task => task.end && task.end >= request.today && task.end <= until).sort((a, b) => (a.end ?? '').localeCompare(b.end ?? ''))
  const issues = issueLines(project, open)
  const sections = [
    t('tadori brief ({date}, {name})', { date: request.today, name: project.name }),
    late.length ? [t('Past the end date ({n}):', { n: late.length }), ...late.map(x => taskLine(project, x.task, t('{n} days late', { n: x.days })))].join('\n') : t('Past the end date: none'),
    soon.length ? [t('Ending by {date} ({n}):', { date: until, n: soon.length }), ...soon.map(task => taskLine(project, task, t('ends {date}', { date: task.end ?? '' })))].join('\n') : t('Ending by {date}: none', { date: until }),
    ...(issues.length ? [[t('Left per issue:'), ...issues].join('\n')] : []),
  ]
  const at = (request.at ?? '').trim()
  let steps = 0
  if (at) {
    if (!checkpointsOf(project).some(c => c.id === at)) sections.push(t('The checkpoint "{at}" is not defined ({allowed})', { at, allowed: checkpointsOf(project).map(c => c.id).join(' / ') }))
    else {
      steps = checklistOf(project.rules, at).length
      sections.push(await checklistText(dir, { at }, request.today))
    }
  }
  const notice = t('tadori brief: past the end date {late}, ending within {days} days {soon}{steps}', {
    late: late.length, days: request.days ?? DEFAULT_BRIEF_DAYS, soon: soon.length, steps: at ? t(', morning steps {n}', { n: steps }) : '',
  })
  return { text: sections.join('\n\n'), notice }
}
