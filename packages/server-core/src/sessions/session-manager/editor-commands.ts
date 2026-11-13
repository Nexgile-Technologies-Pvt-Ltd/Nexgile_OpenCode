/**
 * Editor commands (MSH-09): the server side of `/btw`, `/context`, `/goal`, `/batch`, `/import`
 * and `/migrate-to-skills`. The composer catches them before send (they never reach the
 * session's queue or the agent as a prompt) and calls these through the `editorCommand` session
 * command.
 *
 * - `/btw`: see `./btw.ts` (side thread, streaming, Stop, limits, usage).
 * - `/context`: the context usage by category, estimated from the conversation since the last
 *   compaction and the backend's own count.
 * - `/goal`: the goal is saved as `goal.json` in the session folder; the agent's chat loop asks
 *   the judge at each completion through the handler made here (`createGoalHandler`).
 * - `/batch`: a planning call, then one session per approved task in its own worktree.
 * - `/import`, `/migrate-to-skills`: per-item plans; apply plans again and writes only the
 *   ticked items.
 *
 * Part of SessionManager. Functions that take `this: SessionManager` are the bodies of
 * SessionManager methods; the class delegates to them.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'fs'
import { join, resolve } from 'path'
import { isFolderTrusted } from '@nexgile/shared/config'
import { resolveConfigDir } from '@nexgile/shared/config/paths'
import { getSessionPath as getSessionStoragePath } from '@nexgile/shared/sessions'
import { resolveNexgileProjectRoot } from '@nexgile/shared/nexgile-project'
import type { EditorCommandRequest, EditorCommandResultMap, ContextUsageReport, BatchPlanProgress, BatchStartResult } from '@nexgile/shared/protocol'
import { goalConditionTooLong, goalOnResume, isLiveGoal, normalizeSessionGoal, newSessionGoal, serializeGoalConversation, type SessionGoal, type SessionGoalReport } from '@nexgile/shared/slash-commands/goal'
import { btwContextStart } from '@nexgile/shared/slash-commands/btw'
import * as btw from './btw'
import { listMcpPrompts } from './slash-command-files'
import { BATCH_PLANNER_SYSTEM_PROMPT, buildBatchPlannerPrompt, buildBatchTaskPrompt, isGitHubRemote, parseBatchPlan, type BatchPlan, type BatchPublish } from '@nexgile/shared/slash-commands/batch'
import { checkGitHubCli } from '../../threads/github-cli-check'
import { applyImportPlan, planImport, type ImportContext, type ImportPlan } from '@nexgile/shared/slash-commands/import-plan'
import type { ImportTool } from '@nexgile/shared/slash-commands'
import { applySkillMigration, planSkillMigration, type MigratePlan } from '@nexgile/shared/slash-commands/migrate-skills'
import type { SessionGoalHandler } from '@nexgile/shared/agent/goal-check'
import type { Message } from '@nexgile/core/types'
import { generateMessageId } from '@nexgile/shared/protocol'
import { createWorktree } from '../../services/coding-repos/worktree'
import { runGit } from '../../services/git'
import { findGitRoot } from '../../services/project-folder-check'
import { acquireSessionMiniAgent } from './mini-completion'
import { sessionLog } from './runtime'
import type { ManagedSession } from './managed-session'
import type { SessionManager } from '../SessionManager'

const GOAL_FILE = 'goal.json'

function requireSession(manager: SessionManager, sessionId: string): ManagedSession {
  const managed = manager.sessions.get(sessionId)
  if (!managed) throw new Error('Session not found')
  return managed
}

function projectRootOf(managed: ManagedSession): string {
  return resolveNexgileProjectRoot({ workspaceRootPath: managed.workspace.rootPath, workingDirectory: managed.workingDirectory })
}

// ---------------------------------------------------------------------------
// /goal
// ---------------------------------------------------------------------------

function goalPath(managed: ManagedSession): string {
  return join(getSessionStoragePath(managed.workspace.rootPath, managed.id), GOAL_FILE)
}

/** The session's tokens so far (in + out): the baseline a goal's spend is measured from. */
function sessionTokens(managed: ManagedSession): number {
  return (managed.tokenUsage?.inputTokens ?? 0) + (managed.tokenUsage?.outputTokens ?? 0)
}

/**
 * The session's goal (read from goal.json once, then kept on the session). The first read in this
 * run is a reopened session, so it is treated as Claude Code's resume: a goal still in force carries
 * over (active) with its counters, timer and token baseline reset; one achieved or failed does not
 * come back.
 */
export function readSessionGoal(managed: ManagedSession): SessionGoal | null {
  if (managed.goal !== undefined) return managed.goal
  let saved: SessionGoal | null = null
  try {
    const path = goalPath(managed)
    if (existsSync(path)) saved = normalizeSessionGoal(JSON.parse(readFileSync(path, 'utf-8')))
  } catch (error) {
    sessionLog.warn(`[goal] Could not read the goal of session ${managed.id}:`, error)
  }
  if (!saved) {
    managed.goal = null
    return null
  }
  const resumed = goalOnResume(saved, Date.now(), sessionTokens(managed))
  writeSessionGoal(managed, resumed)
  sessionLog.info(`[goal] Session ${managed.id}: ${resumed ? 'goal carried over (counters reset)' : `${saved.status} goal not carried over`}`)
  return resumed
}

function writeSessionGoal(managed: ManagedSession, goal: SessionGoal | null): void {
  managed.goal = goal
  const path = goalPath(managed)
  try {
    if (!goal) {
      rmSync(path, { force: true })
      return
    }
    mkdirSync(join(path, '..'), { recursive: true })
    writeFileSync(path, `${JSON.stringify(goal, null, 2)}\n`)
  } catch (error) {
    sessionLog.warn(`[goal] Could not save the goal of session ${managed.id}:`, error)
  }
}

/** Set (or replace) the session's goal. */
function setSessionGoal(managed: ManagedSession, condition: string): SessionGoal {
  const text = condition.trim()
  if (!text) throw new Error('Type the condition after /goal')
  const tooLong = goalConditionTooLong(text)
  if (tooLong) throw new Error(tooLong)
  const goal = newSessionGoal(text, Date.now(), sessionTokens(managed))
  writeSessionGoal(managed, goal)
  sessionLog.info(`[goal] Session ${managed.id}: goal set`)
  return goal
}

/** The chat line a set goal leaves (the agent's own `/goal` path says the same). */
export const GOAL_SET_NOTICE = 'Goal set: the agent works until it is met, and an independent model checks it each time the agent finishes.'

/**
 * `/goal` set from outside the chat: a thread started for a goal (its task began with /goal), or the
 * person's /goal in a thread's pane. Sets the goal and leaves its "Goal set" line in the chat, saved
 * and shown, as a typed /goal does.
 */
export function setSessionGoalFromOutside(this: SessionManager, sessionId: string, condition: string): void {
  const managed = requireSession(this, sessionId)
  setSessionGoal(managed, condition)
  const notice: Message = {
    id: generateMessageId(),
    role: 'info',
    content: GOAL_SET_NOTICE,
    timestamp: this.monotonic(),
    infoLevel: 'info',
  }
  managed.messages.push(notice)
  this.persistSession(managed)
  this.sendEvent({ type: 'info', sessionId, message: notice.content, level: 'info', timestamp: notice.timestamp, goalEvent: true }, managed.workspace.id)
}

/** What `/goal` alone shows: the goal with how long it has run and the tokens it has spent. */
export function sessionGoalReport(managed: ManagedSession, now = Date.now()): SessionGoalReport | null {
  const goal = readSessionGoal(managed)
  if (!goal) return null
  const spent = goal.tokensSpent ?? (goal.tokensAtStart !== undefined && isLiveGoal(goal) ? Math.max(0, sessionTokens(managed) - goal.tokensAtStart) : undefined)
  return { ...goal, elapsedMs: Math.max(0, (goal.endedAt ?? now) - goal.setAt), ...(spent !== undefined ? { tokensSpent: spent } : {}) }
}

/** What the agent's chat loop asks at each completion. */
export function createGoalHandler(managed: ManagedSession): SessionGoalHandler {
  return {
    getActiveCondition: () => {
      const goal = readSessionGoal(managed)
      return goal?.status === 'active' ? goal.condition : null
    },
    setGoal: condition => { setSessionGoal(managed, condition) },
    resumeIfPaused: () => {
      const goal = readSessionGoal(managed)
      if (goal?.status !== 'paused') return false
      writeSessionGoal(managed, { ...goal, status: 'active' })
      sessionLog.info(`[goal] Session ${managed.id}: paused goal resumed by the user's message`)
      return true
    },
    conversation: () => serializeGoalConversation(managed.messages),
    recordVerdict: (verdict, info) => {
      const goal = readSessionGoal(managed)
      if (!goal || goal.status !== 'active') return
      const now = Date.now()
      if (!verdict) {
        if (info.judge === 'cleared') writeSessionGoal(managed, null)
        else writeSessionGoal(managed, { ...goal, status: 'paused', checkedAt: now, ...(info.error ? { lastReason: info.error } : {}) })
        sessionLog.info(`[goal] Session ${managed.id}: not checked (${info.error ?? 'no answer'}), goal ${info.judge === 'cleared' ? 'cleared' : 'paused'}`)
        return
      }
      const next: SessionGoal = {
        ...goal,
        checkedAt: now,
        lastReason: verdict.reason,
        lastVerdict: verdict.verdict,
        evaluations: (goal.evaluations ?? 0) + 1,
      }
      if (verdict.verdict === 'not_met') {
        next.attempts = goal.attempts + 1
        if (info.stop) next.status = 'paused'
      } else {
        next.status = verdict.verdict
        next.endedAt = now
        if (goal.tokensAtStart !== undefined) next.tokensSpent = Math.max(0, sessionTokens(managed) - goal.tokensAtStart)
      }
      writeSessionGoal(managed, next)
      sessionLog.info(`[goal] Session ${managed.id}: ${verdict.verdict}${info.stop ? ` (${info.stop}, paused)` : ''}`)
    },
    turnFailed: (action, error) => {
      const goal = readSessionGoal(managed)
      if (!isLiveGoal(goal)) return
      if (action === 'cleared') writeSessionGoal(managed, null)
      else writeSessionGoal(managed, { ...goal, status: 'paused', lastReason: error })
      sessionLog.info(`[goal] Session ${managed.id}: the turn failed, goal ${action}`)
    },
  }
}

// ---------------------------------------------------------------------------
// /context
// ---------------------------------------------------------------------------

const CHARS_PER_TOKEN = 4
const IMAGE_TOKENS = 1_600

function tokensOf(text: string | undefined): number {
  return text ? Math.ceil(text.length / CHARS_PER_TOKEN) : 0
}

/** The context usage by category for `/context` (exported for tests). */
export function estimateContextUsage(
  messages: readonly Message[],
  snapshot: { usedTokens: number | null; limitTokens?: number } | undefined,
  model?: string,
): ContextUsageReport {
  const start = btwContextStart(messages)
  const counted = messages.slice(start).filter(m => !m.hidden && !m.isPending)
  let text = 0
  let toolCalls = 0
  let toolResults = 0
  let attachments = 0
  for (const message of counted) {
    if (message.role === 'user' || message.role === 'assistant' || message.role === 'plan') {
      text += tokensOf(message.content)
      for (const attachment of message.attachments ?? []) {
        attachments += attachment.type === 'image' || (attachment.mimeType ?? '').startsWith('image/')
          ? IMAGE_TOKENS
          : Math.ceil((attachment.size ?? 0) / CHARS_PER_TOKEN)
      }
    } else if (message.role === 'tool' && !message.parentToolUseId) {
      try { toolCalls += tokensOf(message.toolInput ? JSON.stringify(message.toolInput) : '') } catch { /* unserializable input */ }
      toolResults += tokensOf(message.toolResult)
    }
  }
  const conversation = text + toolCalls + toolResults + attachments
  const backendCount = snapshot?.usedTokens ?? null
  const used = backendCount !== null ? Math.max(backendCount, conversation) : null
  const categories: ContextUsageReport['categories'] = []
  // What the backend counts beyond the conversation: system prompt, tools, memory and steering
  if (backendCount !== null && backendCount > conversation) categories.push({ id: 'system', tokens: backendCount - conversation })
  categories.push({ id: 'messages', tokens: text })
  categories.push({ id: 'tool-calls', tokens: toolCalls })
  categories.push({ id: 'tool-results', tokens: toolResults })
  if (attachments > 0) categories.push({ id: 'attachments', tokens: attachments })
  if (snapshot?.limitTokens) categories.push({ id: 'free', tokens: Math.max(0, snapshot.limitTokens - (used ?? conversation)) })
  return {
    usedTokens: used ?? (conversation > 0 ? conversation : null),
    ...(snapshot?.limitTokens ? { limitTokens: snapshot.limitTokens } : {}),
    categories,
    messageCount: counted.length,
    compacted: start > 0,
    ...(model ? { model } : {}),
  }
}

// ---------------------------------------------------------------------------
// Model calls
// ---------------------------------------------------------------------------

async function querySessionModel(
  managed: ManagedSession,
  purpose: string,
  request: { prompt: string; systemPrompt: string; useSessionModel?: boolean },
): Promise<{ text: string; model?: string }> {
  const mini = await acquireSessionMiniAgent(managed, purpose)
  if (!mini) throw new Error('No model connection is set up for this session')
  try {
    const model = request.useSessionModel ? (managed.model ?? mini.agent.getModel?.()) : undefined
    const result = await mini.agent.queryLlm({
      prompt: request.prompt,
      systemPrompt: request.systemPrompt,
      ...(model ? { model } : {}),
    })
    return { text: result.text, ...(result.model ? { model: result.model } : {}) }
  } finally {
    mini.release()
  }
}

// ---------------------------------------------------------------------------
// /batch
// ---------------------------------------------------------------------------

function topLevelEntries(dir: string | undefined): string[] {
  if (!dir) return []
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter(entry => !entry.name.startsWith('.') && entry.name !== 'node_modules')
      .map(entry => (entry.isDirectory() ? `${entry.name}/` : entry.name))
      .sort()
  } catch {
    return []
  }
}

/**
 * Why `/batch` cannot run in this folder, or null. Each task gets its own git worktree, so the
 * session's folder must be in a git repository; say so before asking the model for a plan
 * (MSH-09-11), not after it.
 */
export function batchFolderProblem(workingDirectory: string | undefined, trusted: (folder: string) => boolean = isFolderTrusted): string | null {
  if (!workingDirectory) return 'The session has no project folder: choose a git repository first'
  if (!findGitRoot(workingDirectory)) return `/batch needs a git repository: ${workingDirectory} is not in one, so there is nowhere to make a worktree for each task. Run \`git init\` there, or choose a repository as the project folder.`
  // Each task runs commands in its own copy of the folder, on its own: in a folder that is not
  // trusted every command asks first, and the tasks would stop at prompts no one sees
  if (!trusted(workingDirectory)) return `/batch runs commands in a copy of ${workingDirectory} for each task, so the folder must be trusted first: trust it from the banner above the message box, or in Settings > Permissions.`
  return null
}

/**
 * Plans being made, by the id the card gave. The planning call can take longer than a request may
 * stay open (30 s on the client), and the card showed "Request timeout: sessions:command (30000ms)"
 * while the model was still planning, so `batchPlan` answers at once and the card asks again.
 */
const batchPlans = new Map<string, { sessionId: string; startedAt: number; progress: BatchPlanProgress }>()
/** A plan no card asked for in this time (the card was closed) is forgotten */
const BATCH_PLAN_KEEP_MS = 15 * 60_000

export function startBatchPlan(
  managed: Pick<ManagedSession, 'id' | 'workingDirectory'>,
  description: string,
  planId: string,
  plan: (description: string) => Promise<BatchPlan>,
  { now = Date.now(), trusted = isFolderTrusted }: { now?: number; trusted?: (folder: string) => boolean } = {},
): BatchPlanProgress {
  const text = description.trim()
  if (!text) throw new Error('Describe the change after /batch')
  const problem = batchFolderProblem(managed.workingDirectory, trusted)
  if (problem) throw new Error(problem)
  for (const [id, entry] of batchPlans) {
    if (now - entry.startedAt > BATCH_PLAN_KEEP_MS) batchPlans.delete(id)
  }
  const known = batchPlans.get(planId)
  if (known && known.sessionId === managed.id) return known.progress
  const entry: { sessionId: string; startedAt: number; progress: BatchPlanProgress } = { sessionId: managed.id, startedAt: now, progress: { status: 'planning' } }
  batchPlans.set(planId, entry)
  plan(text).then(
    result => { entry.progress = { status: 'ready', plan: result } },
    error => {
      entry.progress = { status: 'failed', error: error instanceof Error ? error.message : String(error) }
      sessionLog.warn(`[batch] Planning in ${managed.id} failed: ${entry.progress.error}`)
    },
  )
  return entry.progress
}

/** The plan's progress; a finished plan is handed out once. */
export function batchPlanResult(managed: Pick<ManagedSession, 'id'>, planId: string): BatchPlanProgress {
  const entry = batchPlans.get(planId)
  if (!entry || entry.sessionId !== managed.id) return { status: 'failed', error: 'This plan is no longer available: run /batch again' }
  if (entry.progress.status !== 'planning') batchPlans.delete(planId)
  return entry.progress
}

async function planBatch(managed: ManagedSession, description: string): Promise<BatchPlan> {
  const [answer, publish] = await Promise.all([
    querySessionModel(managed, 'batch-plan', {
      prompt: buildBatchPlannerPrompt(description, { workingDirectory: managed.workingDirectory, files: topLevelEntries(managed.workingDirectory) }),
      systemPrompt: BATCH_PLANNER_SYSTEM_PROMPT,
      useSessionModel: true,
    }),
    managed.workingDirectory ? batchPublishFor(managed.workingDirectory) : Promise.resolve(undefined),
  ])
  const plan = parseBatchPlan(description, answer.text)
  if (!plan) throw new Error('The model did not return a plan; try describing the change differently')
  return publish ? { ...plan, publish } : plan
}

/**
 * How the tasks of a batch in this repository publish their work: a draft PR when origin is on
 * GitHub and `gh` is signed in, a pushed branch for another origin (or `gh` not ready), a commit
 * on the branch without origin. Decided here, so no task tries a pull request that cannot work.
 */
export async function batchPublishFor(
  repoDir: string,
  { originUrl = dir => runGit(dir, ['remote', 'get-url', 'origin']), gh = dir => checkGitHubCli(dir) }: {
    originUrl?: (dir: string) => Promise<string | null>
    gh?: (dir: string) => Promise<{ ok: boolean; problem?: string }>
  } = {},
): Promise<BatchPublish> {
  const url = (await originUrl(repoDir))?.trim()
  if (!url) return { kind: 'commit' }
  if (!isGitHubRemote(url)) return { kind: 'push', reason: 'not-github' }
  const cli = await gh(repoDir)
  if (cli.ok) return { kind: 'pull-request' }
  return { kind: 'push', reason: cli.problem === 'gh-missing' ? 'gh-missing' : 'gh-signed-out' }
}

/** Where /batch puts its tasks' worktrees: the app's own folder, as threads do (always trusted, nothing left beside the repository). */
export function batchWorktreesFolder(): string {
  return join(resolveConfigDir(), 'worktrees')
}

/**
 * The task's branch, or `-2`, `-3`… when the repository has it already: a /batch run again plans the
 * same names, and `git worktree add -b` refuses a branch that exists (an earlier run's work is never touched).
 */
export async function freeBatchBranch(
  repoDir: string,
  branch: string,
  taken: (name: string) => Promise<boolean> = async name => !!(await runGit(repoDir, ['rev-parse', '--verify', '--quiet', `refs/heads/${name}`])),
): Promise<string> {
  let candidate = branch
  for (let n = 2; await taken(candidate); n++) candidate = `${branch}-${n}`
  return candidate
}

async function startBatch(this: SessionManager, managed: ManagedSession, plan: BatchPlan, taskIds: readonly string[]): Promise<BatchStartResult> {
  const result: BatchStartResult = { started: [], failed: [] }
  const problem = batchFolderProblem(managed.workingDirectory)
  if (problem || !managed.workingDirectory) throw new Error(problem ?? 'The session has no project folder')
  const wanted = new Set(taskIds)
  // Decided again from the repository: the plan came back from the card
  const publish = await batchPublishFor(managed.workingDirectory)
  for (const task of plan.tasks) {
    if (!wanted.has(task.id)) continue
    try {
      const branch = await freeBatchBranch(managed.workingDirectory, task.branch)
      const worktree = await createWorktree({ gitDir: managed.workingDirectory, branch }, { cloneRoot: null, parent: batchWorktreesFolder(), namePrefix: 'batch-' })
      const session = await this.createSession(managed.workspace.id, {
        name: task.title,
        workingDirectory: worktree.path,
        ...(managed.permissionMode ? { permissionMode: managed.permissionMode } : {}),
        ...(managed.llmConnection ? { llmConnection: managed.llmConnection } : {}),
        ...(managed.model ? { model: managed.model } : {}),
        codingMode: true,
      })
      result.started.push({ taskId: task.id, sessionId: session.id, worktree: worktree.path, branch: worktree.branch })
      void this.sendMessage(session.id, buildBatchTaskPrompt(plan, { ...task, branch: worktree.branch }, worktree.path, publish)).catch(error => {
        sessionLog.warn(`[batch] Task ${task.id} of session ${managed.id} failed to start:`, error)
      })
    } catch (error) {
      result.failed.push({ taskId: task.id, error: error instanceof Error ? error.message : String(error) })
    }
  }
  sessionLog.info(`[batch] Session ${managed.id}: started ${result.started.length}, failed ${result.failed.length}, publish ${publish.kind}`)
  return result
}

// ---------------------------------------------------------------------------
// Dispatch
// ---------------------------------------------------------------------------

/**
 * The /import plan. A folder's steering, skills and commands apply only once it is trusted, so a
 * plan for an untrusted folder says so: the copies would otherwise sit there unused, unexplained.
 */
export function importPlanFor(
  ctx: ImportContext,
  tools: ImportTool[],
  options: FolderNoteOptions = {},
): ImportPlan {
  const plan = planImport(ctx, tools)
  return ctx.user ? plan : { ...plan, ...folderPlanNotes(ctx.projectRoot, options) }
}

interface FolderNoteOptions {
  trusted?: (folder: string) => boolean
  /** The workspace's folder: a chat without a folder of its own (or a workspace default) reads it */
  workspaceRoot?: string
}

/**
 * What a plan for the chat's project folder says about that folder (`/import`, `/migrate-to-skills`):
 * that the chat has none (the app's workspace folder was read), or whether it is trusted (a
 * folder's steering, skills and commands apply only once it is).
 */
export function folderPlanNotes(projectRoot: string, { trusted = isFolderTrusted, workspaceRoot }: FolderNoteOptions = {}): { noProjectFolder: true } | { untrusted: boolean } {
  if (workspaceRoot && resolve(projectRoot) === resolve(workspaceRoot)) return { noProjectFolder: true }
  return { untrusted: !trusted(projectRoot) }
}

/** The /migrate-to-skills plan, saying when the chat has no folder or the folder is not trusted. */
export function migratePlanFor(projectRoot: string, request: { includeGlob: boolean; removeOriginals: boolean }, options: FolderNoteOptions = {}): MigratePlan {
  return { ...planSkillMigration(projectRoot, request), ...folderPlanNotes(projectRoot, options) }
}

function importContext(managed: ManagedSession, user = false): ImportContext {
  return { projectRoot: projectRootOf(managed), user }
}

export async function runEditorCommand<K extends EditorCommandRequest['kind']>(
  this: SessionManager,
  sessionId: string,
  request: Extract<EditorCommandRequest, { kind: K }>,
): Promise<EditorCommandResultMap[K]> {
  const managed = requireSession(this, sessionId)
  const req = request as EditorCommandRequest
  type R = EditorCommandResultMap[K]
  switch (req.kind) {
    case 'contextUsage': {
      if (!managed.messagesLoaded) await this.ensureMessagesLoaded(managed)
      const snapshot = managed.tokenUsage?.contextUsage
      return estimateContextUsage(managed.messages, snapshot
        ? { usedTokens: snapshot.usedTokens, ...(snapshot.limitTokens ? { limitTokens: snapshot.limitTokens } : {}) }
        : managed.tokenUsage?.contextWindow ? { usedTokens: managed.tokenUsage.contextTokens || null, limitTokens: managed.tokenUsage.contextWindow } : undefined,
      managed.model) as R
    }
    case 'btwAsk':
      // Replies at once; the answer comes as `btw_update` events (it can outlast a request)
      return btw.startBtw.call(this, managed, req.question, req.exchangeId) as R
    case 'btwStop':
      btw.stopBtw(managed.id, req.exchangeId)
      return null as R
    case 'btwHistory':
      return btw.btwHistory.call(this, managed) as R
    case 'btwClear':
      btw.clearBtw.call(this, managed)
      return null as R
    case 'sessionUsage':
      return btw.sessionUsage.call(this, managed) as R
    case 'goalGet':
      return sessionGoalReport(managed) as R
    case 'goalSet':
      setSessionGoal(managed, req.condition)
      return sessionGoalReport(managed) as R
    case 'goalClear':
      writeSessionGoal(managed, null)
      sessionLog.info(`[goal] Session ${managed.id}: goal cleared`)
      return null as R
    case 'batchPlan':
      // Answers at once; the card asks `batchPlanResult` until the plan is ready (it can outlast a request)
      return startBatchPlan(managed, req.description, req.planId, description => planBatch(managed, description)) as R
    case 'batchPlanResult':
      return batchPlanResult(managed, req.planId) as R
    case 'batchStart':
      return await startBatch.call(this, managed, req.plan, req.taskIds) as R
    case 'importPlan':
      return importPlanFor(importContext(managed, req.user === true), req.tools, { workspaceRoot: managed.workspace.rootPath }) as R
    case 'importApply': {
      const ctx = importContext(managed, req.user === true)
      const result = applyImportPlan(planImport(ctx, req.tools), req.itemIds, ctx)
      sessionLog.info(`[import] Session ${managed.id}: wrote ${result.written.length}, errors ${result.errors.length}`)
      return result as R
    }
    case 'migratePlan':
      return migratePlanFor(projectRootOf(managed), { includeGlob: req.includeGlob, removeOriginals: req.removeOriginals }, { workspaceRoot: managed.workspace.rootPath }) as R
    case 'mcpPrompts':
      return await listMcpPrompts(managed) as R
    case 'migrateApply': {
      const plan = planSkillMigration(projectRootOf(managed), { includeGlob: req.includeGlob, removeOriginals: req.removeOriginals })
      const result = applySkillMigration(plan, req.itemIds)
      sessionLog.info(`[migrate-to-skills] Session ${managed.id}: wrote ${result.written.length}, removed ${result.removed.length}, made manual ${result.madeManual.length}`)
      return result as R
    }
  }
}
