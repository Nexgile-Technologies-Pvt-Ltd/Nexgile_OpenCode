/**
 * THR-17 (issue #158): what the attempts card and the side by side view read from this computer.
 *
 * - `attemptModelOf`: the AI connection (profile) an attempt runs on, by slug or name (absent: the
 *   workspace's default, else the app's), its model, and that model's prices: the profile's own
 *   (PRV-04), else the connection's model list (PRV-01 catalog models), else the Pi SDK catalog.
 * - `usageSamplesOf`: the token usage of the project's thread sessions and of the person's other
 *   chats (hidden sessions, such as coordinators and mini sessions, left out).
 * - `sideBySideColumn`: one thread's column: its latest report, what it changed since it left its
 *   base (files with line counts and the diff, cut at 200,000 characters) and its last steps.
 */

import { getDefaultLlmConnection, getLlmConnection, getLlmConnections, piModelPricing, type LlmConnection } from '@nexgile/shared/config'
import type { ModelPricing } from '@nexgile/shared/config/models'
import { modelPricesOf } from '@nexgile/shared/config/profile-settings'
import { listSessions } from '@nexgile/shared/sessions'
import { SIDE_BY_SIDE_DIFF_MAX, SIDE_BY_SIDE_STEPS, type SideBySideColumn, type UsageSample } from '@nexgile/shared/threads/attempts'
import { threadSteps, type StepMessage } from '@nexgile/shared/threads/pane'
import type { ThreadRecord } from '@nexgile/shared/threads/types'
import { loadWorkspaceConfig } from '@nexgile/shared/workspaces'
import type { AttemptModel } from './coordinator'
import { threadWorkBase } from './runner'
import { folderChanges } from './verify'

/** A connection's model prices, USD per million tokens, when known. */
export function connectionPricing(connection: LlmConnection, modelId: string | undefined): ModelPricing | undefined {
  const own = modelPricesOf(connection, modelId)
  if (own) return { input: own.input, output: own.output, cacheRead: own.cacheReads, cacheWrite: own.cacheWrites }
  if (!modelId) return undefined
  const listed = (connection.models ?? []).find(m => typeof m !== 'string' && m.id === modelId)
  if (listed && typeof listed !== 'string' && listed.pricing) return listed.pricing
  try {
    return piModelPricing(modelId, connection.piAuthProvider)
  } catch {
    return undefined
  }
}

/** The connection a profile names (slug, else name), else the workspace's default, else the app's. */
export function attemptModelOf(workspaceRootPath: string, profile: string | undefined, named: boolean): AttemptModel {
  const all = getLlmConnections()
  const wanted = profile?.trim()
  let connection = wanted
    ? all.find(c => c.slug === wanted) ?? all.find(c => c.name.trim().toLowerCase() === wanted.toLowerCase())
    : undefined
  if (!connection && named) {
    throw new Error(`There is no AI connection (profile) "${wanted}". The profiles are: ${all.map(c => c.name).join(', ') || 'none'}.`)
  }
  if (!connection) {
    const workspaceDefault = loadWorkspaceConfig(workspaceRootPath)?.defaults?.defaultLlmConnection
    connection = (workspaceDefault ? getLlmConnection(workspaceDefault) : null) ?? (() => {
      const slug = getDefaultLlmConnection()
      return slug ? getLlmConnection(slug) : null
    })() ?? undefined
  }
  if (!connection) return {}
  const modelId = connection.defaultModel
  const pricing = connectionPricing(connection, modelId)
  return {
    connection: connection.slug,
    connectionName: connection.name,
    ...(modelId ? { modelId } : {}),
    ...(pricing ? { pricing } : {}),
  }
}

/** What the project's thread sessions and the person's other chats used, from the session headers. */
export function usageSamplesOf(workspaceRootPath: string, threadSessionIds: ReadonlySet<string>): { threads: UsageSample[]; chats: UsageSample[] } {
  const threads: UsageSample[] = []
  const chats: UsageSample[] = []
  for (const session of listSessions(workspaceRootPath)) {
    const usage = session.tokenUsage
    if (!usage) continue
    const sample: UsageSample = {
      at: session.lastUsedAt ?? session.createdAt,
      costUsd: usage.costUsd ?? 0,
      inputTokens: usage.inputTokens ?? 0,
      outputTokens: usage.outputTokens ?? 0,
      cacheReadTokens: usage.cacheReadTokens ?? 0,
      cacheCreationTokens: usage.cacheCreationTokens ?? 0,
      ...(session.llmConnection ? { connection: session.llmConnection } : {}),
    }
    if (threadSessionIds.has(session.id)) threads.push(sample)
    else if (!session.hidden) chats.push(sample)
  }
  return { threads, chats }
}

/** One thread's column of the side by side view. */
export async function sideBySideColumn(thread: ThreadRecord, messages: StepMessage[], costUsd?: number, projectFolder?: string): Promise<SideBySideColumn> {
  const { steps, more } = threadSteps(messages)
  const column: SideBySideColumn = {
    threadId: thread.id,
    ...(thread.lastReport ? { report: thread.lastReport.report } : {}),
    ...(costUsd !== undefined ? { costUsd } : {}),
    steps: steps.slice(-SIDE_BY_SIDE_STEPS),
    more: more || steps.length > SIDE_BY_SIDE_STEPS,
  }
  // MCH-2: what a thread on a machine of its own handed over is in the project's repository
  const handed = thread.machine?.handedOver
  const base = thread.machine ? (handed && projectFolder ? { folder: projectFolder, base: handed.base ?? handed.commit } : undefined) : threadWorkBase(thread)
  if (!base) {
    column.noDiff = thread.worktreeRemovedAt ? 'removed' : !thread.sessionId ? 'not_started' : thread.machine ? 'unreadable' : 'in_folder'
    return column
  }
  const changes = await folderChanges(base.folder, base.base, handed?.changes ?? handed?.commit).catch(() => undefined)
  if (!changes) {
    column.noDiff = 'unreadable'
    return column
  }
  const truncated = changes.diff.length > SIDE_BY_SIDE_DIFF_MAX
  column.diff = {
    files: changes.files.map(f => ({ path: f.path, added: f.added, removed: f.removed })),
    patch: truncated ? changes.diff.slice(0, SIDE_BY_SIDE_DIFF_MAX) : changes.diff,
    truncated,
  }
  return column
}
