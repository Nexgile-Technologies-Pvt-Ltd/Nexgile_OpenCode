/**
 * Specs agent jobs on a project's agent runner (SAG-01 step 2). platform-api's `specs-agent` service (PLT-15's
 * `callRunner`, the only caller: the cloud table marks these channels `callers: 'platform'`) asks for one turn that
 * drafts or refines a document of a shared spec:
 *
 * - `specs:runAgentJob` (workspaceId, SpecAgentJobRequest) → `{ sessionId }` at once. The turn runs in a new
 *   hidden, unattended session in Explore mode (`permissionMode: 'safe'`: the agent reads, never writes), with no
 *   source enabled (`enabledSourceSlugs: []`, so neither the workspace's default sources nor a project's approved
 *   MCP servers join) and memory off (one person's job never writes project memory that other people's jobs read).
 *   The same job id again while its turn runs answers the same session (platform-api's queue delivers at least once).
 * - The session's cost is read every 2 seconds; at `maxCostUsd`, at `timeoutMs`, or on `specs:cancelAgentJob` the
 *   turn is stopped. A turn that ended above the cap between two reads also ends `cost_limit`.
 * - `specs:agentJobFinished` (workspaceId, SpecAgentJobResult) goes to the connection that asked, never to other
 *   clients: it carries the agent's raw answer, which platform-api parses and turns into suggestions. Then the session
 *   is deleted. Nothing here writes into the checkout.
 * - SAG-08: a request with `checkout` gets a detached checkout of that repository at that ref
 *   (`prepareAgentJobCheckout`: input checks before any `git`, then fetch and `git worktree add` in
 *   `<workspace root>/.agent-jobs/<jobId>`), which is the session's working folder; the answer and the result carry the
 *   commit, and after the turn (success, failure, cancel or timeout) the worktree and its temporary refs are removed
 *   before the result is pushed. A checkout that cannot be made answers `{ checkout: { error } }` with no session.
 *   With `diffBase`, the prompt's `{{DIFF_STAT}}` is replaced by the diff summary (SAG-06).
 *
 * Logs carry the job id, session id, outcome, duration and cost; never the prompt or the reply.
 */
import { existsSync, statSync } from 'fs'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import {
  checkSpecAgentJobRequest,
  SPEC_AGENT_DIFF_STAT_PLACEHOLDER,
  SPEC_AGENT_RAW_REPLY_MAX_CHARS,
  type SpecAgentJobError,
  type SpecAgentJobRequest,
  type SpecAgentJobResult,
  type SpecAgentJobStart,
} from '@nexgile/shared/specs'
import { pushTyped, type RpcServer } from '@nexgile/server-core/transport'
import {
  prepareAgentJobCheckout,
  removeAgentJobCheckout,
  spawnCodeIndexGit,
  type AgentJobCheckoutDeps,
  type CodeIndexGit,
  type PreparedAgentJobCheckout,
} from '../../services/code-index'
import type { HandlerDeps } from '../handler-deps'
import type { ISessionManager } from '../session-manager-interface'
import { waitForTurnReply } from './tasks'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.specs.RUN_AGENT_JOB,
  RPC_CHANNELS.specs.CANCEL_AGENT_JOB,
] as const

/** How often the running session's cost is read. */
export const AGENT_JOB_COST_POLL_MS = 2_000
/** Extra time `waitForTurnReply` gives a turn after `timeoutMs` (the job's own timer stops it first). */
const WAIT_GRACE_MS = 10_000

type AgentJobSessions = Pick<ISessionManager, 'createSession' | 'sendMessage' | 'cancelProcessing' | 'deleteSession' | 'getSessionSnapshot' | 'onSessionComplete' | 'onSessionActivity'>

export interface SpecAgentJobHandlerOptions {
  /** Cost read interval; tests pass a short one. */
  pollMs?: number
  now?: () => number
  /** SAG-08: replaces the spawned `git` of the checkouts (tests count its processes). */
  git?: CodeIndexGit
}

interface RunningJob {
  sessionId: string
  /** SAG-08: the commit of the job's checkout. */
  commit?: string
  stop(reason: Exclude<SpecAgentJobError, 'turn_failed'>): Promise<void>
}

/** Jobs whose turn runs now, by job id (one registration per server). */
let runningJobs: ReadonlyMap<string, RunningJob> | null = null

/** RUN-08 and tests: how many agent job turns run now. */
export function specAgentJobsRunning(): number {
  return runningJobs?.size ?? 0
}

function usageOf(sessions: AgentJobSessions, sessionId: string, fallbackModel?: string): SpecAgentJobResult['usage'] {
  const snapshot = sessions.getSessionSnapshot(sessionId)
  const t = snapshot?.tokenUsage
  const model = snapshot?.model ?? fallbackModel
  return {
    inputTokens: t?.inputTokens ?? 0,
    outputTokens: t?.outputTokens ?? 0,
    costUsd: t?.costUsd ?? 0,
    ...(model ? { model } : {}),
  }
}

/** A short code for a failed turn, never the error's text (which may quote the model or a provider). */
function failureDetail(err: unknown): string {
  const message = err instanceof Error ? err.message : ''
  if (/stalled/i.test(message)) return 'turn_stalled'
  if (/timed out/i.test(message)) return 'turn_timeout'
  if (/turn failed/i.test(message)) return 'turn_error'
  if (/stopped/i.test(message)) return 'turn_stopped'
  return 'turn_error'
}

export function registerSpecAgentJobHandlers(server: RpcServer, deps: HandlerDeps, options: SpecAgentJobHandlerOptions = {}): void {
  const log = deps.platform.logger
  const sessions = deps.sessionManager as AgentJobSessions
  const pollMs = options.pollMs ?? AGENT_JOB_COST_POLL_MS
  const now = options.now ?? Date.now
  const running = new Map<string, RunningJob>()
  runningJobs = running
  /** Jobs whose checkout is being made (a second call of the same job waits for the first). */
  const starting = new Map<string, Promise<SpecAgentJobStart>>()
  /** Jobs canceled while starting: no turn runs for them. */
  const canceledWhileStarting = new Set<string>()
  const checkoutConfig = deps.specAgentCheckouts
  const checkouts: AgentJobCheckoutDeps | null = checkoutConfig
    ? {
      workspaceRoot: checkoutConfig.workspaceRoot,
      repositories: () => checkoutConfig.repositories(),
      ...(checkoutConfig.refresh ? { refresh: () => checkoutConfig.refresh!() } : {}),
      git: options.git ?? spawnCodeIndexGit({ gitConfigArgs: () => checkoutConfig.gitConfigArgs?.() ?? [] }),
      log: (message) => log.warn(message),
    }
    : null

  server.handle(RPC_CHANNELS.specs.RUN_AGENT_JOB, async (ctx, workspaceId: string, raw: unknown): Promise<SpecAgentJobStart> => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    const req: SpecAgentJobRequest = checkSpecAgentJobRequest(raw)
    const existing = running.get(req.jobId)
    if (existing) return { sessionId: existing.sessionId, ...(existing.commit ? { checkout: { commit: existing.commit } } : {}) }
    const pending = starting.get(req.jobId)
    if (pending) return pending
    if (req.workingDirectory && !(existsSync(req.workingDirectory) && statSync(req.workingDirectory).isDirectory())) {
      throw new Error('The agent job\'s working directory does not exist on this runner.')
    }
    const start = startJob(ctx.clientId, workspace.id, workspaceId, req)
    starting.set(req.jobId, start)
    try {
      return await start
    } finally {
      starting.delete(req.jobId)
      canceledWhileStarting.delete(req.jobId)
    }
  })

  async function startJob(clientId: string, engineWorkspaceId: string, workspaceId: string, req: SpecAgentJobRequest): Promise<SpecAgentJobStart> {
    let checkout: Extract<PreparedAgentJobCheckout, { ok: true }> | null = null
    let prompt = req.prompt
    if (req.checkout) {
      const active = new Set([...running.keys(), ...starting.keys()])
      const prepared: PreparedAgentJobCheckout = checkouts
        ? await prepareAgentJobCheckout(checkouts, req.jobId, req.checkout, active)
        : { ok: false, error: 'ref_not_found', detail: 'no_repositories' }
      if (!prepared.ok) {
        log.info(`SPECS_AGENT_JOB: job ${req.jobId} checkout failed: ${prepared.error} (${prepared.detail})`)
        return { checkout: { error: prepared.error } }
      }
      checkout = prepared
      if (prepared.diffStat !== undefined) prompt = prompt.split(SPEC_AGENT_DIFF_STAT_PLACEHOLDER).join(prepared.diffStat)
      log.info(`SPECS_AGENT_JOB: job ${req.jobId} checked out ${prepared.commit.slice(0, 12)}`)
    }
    const removeCheckout = async () => {
      if (checkout && checkouts) await removeAgentJobCheckout(checkouts, req.jobId, checkout.repositoryPath)
    }
    // A cancel that came while the checkout was made (a fetch can take a minute): platform-api has ended the job
    const canceled = () => new Error('The agent job was canceled before its turn started.')
    if (canceledWhileStarting.has(req.jobId)) {
      await removeCheckout()
      throw canceled()
    }

    let session: { id: string }
    try {
      session = await sessions.createSession(
        engineWorkspaceId,
        {
          name: `Specs agent: ${req.jobId}`,
          hidden: true,
          unattended: true,
          permissionMode: 'safe',
          enabledSourceSlugs: [],
          memoryEnabled: false,
          workingDirectory: checkout?.path ?? req.workingDirectory ?? 'none',
          ...(req.llmConnection ? { llmConnection: req.llmConnection } : {}),
          ...(req.model ? { model: req.model } : {}),
        },
        { emitCreatedEvent: false },
      )
    } catch (err) {
      await removeCheckout()
      throw err
    }
    const sessionId = session.id
    if (canceledWhileStarting.has(req.jobId)) {
      await removeCheckout()
      await sessions.deleteSession(sessionId).catch(() => {})
      throw canceled()
    }
    const started = now()
    let stopReason: Exclude<SpecAgentJobError, 'turn_failed'> | null = null
    const stop = async (reason: Exclude<SpecAgentJobError, 'turn_failed'>) => {
      if (stopReason) return
      stopReason = reason
      try {
        await sessions.cancelProcessing(sessionId, true)
      } catch (err) {
        log.warn(`SPECS_AGENT_JOB: job ${req.jobId} could not stop session ${sessionId}: ${err instanceof Error ? err.name : 'error'}`)
      }
    }
    running.set(req.jobId, { sessionId, stop, ...(checkout ? { commit: checkout.commit } : {}) })
    log.info(`SPECS_AGENT_JOB: job ${req.jobId} started in session ${sessionId}`)

    const poll = setInterval(() => {
      const cost = sessions.getSessionSnapshot(sessionId)?.tokenUsage?.costUsd ?? 0
      if (cost >= req.maxCostUsd) void stop('cost_limit')
    }, pollMs)
    const deadline = setTimeout(() => void stop('timeout'), req.timeoutMs)

    void (async () => {
      let reply: string | undefined
      let failure: unknown
      try {
        reply = await waitForTurnReply(sessions, sessionId, () => sessions.sendMessage(sessionId, prompt), {
          idleMs: req.timeoutMs + WAIT_GRACE_MS,
          maxMs: req.timeoutMs + WAIT_GRACE_MS,
        })
      } catch (err) {
        failure = err
      } finally {
        clearInterval(poll)
        clearTimeout(deadline)
      }
      const usage = usageOf(sessions, sessionId, req.model)
      let result: SpecAgentJobResult
      if (!stopReason && usage.costUsd >= req.maxCostUsd) stopReason = 'cost_limit'
      if (stopReason) result = { jobId: req.jobId, sessionId, ok: false, error: stopReason, usage }
      else if (failure !== undefined || reply === undefined) result = { jobId: req.jobId, sessionId, ok: false, error: 'turn_failed', detail: failureDetail(failure), usage }
      else if (reply.length > SPEC_AGENT_RAW_REPLY_MAX_CHARS) result = { jobId: req.jobId, sessionId, ok: false, error: 'turn_failed', detail: 'reply_too_large', usage }
      else result = { jobId: req.jobId, sessionId, ok: true, reply, usage }
      if (checkout) result.checkout = { commit: checkout.commit }
      // The worktree goes before the result does, so a check's answer finds every checkout as it was
      try {
        await removeCheckout()
      } catch (err) {
        log.warn(`SPECS_AGENT_JOB: job ${req.jobId} checkout not removed: ${err instanceof Error ? err.name : 'error'}`)
      }
      running.delete(req.jobId)
      log.info(
        `SPECS_AGENT_JOB: job ${req.jobId} ${result.ok ? 'answered' : `ended ${result.error}${result.detail ? ` (${result.detail})` : ''}`} after ${Math.round((now() - started) / 1000)} s, cost ${usage.costUsd.toFixed(4)} USD`,
      )
      try {
        pushTyped(server, RPC_CHANNELS.specs.AGENT_JOB_FINISHED, { to: 'client', clientId }, workspaceId, result)
      } catch (err) {
        log.warn(`SPECS_AGENT_JOB: job ${req.jobId} result not delivered: ${err instanceof Error ? err.name : 'error'}`)
      }
      try {
        await sessions.deleteSession(sessionId)
      } catch (err) {
        log.warn(`SPECS_AGENT_JOB: job ${req.jobId} session ${sessionId} not deleted: ${err instanceof Error ? err.name : 'error'}`)
      }
    })()

    return { sessionId, ...(checkout ? { checkout: { commit: checkout.commit } } : {}) }
  }

  server.handle(RPC_CHANNELS.specs.CANCEL_AGENT_JOB, async (_ctx, workspaceId: string, jobId: unknown): Promise<{ stopped: boolean }> => {
    if (!getWorkspaceByNameOrId(workspaceId)) throw new Error(`Workspace not found: ${workspaceId}`)
    if (typeof jobId !== 'string') throw new TypeError('jobId must be a string')
    const job = running.get(jobId)
    if (!job) {
      if (!starting.has(jobId)) return { stopped: false }
      canceledWhileStarting.add(jobId)
      log.info(`SPECS_AGENT_JOB: job ${jobId} canceled before its turn`)
      return { stopped: true }
    }
    await job.stop('canceled')
    log.info(`SPECS_AGENT_JOB: job ${jobId} canceled`)
    return { stopped: true }
  })
}
