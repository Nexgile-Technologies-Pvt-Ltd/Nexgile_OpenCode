/**
 * Wire contract for the editor commands (MSH-09): the composer catches `/btw`, `/context`,
 * `/goal`, `/batch`, `/import` and `/migrate-to-skills` before send and asks the server through
 * the `editorCommand` session command. `/memory` and `/spec` use the memory and spec channels.
 */

import type { ImportTool } from '../slash-commands/editor-commands.ts'
import type { SessionGoalReport } from '../slash-commands/goal.ts'
import type { BatchPlan } from '../slash-commands/batch.ts'
import type { ImportApplyResult, ImportPlan } from '../slash-commands/import-plan.ts'
import type { MigrateApplyResult, MigratePlan } from '../slash-commands/migrate-skills.ts'
import type { BtwExchange, BtwUsage } from '../slash-commands/btw.ts'

export type { SessionGoal, SessionGoalReport, SessionGoalStatus } from '../slash-commands/goal.ts'
export type { BatchNoPullRequestReason, BatchPlan, BatchPublish, BatchTask } from '../slash-commands/batch.ts'
export type { ImportApplyResult, ImportPlan, ImportPlanItem } from '../slash-commands/import-plan.ts'
export type { MigrateApplyResult, MigratePlan, MigratePlanItem } from '../slash-commands/migrate-skills.ts'
export type { BtwExchange, BtwExchangeStatus, BtwUsage } from '../slash-commands/btw.ts'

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

/** `/btw` alone: the chat's side thread (subtasks share their root chat's) */
export interface BtwHistory {
  exchanges: BtwExchange[]
  usage: BtwUsage
}

export type SessionUsageRowId = 'chat' | 'btw'

/** One row of a session's usage: the chat itself, or its `/btw side questions` */
export interface SessionUsageRow {
  id: SessionUsageRowId
  inputTokens: number
  outputTokens: number
  costUsd: number
  /** Model calls (side questions only) */
  calls?: number
}

export interface SessionUsageBreakdown {
  rows: SessionUsageRow[]
}

/**
 * Where a `/batch` plan is. Planning asks the model, which can take longer than a request may stay
 * open (30 s), so `batchPlan` answers at once and the card asks `batchPlanResult` until it is done.
 */
export type BatchPlanProgress =
  | { status: 'planning' }
  | { status: 'ready'; plan: BatchPlan }
  | { status: 'failed'; error: string }

export interface BatchStartResult {
  started: Array<{ taskId: string; sessionId: string; worktree: string; branch: string }>
  failed: Array<{ taskId: string; error: string }>
}

/** One MCP source's prompts, typed as `/mcp__<source>__<prompt>` (MSH-10) */
export interface McpPromptGroup {
  sourceSlug: string
  sourceName: string
  prompts: Array<{
    name: string
    title?: string
    description?: string
    arguments?: Array<{ name: string; description?: string; required?: boolean }>
  }>
}

export type EditorCommandRequest =
  | { kind: 'contextUsage' }
  /**
   * Resolves at once with the pending exchange; the answer streams, and ends, as `btw_update`
   * session events (an answer can take longer than a request may stay open)
   */
  | { kind: 'btwAsk'; question: string; exchangeId: string }
  | { kind: 'btwStop'; exchangeId: string }
  | { kind: 'btwHistory' }
  | { kind: 'btwClear' }
  | { kind: 'sessionUsage' }
  | { kind: 'goalGet' }
  | { kind: 'goalSet'; condition: string }
  | { kind: 'goalClear' }
  /** Starts planning and answers at once; the plan comes from `batchPlanResult` with the same `planId` */
  | { kind: 'batchPlan'; description: string; planId: string }
  | { kind: 'batchPlanResult'; planId: string }
  | { kind: 'batchStart'; plan: BatchPlan; taskIds: string[] }
  /** `user`: `/import --user` (the home folder's files into the global setup) */
  | { kind: 'importPlan'; tools: ImportTool[]; user?: boolean }
  /** The server plans again and writes only `itemIds` (it never trusts plan contents from the client) */
  | { kind: 'importApply'; tools: ImportTool[]; user?: boolean; itemIds: string[] }
  | { kind: 'migratePlan'; includeGlob: boolean; removeOriginals: boolean }
  | { kind: 'migrateApply'; includeGlob: boolean; removeOriginals: boolean; itemIds: string[] }
  /** The prompts of the session's connected MCP sources, for the `/` menu (MSH-10) */
  | { kind: 'mcpPrompts' }

export interface EditorCommandResultMap {
  contextUsage: ContextUsageReport
  btwAsk: BtwExchange
  btwStop: null
  btwHistory: BtwHistory
  btwClear: null
  sessionUsage: SessionUsageBreakdown
  /** The goal with how long it has run and its token spend (`/goal` alone) */
  goalGet: SessionGoalReport | null
  goalSet: SessionGoalReport
  goalClear: null
  batchPlan: BatchPlanProgress
  batchPlanResult: BatchPlanProgress
  batchStart: BatchStartResult
  importPlan: ImportPlan
  importApply: ImportApplyResult
  migratePlan: MigratePlan
  migrateApply: MigrateApplyResult
  mcpPrompts: McpPromptGroup[]
}

export type EditorCommandResult<K extends EditorCommandRequest['kind']> = EditorCommandResultMap[K]
