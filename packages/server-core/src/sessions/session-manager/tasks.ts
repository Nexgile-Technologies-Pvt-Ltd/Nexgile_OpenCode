/**
 * Task sessions: task context, task labels, project/kanban fields and orchestrator binding.
 *
 * Part of SessionManager, split out of SessionManager.ts (issue #90). Functions that take
 * `this: SessionManager` are the bodies of SessionManager methods; the class delegates to them.
 */

import { createHash } from 'node:crypto'
import type { PermissionMode } from '@nexgile/shared/agent'
import { buildTaskSessionContext, loadTaskSpec, taskSubtasks, taskYamlPath, type TaskSpec } from '@nexgile/shared/tasks'
import type { SessionTaskInfo } from '@nexgile/session-tools-core'
import { loadLabelConfig } from '@nexgile/shared/labels/storage'
import { extractLabelId, findTaskItemLabelId } from '@nexgile/shared/labels'
import { ensureTaskItemLabel } from '@nexgile/shared/labels/crud'
import { sessionLog } from './runtime'
import { type ManagedSession, resolveSupportsBranching } from './managed-session'
import type { SessionManager } from '../SessionManager'

/**
 * The task context a task's own session sends with this turn: its spec from task.yaml, once and
 * again whenever the spec changes (`taskContextFingerprint`). The session has no messages until a
 * run's verification, so without it "do the task" reached an agent that had never seen the goal.
 * Subtask sessions get their prompt as their first message instead. An auth retry re-sends what
 * the rejected attempt carried. `null` = nothing to send.
 */
export function takeTaskSessionContext(this: SessionManager, managed: ManagedSession, authRetry?: boolean): string | null {
  if (authRetry) return managed.turnTaskContext ?? null
  managed.turnTaskContext = null
  if (!managed.taskSlug || managed.parentSessionId) return null
  const workspaceRoot = managed.workspace.rootPath
  let spec: TaskSpec | undefined
  try {
    spec = loadTaskSpec(workspaceRoot, managed.taskSlug)?.spec
  } catch (e) {
    sessionLog.warn(`[task-context] Could not read task "${managed.taskSlug}" for session ${managed.id}:`, e)
  }
  if (!spec) return null
  const context = buildTaskSessionContext(spec, taskYamlPath(workspaceRoot, managed.taskSlug))
  const fingerprint = createHash('sha256').update(context).digest('hex').slice(0, 16)
  if (managed.taskContextFingerprint === fingerprint) return null
  managed.taskContextFingerprint = fingerprint
  managed.turnTaskContext = context
  this.persistSession(managed)
  sessionLog.info(`[task-context] Sending task "${managed.taskSlug}" with this turn of session ${managed.id}`)
  return context
}

/**
 * What `get_session_info` reports about a session's task: the spec's path, the subtask (DAG
 * node) the session runs, and the task's content so another session can work on a backlog item.
 */
export function taskInfoForSession(this: SessionManager, session: ManagedSession): SessionTaskInfo | undefined {
  const slug = session.taskSlug
  if (!slug) return undefined
  const workspaceRoot = session.workspace.rootPath
  let spec: TaskSpec | undefined
  try {
    spec = loadTaskSpec(workspaceRoot, slug)?.spec
  } catch (e) {
    sessionLog.warn(`[task-context] Could not read task "${slug}" for session ${session.id}:`, e)
  }
  return {
    slug,
    specPath: taskYamlPath(workspaceRoot, slug),
    ...(session.parentSessionId && session.taskNodeId ? { nodeId: session.taskNodeId } : {}),
    ...(spec
      ? {
          title: spec.title,
          goal: spec.goal,
          ...(spec.acceptance_criteria ? { acceptanceCriteria: spec.acceptance_criteria } : {}),
          subtasks: taskSubtasks(spec),
        }
      : {}),
  }
}

/**
 * Apply the reserved Task labeling to a session. Every task gets its own ITEM label —
 * a child of the root "Task" label named `TASK-<slug>-<N>` (plain boolean, no value) —
 * and the task's whole family carries that same item label, so one label filters one
 * task. Top-level sessions mint a fresh item label from their name; a session with
 * `parentSessionId` inherits the parent's item label — and a parent that lacks one (a
 * plain chat gaining its first subtask) is labeled in the same pass, so "becoming a
 * task" holds by construction. Idempotent: a session already carrying an item label
 * keeps it. Returns the resolved ITEM label id — slugs can collide-shift, so callers
 * MUST use it rather than deriving ids themselves.
 */
export async function applyTaskLabel(
  this: SessionManager,
  sessionId: string,
  opts?: { parentSessionId?: string },
): Promise<{ labelId: string } | undefined> {
  const managed = this.sessions.get(sessionId)
  if (!managed) return undefined
  const rootPath = managed.workspace.rootPath

  const itemOf = (labels: string[] | undefined): string | undefined =>
    findTaskItemLabelId(labels, loadLabelConfig(rootPath).labels)
  const withItemEntry = (labels: string[] | undefined, itemId: string): string[] => [
    ...(labels ?? []).filter(entry => extractLabelId(entry) !== itemId),
    itemId,
  ]

  const existing = itemOf(managed.labels)
  if (existing) return { labelId: existing }

  let itemId: string
  const parent = opts?.parentSessionId ? this.sessions.get(opts.parentSessionId) : undefined
  if (parent) {
    const parentItem = itemOf(parent.labels)
    if (parentItem) {
      itemId = parentItem
    } else {
      itemId = ensureTaskItemLabel(rootPath, parent.name || 'task').itemId
      await this.setSessionLabels(parent.id, withItemEntry(parent.labels, itemId))
    }
  } else {
    itemId = ensureTaskItemLabel(rootPath, managed.name || 'task').itemId
  }

  await this.setSessionLabels(sessionId, withItemEntry(managed.labels, itemId))
  return { labelId: itemId }
}

/**
 * Bind or unbind a session to/from a workspace project.
 * Pass `null` to unbind. The session's working directory is NOT changed retroactively —
 * the project binding is only used as a default for newly created sessions.
 */
export async function setSessionProjectId(this: SessionManager, sessionId: string, projectId: string | null): Promise<void> {
  const managed = this.sessions.get(sessionId)
  if (managed) {
    managed.projectId = projectId ?? undefined
    this.setMetadataWriteGuard(managed)

    this.sendEvent({
      type: 'project_id_changed',
      sessionId: managed.id,
      projectId: managed.projectId ?? null,
    }, managed.workspace.id)

    this.persistSession(managed)
    await this.flushSession(managed.id)
    const watcher = this.configWatchers.get(managed.workspace.rootPath)
    watcher?.notifyFileChange(`sessions/${sessionId}/session.jsonl`)
  }
}

/**
 * Set the kanban board column for a session ('todo' | 'in-progress' | 'done').
 * Pass `null` to clear (board falls back to the default column). Independent of sessionStatus.
 */
export async function setKanbanColumn(this: SessionManager, sessionId: string, column: string | null): Promise<void> {
  const managed = this.sessions.get(sessionId)
  if (managed) {
    managed.kanbanColumn = column ?? undefined
    this.setMetadataWriteGuard(managed)

    this.persistSession(managed)
    await this.flushSession(managed.id)
    // Self-writes don't re-emit through the file watcher (kanbanColumn isn't in the header
    // signature), so push a live metadata event for the board to consume.
    this.sendEvent({ type: 'session_metadata_changed', sessionId, changes: { kanbanColumn: column ?? undefined } }, managed.workspace.id)
    const watcher = this.configWatchers.get(managed.workspace.rootPath)
    watcher?.notifyFileChange(`sessions/${sessionId}/session.jsonl`)
  }
}

/**
 * Record the total DAG node count on a Conductor orchestrator session. The board uses this as a
 * stable progress denominator so it doesn't grow as child sessions are spawned lazily at dispatch.
 */
export async function setTaskNodeCount(this: SessionManager, sessionId: string, count: number): Promise<void> {
  const managed = this.sessions.get(sessionId)
  if (managed) {
    managed.taskNodeCount = count
    this.setMetadataWriteGuard(managed)

    this.persistSession(managed)
    await this.flushSession(managed.id)
    // Self-writes don't re-emit through the file watcher (taskNodeCount isn't in the header
    // signature), so push a live metadata event so the progress denominator updates immediately.
    this.sendEvent({ type: 'session_metadata_changed', sessionId, changes: { taskNodeCount: count } }, managed.workspace.id)
    const watcher = this.configWatchers.get(managed.workspace.rootPath)
    watcher?.notifyFileChange(`sessions/${sessionId}/session.jsonl`)
  }
}

/**
 * Promote a hidden generate-time orchestrator (`taskDraft`) into the real, board-visible
 * orchestrator for `taskSlug`. This is the single narrow path that lets "Generate → Create & Run"
 * reuse the draft session instead of minting a second top-level tile (#bug1).
 *
 * Returns `true` on success (including an idempotent re-adopt of the same slug). Returns `false`
 * — leaving the session untouched — when the session is missing, isn't a draft, or is already
 * bound to a *different* slug. Callers fall back to `createSession` on `false`.
 *
 * Deliberately does NOT touch tools/sources/capabilities: the orchestrator keeps everything it
 * was created with so it can still author/verify the run.
 */
export async function adoptGeneratedTaskOrchestrator(
  this: SessionManager,
  sessionId: string,
  taskSlug: string,
  reconcile?: { name?: string; projectId?: string; workingDirectory?: string; model?: string; llmConnection?: string; permissionMode?: PermissionMode },
): Promise<boolean> {
  const managed = this.sessions.get(sessionId)
  if (!managed) {
    sessionLog.warn('adoptGeneratedTaskOrchestrator: session not found', { sessionId, taskSlug })
    return false
  }
  // Idempotency: already bound to this slug → no-op success. Bound to a different slug → refuse,
  // so a stale draft ref can't hijack an unrelated orchestrator.
  if (managed.taskSlug) {
    if (managed.taskSlug === taskSlug) return true
    sessionLog.warn('adoptGeneratedTaskOrchestrator: slug mismatch, refusing to rebind', {
      sessionId, existing: managed.taskSlug, requested: taskSlug,
    })
    return false
  }
  // Only hidden generate-time drafts are eligible. A non-draft session without a slug isn't a
  // generate orchestrator and must not be silently captured.
  if (!managed.taskDraft) {
    sessionLog.warn('adoptGeneratedTaskOrchestrator: session is not a task draft', { sessionId, taskSlug })
    return false
  }

  // What actually changes — so we fire canonical live-updates (agent + caches + per-field events)
  // only when needed. With generate now seeding model/connection/mode, these are usually all false.
  const modelChanged = Boolean(reconcile?.model && reconcile.model !== managed.model)
  const connectionChanged = Boolean(
    reconcile?.llmConnection && !managed.connectionLocked && reconcile.llmConnection !== managed.llmConnection,
  )
  const cwdChanged = Boolean(reconcile?.workingDirectory && reconcile.workingDirectory !== managed.workingDirectory)
  const modeChanged = Boolean(reconcile?.permissionMode && reconcile.permissionMode !== managed.permissionMode)

  // Promote task metadata (no canonical mutator for these). Connection is set directly because
  // setSessionConnection() refuses a session that has already sent messages (a generate draft has);
  // the connection_changed event below keeps the renderer in sync.
  managed.taskSlug = taskSlug
  managed.taskDraft = false
  if (reconcile?.projectId !== undefined) managed.projectId = reconcile.projectId
  if (connectionChanged) managed.llmConnection = reconcile!.llmConnection
  const renamed = Boolean(reconcile?.name && reconcile.name !== managed.name)
  if (renamed) managed.name = reconcile!.name!

  // Route model / cwd / permission mode through the canonical mutators so the LIVE agent, caches,
  // and per-field events stay consistent — not just the on-disk metadata (the split-brain the
  // follow-up review flagged). Each targets only the changed field; persist below captures the mode.
  if (modelChanged) await this.updateSessionModel(sessionId, managed.workspace.id, reconcile!.model!)
  if (cwdChanged) this.updateWorkingDirectory(sessionId, reconcile!.workingDirectory!)
  if (modeChanged) this.setSessionPermissionMode(sessionId, reconcile!.permissionMode!)

  this.setMetadataWriteGuard(managed)
  this.persistSession(managed)
  await this.flushSession(managed.id)

  // One-shot board promotion: clearing taskDraft (sent as `false`, never `undefined` — undefined
  // is dropped over the JSON wire) reveals the already-announced tile; taskSlug/projectId
  // reconcile its metadata. `false` is falsy for the board's `if (meta.taskDraft)` skip.
  const changes: { taskDraft: boolean; taskSlug: string; projectId?: string } = { taskDraft: false, taskSlug }
  if (reconcile?.projectId !== undefined) changes.projectId = reconcile.projectId
  this.sendEvent({ type: 'session_metadata_changed', sessionId, changes }, managed.workspace.id)
  if (renamed) {
    this.sendEvent({ type: 'name_changed', sessionId, name: managed.name }, managed.workspace.id)
  }
  if (connectionChanged) {
    this.sendEvent({
      type: 'connection_changed',
      sessionId,
      connectionSlug: managed.llmConnection!,
      supportsBranching: resolveSupportsBranching(managed),
    }, managed.workspace.id)
  }
  const watcher = this.configWatchers.get(managed.workspace.rootPath)
  watcher?.notifyFileChange(`sessions/${sessionId}/session.jsonl`)
  sessionLog.info('adoptGeneratedTaskOrchestrator: promoted draft', { sessionId, taskSlug, renamed, modelChanged, connectionChanged, cwdChanged, modeChanged })
  return true
}

/**
 * User-initiated bind of an *existing, visible* session (e.g. a quick-add tile) to a task slug.
 *
 * This is distinct from {@link adoptGeneratedTaskOrchestrator}, which is the narrow draft-only
 * promotion path. A quick-add tile is a normal non-draft session with no `taskSlug`; the draft
 * guard there correctly refuses it, so the editor's "save this spec onto this tile" flow needs
 * its own path. The guard in the adopt method stays untouched.
 *
 * Returns `true` on success (including an idempotent re-bind of the same slug). Returns `false`
 * — leaving the session untouched — when the session is missing, is a sub-session, or is already
 * bound to a *different* slug. Callers MUST treat `false` as a hard error and must NOT fall back
 * to creating a fresh orchestrator (that would mint a duplicate tile).
 *
 * Unlike adopt, this reconciles `llmConnection` too (a fresh create sets it; adopt skips it) so
 * the bound tile doesn't render a stale backend.
 */
export async function bindExistingSessionToTask(
  this: SessionManager,
  sessionId: string,
  taskSlug: string,
  reconcile?: { name?: string; projectId?: string; workingDirectory?: string; model?: string; llmConnection?: string; permissionMode?: PermissionMode },
): Promise<boolean> {
  const managed = this.sessions.get(sessionId)
  if (!managed) {
    sessionLog.warn('bindExistingSessionToTask: session not found', { sessionId, taskSlug })
    return false
  }
  // Tasks are one level deep, so a sub-session can't orchestrate. Checked before the slug: the
  // Conductor's children carry their task's slug, which the idempotent re-bind would accept.
  if (managed.parentSessionId) {
    sessionLog.warn('bindExistingSessionToTask: refusing a sub-session', {
      sessionId, taskSlug, parentSessionId: managed.parentSessionId,
    })
    return false
  }
  if (managed.taskSlug) {
    if (managed.taskSlug === taskSlug) return true
    sessionLog.warn('bindExistingSessionToTask: slug mismatch, refusing to rebind', {
      sessionId, existing: managed.taskSlug, requested: taskSlug,
    })
    return false
  }

  // What actually changes — so we fire canonical live-updates (agent + caches + per-field events)
  // only when needed. A quick-add tile is already live, so these keep its running agent in step.
  const modelChanged = Boolean(reconcile?.model && reconcile.model !== managed.model)
  const connectionChanged = Boolean(
    reconcile?.llmConnection && !managed.connectionLocked && reconcile.llmConnection !== managed.llmConnection,
  )
  const cwdChanged = Boolean(reconcile?.workingDirectory && reconcile.workingDirectory !== managed.workingDirectory)
  const modeChanged = Boolean(reconcile?.permissionMode && reconcile.permissionMode !== managed.permissionMode)

  // Promote task metadata (no canonical mutator for these). Connection is set directly because
  // setSessionConnection() refuses a session that has already sent messages (a quick-add tile has);
  // the connection_changed event below keeps the renderer in sync.
  managed.taskSlug = taskSlug
  managed.taskDraft = false
  if (reconcile?.projectId !== undefined) managed.projectId = reconcile.projectId
  if (connectionChanged) managed.llmConnection = reconcile!.llmConnection
  const renamed = Boolean(reconcile?.name && reconcile.name !== managed.name)
  if (renamed) managed.name = reconcile!.name!

  // Route model / cwd / permission mode through the canonical mutators so the LIVE agent, caches,
  // and per-field events stay consistent — not just the on-disk metadata (the split-brain the
  // follow-up review flagged). updateSessionModel emits session_model_changed itself.
  if (modelChanged) await this.updateSessionModel(sessionId, managed.workspace.id, reconcile!.model!)
  if (cwdChanged) this.updateWorkingDirectory(sessionId, reconcile!.workingDirectory!)
  if (modeChanged) this.setSessionPermissionMode(sessionId, reconcile!.permissionMode!)

  this.setMetadataWriteGuard(managed)
  this.persistSession(managed)
  await this.flushSession(managed.id)

  const changes: { taskDraft: boolean; taskSlug: string; projectId?: string } = { taskDraft: false, taskSlug }
  if (reconcile?.projectId !== undefined) changes.projectId = reconcile.projectId
  this.sendEvent({ type: 'session_metadata_changed', sessionId, changes }, managed.workspace.id)
  if (renamed) {
    this.sendEvent({ type: 'name_changed', sessionId, name: managed.name }, managed.workspace.id)
  }
  if (connectionChanged) {
    this.sendEvent({
      type: 'connection_changed',
      sessionId,
      connectionSlug: managed.llmConnection!,
      supportsBranching: resolveSupportsBranching(managed),
    }, managed.workspace.id)
  }
  const watcher = this.configWatchers.get(managed.workspace.rootPath)
  watcher?.notifyFileChange(`sessions/${sessionId}/session.jsonl`)
  sessionLog.info('bindExistingSessionToTask: bound existing session', { sessionId, taskSlug, renamed, modelChanged, connectionChanged, cwdChanged, modeChanged })
  return true
}
