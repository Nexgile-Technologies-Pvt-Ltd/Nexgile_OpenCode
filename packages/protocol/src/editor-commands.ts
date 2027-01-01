/**
 * Wire contract for the editor commands (MSH-09): the composer catches `/btw`, `/context`,
 * `/goal`, `/import` and `/migrate-to-skills` before send and asks the server through
 * the `editorCommand` session command. `/memory` and `/spec` use the memory and spec channels.
 */

import type { ImportTool } from '@nexgile/shared/slash-commands/editor-commands'
import type { SessionGoalReport } from '@nexgile/shared/slash-commands/goal'
import type { ImportApplyResult, ImportPlan } from '@nexgile/shared/slash-commands/import-plan'
import type { MigrateApplyResult, MigratePlan } from '@nexgile/shared/slash-commands/migrate-skills'
import type { BtwExchange, BtwUsage } from '@nexgile/shared/slash-commands/btw'

export type { SessionGoal, SessionGoalReport, SessionGoalStatus } from '@nexgile/shared/slash-commands/goal'
export type { ImportApplyResult, ImportPlan, ImportPlanItem } from '@nexgile/shared/slash-commands/import-plan'
export type { MigrateApplyResult, MigratePlan, MigratePlanItem } from '@nexgile/shared/slash-commands/migrate-skills'
export type { BtwExchange, BtwExchangeStatus, BtwUsage } from '@nexgile/shared/slash-commands/btw'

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
  /** `user`: `/import --user` (the home folder's files into the global setup) */
  | { kind: 'importPlan'; tools: ImportTool[]; user?: boolean }
  /** The server plans again and writes only `itemIds` (it never trusts plan contents from the client) */
  | { kind: 'importApply'; tools: ImportTool[]; user?: boolean; itemIds: string[] }
  | { kind: 'migratePlan'; includeGlob: boolean; removeOriginals: boolean }
  | { kind: 'migrateApply'; includeGlob: boolean; removeOriginals: boolean; itemIds: string[] }
  /** The prompts of the session's connected MCP sources, for the `/` menu (MSH-10) */
  | { kind: 'mcpPrompts' }

/** Those that only show something: they need no right beyond seeing the chat, and wake nothing. */
export const EDITOR_COMMANDS_THAT_SHOW: ReadonlySet<unknown> = new Set<EditorCommandRequest['kind']>(['contextUsage', 'sessionUsage', 'btwHistory', 'goalGet', 'mcpPrompts'])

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
  importPlan: ImportPlan
  importApply: ImportApplyResult
  migratePlan: MigratePlan
  migrateApply: MigrateApplyResult
  mcpPrompts: McpPromptGroup[]
}

export type EditorCommandResult<K extends EditorCommandRequest['kind']> = EditorCommandResultMap[K]
