import { CALENDAR_DIR, RECURRING_PATH } from './calendar-store.js'
import { CHECKPOINT_LOG, CHECKPOINT_LOG_COLUMNS } from './checkpoint-log.js'
import { CHECKPOINT_SEEN, CHECKPOINT_SEEN_COLUMNS } from './checkpoint-seen.js'
import { DAILY_COLUMNS, DAILY_DIR } from './daily-store.js'
import { MEETING_COLUMNS, MEETINGS_PATH, PLAN_COLUMNS } from './day-plan-store.js'
import { HUMAN_LOGS_PATH } from './human-logs.js'
import { PATHS, TASK_COLUMNS } from './repository.js'
import { CHECK_COLUMNS } from './settings-store.js'
import { WIKI_DIR } from './wiki-store.js'

/** 案件のファイル 1 つ：置き場所（決まった名前でないものは <名前> や YYYY で書く）と、tadori が読む列（YAML はキー） */
export interface ProjectFile {
  readonly path: string
  readonly columns: readonly string[]
}

/** ルールセットの列（loadRules が読む名前） */
export const RULE_COLUMNS = ['id', 'phase', 'kind', 'from', 'to', 'field', 'only', 'values', 'group', 'owner', 'label', 'at', 'check', 'source', 'merged_from'] as const

/**
 * tadori が読む・書く案件のファイルの一覧。docs/project-files.md（と .ja.md）は、これを 1 つずつ説明する
 * （cli の試験で突き合わせる）。ファイルや列を足したら、ここと文書の両方に足す。
 * 1.0 からは、ここにある列の意味を変えない・消さない約束にする
 */
export const PROJECT_FILES: readonly ProjectFile[] = [
  { path: PATHS.project, columns: ['name', 'brief_columns', 'schedule_label'] },
  { path: PATHS.phases, columns: ['id', 'name', 'order'] },
  { path: PATHS.statuses, columns: ['id', 'name', 'tone'] },
  { path: `${PATHS.rulesets}/*.tsv`, columns: RULE_COLUMNS },
  { path: '.tadori/rule-groups.tsv', columns: ['id', 'name', 'order', 'color', 'scope'] },
  { path: PATHS.checkpoints, columns: ['id', 'name', 'nudge', 'enter'] },
  { path: CHECKPOINT_LOG, columns: CHECKPOINT_LOG_COLUMNS },
  { path: CHECKPOINT_SEEN, columns: CHECKPOINT_SEEN_COLUMNS },
  { path: PATHS.checks, columns: CHECK_COLUMNS },
  { path: PATHS.items, columns: ['id', 'kind', 'title', 'source', 'refs'] },
  { path: PATHS.wbs, columns: [...TASK_COLUMNS] },
  { path: PATHS.approvals, columns: ['rule', 'status', 'who', 'when'] },
  { path: PATHS.kinds, columns: ['id', 'name', 'work'] },
  { path: PATHS.columns, columns: ['id', 'name'] },
  { path: PATHS.links, columns: ['tool', 'url'] },
  { path: PATHS.sources, columns: ['name', 'url', 'locator', 'stale_days'] },
  { path: PATHS.sheets, columns: ['path', 'kind', 'id', 'title', 'refs'] },
  { path: HUMAN_LOGS_PATH, columns: ['path', 'label'] },
  { path: '.tadori/members.tsv', columns: ['name', 'git', 'roles'] },
  { path: `${DAILY_DIR}/YYYY-MM-DD.tsv`, columns: DAILY_COLUMNS },
  { path: '.tadori/daily-format.tsv', columns: ['key', 'value'] },
  { path: RECURRING_PATH, columns: ['recurring', 'id', 'title', 'days', 'start', 'end', 'kind', 'where', 'note', 'remind'] },
  { path: `${CALENDAR_DIR}/YYYY/MM/DD.yaml`, columns: ['events', 'skip', 'id', 'start', 'end', 'title', 'kind', 'issue', 'who', 'where', 'note', 'remind'] },
  { path: `${WIKI_DIR}/<name>.md`, columns: [] },
  { path: '.tadori/howto/<topic>.md', columns: [] },
  // 0.3.0 の形。読めるが、書くときに calendar の YAML へ移して消す
  { path: MEETINGS_PATH, columns: MEETING_COLUMNS },
  { path: `${DAILY_DIR}/YYYY-MM-DD.plan.tsv`, columns: PLAN_COLUMNS },
]
