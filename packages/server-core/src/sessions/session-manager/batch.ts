/**
 * `/batch` (MSH-09), as Claude Code's /batch. The command itself is a built-in prompt command: the
 * chat's agent researches, plans and gets the plan approved (`@nexgile/shared/slash-commands/batch`).
 * This is the server side of its `batch_start_workers` tool: one worker session per unit, each in its
 * own git worktree on its own branch (in the app's folder, as threads keep theirs), all at once, and
 * a `<batch_worker_report>` to the chat as each worker finishes, so its agent keeps the status table.
 */

import { join } from 'path'
import { isFolderTrusted } from '@nexgile/shared/config'
import { resolveConfigDir } from '@nexgile/shared/config/paths'
import { clampPermissionMode, getPermissionMode } from '@nexgile/shared/agent'
import {
  BATCH_MAX_UNITS,
  batchBranchName,
  batchUnitStatusAfter,
  batchWorkerReportMessage,
  buildBatchWorkerPrompt,
  isGitHubRemote,
  type BatchPublish,
  type BatchUnit,
  type BatchUnitStatus,
  type BatchWorkerEnd,
} from '@nexgile/shared/slash-commands/batch'
import type { BatchStartWorkersToolResult } from '@nexgile/session-tools-core'
import { checkGitHubCli } from '../../threads/github-cli-check'
import { createWorktree } from '../../services/coding-repos/worktree'
import { runGit } from '../../services/git'
import { findGitRoot } from '../../services/project-folder-check'
import { spawnedSessionOptions } from '../spawn-options'
import { deliverToParent } from './delegation'
import { isAttendedSession, type ManagedSession } from './managed-session'
import { sessionLog } from './runtime'
import { worksForOf } from './turn-persons'
import type { SessionManager } from '../SessionManager'
import type { SessionCompletionEvent } from './turn-helpers'

/**
 * Why `/batch` cannot start workers from this folder, or null. Each worker gets its own git
 * worktree, so the folder must be in a git repository, and trusted: a worker runs commands on its
 * own, and in a folder that is not trusted it would stop at prompts no one sees.
 */
export function batchFolderProblem(workingDirectory: string | undefined, trusted: (folder: string) => boolean = isFolderTrusted): string | null {
  if (!workingDirectory) return 'This chat has no project folder: choose a git repository first'
  if (!findGitRoot(workingDirectory)) return `/batch needs a git repository: ${workingDirectory} is not in one, so there is nowhere to make a worktree for each worker. Run \`git init\` there, or choose a repository as the project folder.`
  if (!trusted(workingDirectory)) return `/batch runs commands in a copy of ${workingDirectory} for each worker, so the folder must be trusted first: trust it from the banner above the message box, or in Settings > Permissions.`
  return null
}

/**
 * How the workers in this repository publish their work: a draft PR when origin is on GitHub and
 * `gh` is signed in, a pushed branch for another origin (or `gh` not ready), a commit on the branch
 * without origin. Decided here, so no worker tries a pull request that cannot work.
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

/** Where /batch puts its workers' worktrees: the app's own folder, as threads do (always trusted, nothing left beside the repository). */
export function batchWorktreesFolder(): string {
  return join(resolveConfigDir(), 'worktrees')
}

/** Whether the repository has the branch. */
function branchExists(repoDir: string, name: string): Promise<boolean> {
  return runGit(repoDir, ['rev-parse', '--verify', '--quiet', `refs/heads/${name}`]).then(found => !!found)
}

/**
 * The unit's branch, or `-2`, `-3`… when it is taken: a /batch run again picks the same names, and
 * `git worktree add -b` refuses a branch that exists (an earlier run's work is never touched).
 */
export async function freeBatchBranch(
  repoDir: string,
  branch: string,
  taken: (name: string) => Promise<boolean> = name => branchExists(repoDir, name),
): Promise<string> {
  let candidate = branch
  for (let n = 2; await taken(candidate); n++) candidate = `${branch}-${n}`
  return candidate
}

/** A worker this window started, until it reports. */
interface BatchWorker {
  parentId: string
  index: number
  total: number
  title: string
  branch: string
  /** Every unit of its batch, as the chat's table should show them (shared by the batch's workers) */
  units: BatchUnitStatus[]
}

const batchWorkers = new Map<string, BatchWorker>()

/** How long after a worker's turn ends it is looked at again (a queued message may start another turn). */
const SETTLE_MS = 300

type BatchHost = Pick<SessionManager, 'createSession' | 'sendMessage' | 'onSessionComplete' | 'sessions'>

const reportingHosts = new WeakSet<BatchHost>()

/** Report each worker's end to its chat, once: listen to `manager`'s turn completions. */
function installBatchReports(manager: BatchHost): void {
  if (reportingHosts.has(manager)) return
  reportingHosts.add(manager)
  manager.onSessionComplete((evt: SessionCompletionEvent) => {
    if (!batchWorkers.has(evt.sessionId)) return
    // It waits for money and goes on by itself (CTL-1)
    if (evt.goesOn) return
    // Background agents it started wake it for another turn: its work is not finished yet
    if (evt.reason === 'complete' && (evt.backgroundWorkRunning ?? 0) > 0) return
    setTimeout(() => {
      const worker = batchWorkers.get(evt.sessionId)
      if (!worker) return
      const session = manager.sessions.get(evt.sessionId)
      if (session && (session.isProcessing || session.messageQueue.length > 0)) return
      sessionLog.info(`[batch] Worker ${worker.index}/${worker.total} (${evt.sessionId}) of ${worker.parentId} ended: ${evt.reason}`)
      reportWorker(manager, evt.sessionId, evt.reason, evt.finalText)
    }, SETTLE_MS)
  })
}

/** Tell the worker's chat it ended, with every unit's row as it now stands; once per worker. */
function reportWorker(manager: Pick<BatchHost, 'sessions' | 'sendMessage'>, sessionId: string, end: BatchWorkerEnd, finalText: string | undefined): void {
  const worker = batchWorkers.get(sessionId)
  if (!worker) return
  batchWorkers.delete(sessionId)
  const row = worker.units.findIndex(unit => unit.index === worker.index)
  if (row >= 0) worker.units[row] = batchUnitStatusAfter(worker.units[row]!, end, finalText)
  deliverToParent(manager, worker.parentId, batchWorkerReportMessage({ ...worker, sessionId, end, finalText, units: worker.units }), false)
}

/** The workers of a chat that have not reported yet. */
export function pendingBatchWorkersOf(parentId: string): string[] {
  return [...batchWorkers].filter(([, worker]) => worker.parentId === parentId).map(([id]) => id)
}

const PUBLISH_LINES: Record<BatchPublish['kind'], string> = {
  'pull-request': 'Each worker pushes its branch and opens a draft pull request.',
  push: 'Each worker pushes its branch; no pull requests (this repository cannot take one from here).',
  commit: 'This repository has no remote: each worker commits on its branch, with no push or pull request.',
}

/**
 * `batch_start_workers`: a worktree, a branch and a session for each unit, every worker started at
 * once with its brief and the worker steps. A unit that cannot start is listed with its error; the
 * others still start.
 */
export async function startBatchWorkers(
  manager: BatchHost,
  parent: ManagedSession,
  units: readonly BatchUnit[],
  { trusted = isFolderTrusted }: { trusted?: (folder: string) => boolean } = {},
): Promise<BatchStartWorkersToolResult> {
  const problem = batchFolderProblem(parent.workingDirectory, trusted)
  if (problem || !parent.workingDirectory) return { ok: false, error: problem ?? 'This chat has no project folder' }
  if (units.length === 0) return { ok: false, error: 'No units were given.' }
  if (units.length > BATCH_MAX_UNITS) {
    return { ok: false, error: `A /batch starts at most ${BATCH_MAX_UNITS} workers; this plan has ${units.length}. Merge some units and call batch_start_workers again. No worker was started.` }
  }
  installBatchReports(manager)

  const repoDir = parent.workingDirectory
  const publish = await batchPublishFor(repoDir)
  const total = units.length
  const claimed = new Set<string>()
  // The rows of this batch's table: a unit that cannot start is failed from the outset
  const rows: BatchUnitStatus[] = []
  const started: Array<{ unit: number; title: string; branch: string; worktree: string; sessionId: string }> = []
  const failed: Array<{ unit: number; title: string; error: string }> = []

  for (const [i, unit] of units.entries()) {
    const index = i + 1
    try {
      const wanted = batchBranchName(unit.branch?.trim() || unit.title, i)
      // Two units asking for one name get two branches too
      const branch = await freeBatchBranch(repoDir, wanted, async name => claimed.has(name) || branchExists(repoDir, name))
      claimed.add(branch)
      const worktree = await createWorktree({ gitDir: repoDir, branch }, { cloneRoot: null, parent: batchWorktreesFolder(), namePrefix: 'batch-' })
      const session = await manager.createSession(parent.workspace.id, {
        // A chat of its own, listed under this one, in its connection, model and effort
        ...spawnedSessionOptions({ name: unit.title, workingDirectory: worktree.path }, parent),
        codingMode: true,
        // This chat's level at most: an Ask chat's workers ask for their own edits too
        permissionMode: clampPermissionMode(undefined, getPermissionMode(parent.id)),
        unattended: !isAttendedSession(parent) || undefined,
      }, { worksFor: worksForOf(parent) })
      rows.push({ index, title: unit.title, branch: worktree.branch, state: 'running' })
      batchWorkers.set(session.id, { parentId: parent.id, index, total, title: unit.title, branch: worktree.branch, units: rows })
      started.push({ unit: index, title: unit.title, branch: worktree.branch, worktree: worktree.path, sessionId: session.id })
      const prompt = buildBatchWorkerPrompt(unit, { index, total, branch: worktree.branch, worktree: worktree.path, publish })
      void manager.sendMessage(session.id, prompt).catch(error => {
        sessionLog.warn(`[batch] Worker ${index} of ${parent.id} failed to start:`, error)
        reportWorker(manager, session.id, 'error', `It could not start: ${error instanceof Error ? error.message : String(error)}`)
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      failed.push({ unit: index, title: unit.title, error: message })
      rows.push({ index, title: unit.title, branch: '', state: 'failed', detail: message })
    }
  }
  sessionLog.info(`[batch] Session ${parent.id}: started ${started.length}, failed ${failed.length}, publish ${publish.kind}`)
  if (started.length === 0) {
    return { ok: false, error: `No worker started:\n${failed.map(f => `- Unit ${f.unit} (${f.title}): ${f.error}`).join('\n')}` }
  }
  return {
    ok: true,
    text: [
      `Started ${started.length} of ${total} workers, each in its own worktree. ${PUBLISH_LINES[publish.kind]}`,
      '',
      ...started.map(s => `- Unit ${s.unit}: ${s.title} — branch ${s.branch}, worktree ${s.worktree}, chat ${s.sessionId}`),
      ...(failed.length ? ['', 'Could not start:', ...failed.map(f => `- Unit ${f.unit}: ${f.title} — ${f.error}`)] : []),
      '',
      'Show the status table now (every started unit "running", any unit that could not start "failed" with its reason), then end your turn. Each worker\'s end reaches you as a <batch_worker_report> message.',
    ].join('\n'),
  }
}
