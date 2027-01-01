/**
 * A project's usage and cost limit on the server (PRJ-10, issue #212). The numbers and the
 * rules live in `@nexgile/shared/projects` (`usage.ts`); this file gives them the sessions.
 *
 * - The spend is the sum of the cost of the project's sessions in memory (archived ones
 *   included), the same `tokenUsage.costUsd` each session shows, and what the ledger holds for
 *   sessions that are gone (deleted, or moved out of the project): what is spent stays spent.
 * - Each finished turn of a session in a project is written to the project's ledger, for the
 *   Usage section's "by model" and "by day".
 * - `costLimitRefusal` is asked before a turn starts and before a scheduled task runs.
 */

import type { AgentEventUsage } from '@nexgile/core/types'
import type { ProjectUsageSession, ProjectUsageSummary } from '@nexgile/shared/projects'
import { i18n } from '@nexgile/shared/i18n/instance'
import type { ManagedSession } from './managed-session'

/** The project's sessions, as the usage summary needs them. */
export function projectUsageSessions(
  sessions: Iterable<ManagedSession>,
  workspaceId: string,
  projectId: string,
): ProjectUsageSession[] {
  const out: ProjectUsageSession[] = []
  for (const s of sessions) {
    if (s.workspace.id !== workspaceId || s.projectId !== projectId) continue
    out.push({
      id: s.id,
      ...(s.name ? { name: s.name } : {}),
      costUsd: s.tokenUsage?.costUsd ?? 0,
      outputTokens: s.tokenUsage?.outputTokens ?? 0,
      ...(s.isArchived ? { isArchived: true } : {}),
    })
  }
  return out
}

/** The Usage section's numbers for a project (by id or slug), or null when it is unknown. */
export async function getProjectUsageSummary(
  sessions: Iterable<ManagedSession>,
  workspace: { id: string; rootPath: string },
  projectIdOrSlug: string,
): Promise<ProjectUsageSummary | null> {
  const { loadProject, loadProjectById, getProjectPath, readProjectUsageRecords, summarizeProjectUsage } =
    await import('@nexgile/shared/projects')
  const project = loadProjectById(workspace.rootPath, projectIdOrSlug) ?? loadProject(workspace.rootPath, projectIdOrSlug)
  if (!project) return null
  return summarizeProjectUsage({
    sessions: projectUsageSessions(sessions, workspace.id, project.config.id),
    records: readProjectUsageRecords(getProjectPath(workspace.rootPath, project.config.slug)),
    limitUsd: project.config.costLimitUsd,
  })
}

/**
 * Why no new turn or scheduled run may start in this project now, or null when it may:
 * the project's spend reaches its cost limit. Unknown projects and projects without a
 * limit never refuse.
 */
export async function costLimitRefusal(
  sessions: Iterable<ManagedSession>,
  workspace: { id: string; rootPath: string },
  projectId: string | undefined,
): Promise<string | null> {
  if (!projectId) return null
  const { loadProjectById, getProjectPath, readProjectUsageRecords, projectSpentUsd, isCostLimitReached, formatUsd, costLimitRefusal: english } =
    await import('@nexgile/shared/projects')
  const project = loadProjectById(workspace.rootPath, projectId)
  const limit = project?.config.costLimitUsd
  if (!project || typeof limit !== 'number') return null
  // The same amount the Usage section shows: a deleted chat or a thread that moved out still counts (the ledger)
  const records = readProjectUsageRecords(getProjectPath(workspace.rootPath, project.config.slug))
  const spent = projectSpentUsd(projectUsageSessions(sessions, workspace.id, projectId), records)
  if (!isCostLimitReached(spent, limit)) return null
  return translated('projectUsage.refused', english(project.config.name, spent, limit), {
    name: project.config.name,
    limit: formatUsd(limit),
    spent: formatUsd(spent),
  })
}

/**
 * A server-side string in the app's language, or `english` while the main process has no
 * translations (headless, early start, tests).
 */
export function translated(key: string, english: string, values: Record<string, string> = {}): string {
  if (!i18n.isInitialized) return english
  const text = i18n.t(key, { ...values, defaultValue: english })
  return typeof text === 'string' && text && text !== key ? text : english
}

/**
 * Write one finished turn to the project's ledger. `before` is the session's cost and output
 * tokens before the turn was added, so a backend that reports running totals is counted once.
 */
export async function recordProjectTurnUsage(
  managed: ManagedSession,
  before: { costUsd: number; outputTokens: number },
  usage: AgentEventUsage,
): Promise<void> {
  if (!managed.projectId || !managed.tokenUsage) return
  const costUsd = Math.max(0, managed.tokenUsage.costUsd - before.costUsd)
  const outputTokens = Math.max(0, managed.tokenUsage.outputTokens - before.outputTokens)
  if (costUsd === 0 && outputTokens === 0 && !usage.inputTokens) return
  const { loadProjectById, getProjectPath, appendProjectUsageRecord } = await import('@nexgile/shared/projects')
  const project = loadProjectById(managed.workspace.rootPath, managed.projectId)
  if (!project) return
  // The model the turn went to: Auto model records its pick on the user message.
  const lastUser = [...managed.messages].reverse().find(m => m.role === 'user')
  const model = lastUser?.modelRoute?.model ?? managed.model
  appendProjectUsageRecord(getProjectPath(managed.workspace.rootPath, project.config.slug), {
    ts: Date.now(),
    sessionId: managed.id,
    ...(managed.name ? { sessionName: managed.name } : {}),
    ...(model ? { model } : {}),
    costUsd,
    inputTokens: usage.inputTokens ?? 0,
    outputTokens,
  })
}
