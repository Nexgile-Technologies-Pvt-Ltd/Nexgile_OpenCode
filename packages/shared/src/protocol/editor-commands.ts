/**
 * Wire contract for the editor commands (MSH-09): the composer catches `/btw`, `/context`,
 * `/goal`, `/batch`, `/import` and `/migrate-to-skills` before send and asks the server through
 * the `editorCommand` session command. `/memory` and `/spec` use the memory and spec channels.
 */

import type { ImportTool } from '../slash-commands/editor-commands.ts'
import type { SessionGoal } from '../slash-commands/goal.ts'
import type { BatchPlan } from '../slash-commands/batch.ts'
import type { ImportApplyResult, ImportPlan } from '../slash-commands/import-plan.ts'
import type { MigrateApplyResult, MigratePlan } from '../slash-commands/migrate-skills.ts'

export type { SessionGoal } from '../slash-commands/goal.ts'
export type { BatchPlan, BatchTask } from '../slash-commands/batch.ts'
export type { ImportApplyResult, ImportPlan, ImportPlanItem } from '../slash-commands/import-plan.ts'
export type { MigrateApplyResult, MigratePlan, MigratePlanItem } from '../slash-commands/migrate-skills.ts'

export type ContextUsageCategoryId = 'system' | 'messages' | 'tool-calls' | 'tool-results' | 'attachments' | 'free'

export interface ContextUsageCategory {
  id: ContextUsageCategoryId
  tokens: number
}

/** `/context`: the session's context window, by category (an estimate from the conversation). */
export interface ContextUsageReport {
  /** Tokens in use (the backend's count when it has one, else the estimate) */
  usedTokens: number | null
  /** The window the count is measured against */
  limitTokens?: number
  categories: ContextUsageCategory[]
  /** Messages the estimate counted (those after the last compaction) */
  messageCount: number
  /** The conversation was compacted: earlier messages are in a summary */
  compacted: boolean
  model?: string
}

export interface BtwAnswer {
  question: string
  answer: string
  model?: string
}

export interface BatchStartResult {
  started: Array<{ taskId: string; sessionId: string; worktree: string; branch: string }>
  failed: Array<{ taskId: string; error: string }>
}

export type EditorCommandRequest =
  | { kind: 'contextUsage' }
  | { kind: 'btwAsk'; question: string }
  | { kind: 'goalGet' }
  | { kind: 'goalSet'; condition: string }
  | { kind: 'goalClear' }
  | { kind: 'batchPlan'; description: string }
  | { kind: 'batchStart'; plan: BatchPlan; taskIds: string[] }
  | { kind: 'importPlan'; tools: ImportTool[] }
  /** The server plans again and writes only `itemIds` (it never trusts plan contents from the client) */
  | { kind: 'importApply'; tools: ImportTool[]; itemIds: string[] }
  | { kind: 'migratePlan'; includeGlob?: string; removeOriginals: boolean }
  | { kind: 'migrateApply'; includeGlob?: string; removeOriginals: boolean; itemIds: string[] }

export interface EditorCommandResultMap {
  contextUsage: ContextUsageReport
  btwAsk: BtwAnswer
  goalGet: SessionGoal | null
  goalSet: SessionGoal
  goalClear: null
  batchPlan: BatchPlan
  batchStart: BatchStartResult
  importPlan: ImportPlan
  importApply: ImportApplyResult
  migratePlan: MigratePlan
  migrateApply: MigrateApplyResult
}

export type EditorCommandResult<K extends EditorCommandRequest['kind']> = EditorCommandResultMap[K]
