import './i18n.js'
import { checklistOf, checkpointsOf, loadProject, readCheckpointLog, runsOn, t, type Checkpoint } from '@tadori/core'
import { checklistText } from './checkpoint.js'

/**
 * 段に入った瞬間に、その段でやる手順の全体を返す（tadori stage）。
 * 段は案件の .tadori/checkpoints.tsv で決め、enter 列に「その段に入った合図」をコマンドの正規表現で書く（push・MR を作るコマンドなど）。
 * エージェントのフック（Claude Code の PostToolUse など）から、打ったコマンドを渡してもらう。
 * 手順の中身は、その段（at）に付けたルール。tadori の製品は手順の中身を持たない（案件が書く）
 */

export interface StageEntered {
  readonly checkpoint: Checkpoint
  /** その段の手順の数 */
  readonly steps: number
}

export interface StageResult {
  /** エージェントへ渡す文（合う段が無ければ空） */
  readonly text: string
  readonly entered: readonly StageEntered[]
}

/** 合図に合う段（checkpoints.tsv に書いた順） */
export function stagesEntered(checkpoints: readonly Checkpoint[], command: string): Checkpoint[] {
  return checkpoints.filter(c => c.enter && new RegExp(c.enter, 'i').test(command))
}

/** 合図を持つ段の並びで、1 つ前の段（無ければ undefined） */
function previousStage(checkpoints: readonly Checkpoint[], current: Checkpoint): Checkpoint | undefined {
  const stages = checkpoints.filter(c => c.enter)
  const index = stages.findIndex(c => c.id === current.id)
  return index > 0 ? stages[index - 1] : undefined
}

export async function stageText(dir: string, command: string, today: string): Promise<StageResult> {
  const project = await loadProject(dir)
  const checkpoints = checkpointsOf(project)
  const hits = stagesEntered(checkpoints, command)
  if (!hits.length) return { text: '', entered: [] }
  const log = await readCheckpointLog(dir)
  const parts = await Promise.all(hits.map(async stage => {
    const previous = previousStage(checkpoints, stage)
    // 前の段に手順があるのに、今日その段の記録が無ければ、飛ばしたかもしれないことを先に出す
    const skipped = previous && checklistOf(project.rules, previous.id).length && !runsOn(log, today, previous.id).length
      ? [t('There is no record today for the previous stage {id} ({name}). If you skipped it, go back and do it first', { id: previous.id, name: previous.name })]
      : []
    return [
      t('You entered the stage {id} ({name}). Do these steps in order, then record with checkpoint_record (at={id}):', { id: stage.id, name: stage.name }),
      ...skipped,
      await checklistText(dir, { at: stage.id }, today),
    ].join('\n')
  }))
  return { text: parts.join('\n\n'), entered: hits.map(c => ({ checkpoint: c, steps: checklistOf(project.rules, c.id).length })) }
}

/** フックが標準入力に渡す JSON から、打ったコマンドを取り出す（Bash の tool_input.command。無ければ空） */
export function commandOfHookInput(raw: string): string {
  try {
    const input = JSON.parse(raw) as { tool_input?: { command?: unknown } }
    return typeof input.tool_input?.command === 'string' ? input.tool_input.command : ''
  } catch {
    // フックの入力でない（空・壊れた JSON）ときは、合う段が無いのと同じに扱う
    return ''
  }
}

/** Claude Code の hooks が読む JSON。手順はエージェントの文脈へ、入った段の名前だけを人の画面へ出す */
export function stageHookJson(result: StageResult, event: string): string {
  if (!result.text) return ''
  const notice = t('tadori: entered {stages}. Gave the agent the steps', { stages: result.entered.map(e => t('{name} ({n} steps)', { name: e.checkpoint.name, n: e.steps })).join(', ') })
  return JSON.stringify({ systemMessage: notice, hookSpecificOutput: { hookEventName: event, additionalContext: result.text } })
}
