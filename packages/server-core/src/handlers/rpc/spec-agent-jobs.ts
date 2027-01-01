/**
 * Specs agent jobs on a project's agent runner (SAG-01 step 2). platform-api's `specs-agent` service (PLT-15's
 * `callRunner`, the only caller: the cloud table marks these channels `callers: 'platform'`) asks for one turn that
 * drafts or refines a document of a shared spec:
 *
 * - `specs:runAgentJob` (workspaceId, SpecAgentJobRequest) → `{ sessionId }` at once. The turn runs in a new
 *   hidden, unattended session in Explore mode (`permissionMode: 'safe'`: the agent reads, never writes), with no
 *   source enabled (`enabledSourceSlugs: []`, so neither the workspace's default sources nor a project's approved
 *   MCP servers join) and memory off (one person's job never writes project memory that other people's jobs read).
 *   The same job id again while its turn runs answers the same session (platform-api's queue delivers at least once),
 *   and the result goes to the connection that asked last: an instance of platform-api that stops hands its jobs on to
 *   another one. An answer nobody was there for is kept for `ANSWER_KEPT_MS` and given to who asks for the job again.
 * - A request with neither a folder nor a checkout nor `mcp` has all it needs in its prompt: its session has no tool at
 *   all (`setSessionPromptOnly`), so nothing that people wrote into that prompt can have it read a file or run a command.
 * - The session's cost is read every 2 seconds; at `maxCostUsd`, at `timeoutMs`, or on `specs:cancelAgentJob` the
 *   turn is stopped. A turn that ended above the cap between two reads also ends `cost_limit`. The answer of
 *   `specs:cancelAgentJob` says what the turn had cost (`usage`).
 * - `specs:agentJobFinished` (workspaceId, SpecAgentJobResult) goes to the connection that asked last, never to other
 *   clients: it carries the agent's raw answer, which platform-api parses and turns into suggestions. Then the session
 *   is deleted. Nothing here writes into the checkout.
 * - An answer without the code block that the prompt's `## Answer` asks for is asked for once more in the same session,
 *   within the same time and cost (`askForSpecAgentAnswer`); when that brings none either, the first answer goes out.
 * - SCN-2: a prompt that says what its agent answers when the time is over (`takesLastWords`) gets an answer in time: at 70 % of the
 *   money or the time, the agent is stopped where it goes to its next tool, and asked for what it knows (`askForSpecAgentLastWords`).
 *   What it writes then is paid for out of the rest; the cap itself holds as for every job.
 * - KB-1.2: a request with `mcp` (the Specs read tools: HND-01's `/mcp` and a `specs:read` token of the person who
 *   asked) first asks `mcp.url` to `initialize` with the token (5 s). When it answers, the session gets one source of
 *   the job's own, `specs-job-<the id's last 12 letters and digits>` (`specAgentJobSourceSlug`), made as a chat's is
 *   (specs-mcp-source.ts: HTTP, bearer, the token as its credential, a `permissions.json` that lets Explore mode call
 *   only tools named `list_…`, `get_…`, `read_…`, `search_…` and `view_…`: `SPEC_AGENT_READ_TOOL_PATTERNS`, never a
 *   chat's AGT-2 writes, and `SPEC_AGENT_WRITE_TOOLS_NAMED_LIKE_READS` blocked by name), and `enabledSourceSlugs` is that slug alone; the answer says `toolsReachable`. When it does not answer, the session has no source, as without `mcp`.
 *   The source and its credential are removed after the turn, with the session; sources a runner left behind (it
 *   stopped during a job) are removed before its first job with tools. Files and commands stay read-only either way.
 * - SAG-08: a request with `checkout` gets a detached checkout of that repository at that ref
 *   (`prepareAgentJobCheckout`: input checks before any `git`, then fetch and `git worktree add` in
 *   `<workspace root>/.agent-jobs/<jobId>`), which is the session's working folder; the answer and the result carry the
 *   commit, and after the turn (success, failure, cancel or timeout) the worktree and its temporary refs are removed
 *   before the result is pushed. A checkout that cannot be made answers `{ checkout: { error } }` with no session.
 *   With `diffBase`, the prompt's `{{DIFF_STAT}}` is replaced by the diff summary (SAG-06).
 *
 * Logs carry the job id, session id, outcome, duration and cost; never the prompt, the reply or a token.
 */
import { existsSync, statSync } from 'fs'
import { setSessionForSpecsAgent, setSessionPromptOnly } from '@nexgile/shared/agent'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import {
  askForSpecAgentAnswer,
  askForSpecAgentLastWords,
  checkSpecAgentJobRequest,
  goOnWith,
  holdsSpecAgentAnswer,
  joinParts,
  specAgentAnswerTag,
  specAgentJobSourceSlug,
  SPEC_AGENT_LAST_WORDS_AT,
  SPEC_AGENT_DIFF_STAT_PLACEHOLDER,
  SPEC_AGENT_PARTS_MAX,
  SPEC_AGENT_RAW_REPLY_MAX_CHARS,
  takesLastWords,
  writesInParts,
  type SpecAgentJobError,
  type SpecAgentJobRequest,
  type SpecAgentJobResult,
  type SpecAgentJobStart,
  type SpecAgentJobStop,
} from '@nexgile/shared/specs'
import { saysModelAway, SPEC_AGENT_BUDGET_ENDED, SPEC_AGENT_CHAT_NO_ROOM, SPEC_AGENT_MISTAKES, SPEC_AGENT_MODEL_AWAY, SPEC_AGENT_READ_TOOL_PATTERNS, SPEC_AGENT_WRITE_TOOLS_NAMED_LIKE_READS } from '@nexgile/shared/specs/agent-chat-runner'
import { pushTyped, type RpcServer } from '@nexgile/server-core/transport'
import {
  prepareAgentJobCheckout,
  removeAgentJobCheckout,
  type CodeIndexGit,
  type PreparedAgentJobCheckout,
} from '../../services/code-index'
import type { HandlerDeps } from '../handler-deps'
import type { ISessionManager } from '../session-manager-interface'
import { personBehind } from '../message-author'
import { agentJobCheckouts, jobsWithCheckout } from './agent-job-checkouts'
import { specsWork } from '../../sessions/session-manager/turn-persons'
import { keepSpecAgentSessionApart, SPEC_AGENT_SESSION_NAMES, sweepSpecAgentSessions } from './spec-agent-sessions'
import { makeSpecsMcpSource, probeSpecsMcp, removeSpecsMcpSource, SPECS_MCP_PROBE_MS, sweepSpecsMcpSources, type McpProbe } from './specs-mcp-source'
import { TurnEndedAtBudget, TurnEndedAtMistakes, waitForTurnReply } from './tasks'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.specs.RUN_AGENT_JOB,
  RPC_CHANNELS.specs.CANCEL_AGENT_JOB,
] as const

/** How often the running session's cost is read. */
export const AGENT_JOB_COST_POLL_MS = 2_000
/** Extra time `waitForTurnReply` gives a turn after `timeoutMs` (the job's own timer stops it first). */
const WAIT_GRACE_MS = 10_000
/** KB-1.2: how long the check of the Specs MCP server may take. */
export const AGENT_JOB_PROBE_MS = SPECS_MCP_PROBE_MS
/** How long an answer is kept for an instance of platform-api that asks for its job again, and of how many jobs. */
export const ANSWER_KEPT_MS = 5 * 60_000
const ANSWERS_KEPT = 10
/** How long a job waits here for memory (the caller waits a minute for the start, and tries the job again later). */
const ROOM_WAIT_MS = 40_000
const ROOM_POLL_MS = 1_000
/** How long a cancel waits for the end of the turn that it stopped, to say what the turn cost (the caller waits 10 s). */
const CANCEL_USAGE_WAIT_MS = 3_000
const SOURCE_PREFIX = 'specs-job-'
const TAG = 'SPECS_AGENT_JOB'

type AgentJobSessions = Pick<ISessionManager, 'bookTurn' | 'createSession' | 'sendMessage' | 'cancelProcessing' | 'deleteSession' | 'getSessions' | 'getSessionSnapshot' | 'onSessionComplete' | 'onSessionActivity' | 'setWork'>

export interface SpecAgentJobHandlerOptions {
  /** Cost read interval; tests pass a short one. */
  pollMs?: number
  /** How long a job waits for the memory of its turn. */
  roomWaitMs?: number
  now?: () => number
  /** SAG-08: replaces the spawned `git` of the checkouts (tests count its processes). */
  git?: CodeIndexGit
  /** KB-1.2: the check of the Specs MCP server before a job with `mcp` gets its source; tests pass their own. */
  probe?: McpProbe
}

interface RunningJob {
  sessionId: string
  /** The connection the result goes to: the one that asked for the job last. */
  clientId: string
  /** SAG-08: the commit of the job's checkout. */
  commit?: string
  /** KB-1.2: the job's Specs source, while its tools were reachable; `toolsReachable` of a job sent with `mcp`. */
  slug: string | null
  toolsReachable?: boolean
  /** What the turn cost, once it ended. */
  ended: Promise<SpecAgentJobResult['usage']>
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
  if (err instanceof TurnEndedAtBudget) return SPEC_AGENT_BUDGET_ENDED
  if (err instanceof TurnEndedAtMistakes) return SPEC_AGENT_MISTAKES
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
  const probe = options.probe ?? probeSpecsMcp
  const running = new Map<string, RunningJob>()
  runningJobs = running
  /** The newest answers, by job id: the instance of platform-api that waited may have stopped just before one came. */
  const answers = new Map<string, { start: SpecAgentJobStart; result: SpecAgentJobResult; until: number }>()
  /** Jobs whose checkout is being made (a second call of the same job waits for the first). */
  const starting = new Map<string, Promise<SpecAgentJobStart>>()
  /** Jobs canceled while starting: no turn runs for them. */
  const canceledWhileStarting = new Set<string>()
  /** Workspace folders whose leftover job sources were removed. */
  const swept = new Set<string>()
  const sessionsSwept = new Set<string>()
  const slugOf = (jobId: string) => specAgentJobSourceSlug(jobId)
  /** Sources of turns that ended, until they are removed. */
  const closing = new Set<string>()
  /** A source another job's turn uses, is setting up or is removing. */
  const sourceInUse = (slug: string, except?: string) =>
    closing.has(slug) || [...running].some(([id, j]) => id !== except && j.slug === slug) || [...starting.keys()].some((id) => id !== except && slugOf(id) === slug)
  const checkouts = agentJobCheckouts(deps, options.git)
  jobsWithCheckout.count((jobId) => running.has(jobId) || starting.has(jobId))

  server.handle(RPC_CHANNELS.specs.RUN_AGENT_JOB, async (ctx, workspaceId: string, raw: unknown): Promise<SpecAgentJobStart> => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    const req: SpecAgentJobRequest = checkSpecAgentJobRequest(raw)
    const existing = running.get(req.jobId)
    if (existing) {
      existing.clientId = ctx.clientId
      return startOf(existing)
    }
    const answer = answers.get(req.jobId)
    if (answer && answer.until > now()) {
      log.info(`SPECS_AGENT_JOB: job ${req.jobId} was answered already; its answer is given again`)
      const { clientId } = ctx
      setTimeout(() => deliver(clientId, workspaceId, answer.result), 0)
      return answer.start
    }
    const pending = starting.get(req.jobId)
    if (pending) return pending
    if (req.workingDirectory && !(existsSync(req.workingDirectory) && statSync(req.workingDirectory).isDirectory())) {
      throw new Error('The agent job\'s working directory does not exist on this runner.')
    }
    const start = startJob(ctx.clientId, workspace.id, workspace.rootPath, workspaceId, req, personBehind(ctx.principal))
    starting.set(req.jobId, start)
    try {
      return await start
    } catch (err) {
      releaseReading(req.jobId)
      throw err
    } finally {
      starting.delete(req.jobId)
      canceledWhileStarting.delete(req.jobId)
    }
  })

  function deliver(clientId: string, workspaceId: string, result: SpecAgentJobResult): void {
    try {
      pushTyped(server, RPC_CHANNELS.specs.AGENT_JOB_FINISHED, { to: 'client', clientId }, workspaceId, result)
    } catch (err) {
      log.warn(`SPECS_AGENT_JOB: job ${result.jobId} result not delivered: ${err instanceof Error ? err.name : 'error'}`)
    }
  }

  /** Keeps an answer for a while. A turn that failed or was stopped runs again when its job is asked for again. */
  function keepAnswer(start: SpecAgentJobStart, result: SpecAgentJobResult): void {
    for (const [id, a] of answers) if (a.until <= now()) answers.delete(id)
    if (!result.ok) return
    answers.set(result.jobId, { start, result, until: now() + ANSWER_KEPT_MS })
    for (const id of answers.keys()) {
      if (answers.size <= ANSWERS_KEPT) break
      answers.delete(id)
    }
  }

  /** RPO-5.1: the job reads nothing any more: what was opened for it alone is closed. */
  function releaseReading(jobId: string): void {
    deps.codeReading?.release(`job:${jobId}`)
  }

  function startOf(job: RunningJob): SpecAgentJobStart {
    return {
      sessionId: job.sessionId,
      ...(job.commit ? { checkout: { commit: job.commit } } : {}),
      ...(job.toolsReachable !== undefined ? { toolsReachable: job.toolsReachable } : {}),
    }
  }

  /**
   * KB-1.2: the job's Specs source when the server answers the token; null without `mcp`, when it does not answer, or
   * when the source cannot be made (the job then runs without tools, as before).
   */
  async function specsSource(root: string, req: SpecAgentJobRequest): Promise<string | null> {
    if (!req.mcp) return null
    if (!swept.has(root)) {
      swept.add(root)
      await sweepSpecsMcpSources(root, SOURCE_PREFIX, (slug) => sourceInUse(slug, req.jobId), log, TAG)
    }
    const slug = slugOf(req.jobId)
    if (sourceInUse(slug, req.jobId)) {
      // two job ids that end alike on one runner: the second runs without tools rather than share a token
      log.warn(`${TAG}: job ${req.jobId} runs without the Specs tools: its source name is in use`)
      return null
    }
    if (!(await probe(req.mcp, AGENT_JOB_PROBE_MS))) {
      log.info(`${TAG}: job ${req.jobId} runs without the Specs tools: the server did not answer`)
      return null
    }
    try {
      const look = { name: 'Specs (agent job)', icon: '📝', patterns: SPEC_AGENT_READ_TOOL_PATTERNS, blocked: SPEC_AGENT_WRITE_TOOLS_NAMED_LIKE_READS }
      await makeSpecsMcpSource(root, slug, req.mcp, look, now(), log, TAG)
      return slug
    } catch (err) {
      log.warn(`${TAG}: job ${req.jobId} runs without the Specs tools: its source was not made: ${err instanceof Error ? err.name : 'error'}`)
      await removeSpecsMcpSource(root, slug, log, TAG).catch(() => {})
      return null
    }
  }

  /** Waits a while until the machine has the memory for the job's turn beside those that work now. */
  async function roomForTurn(jobId: string): Promise<boolean> {
    const until = Date.now() + (options.roomWaitMs ?? ROOM_WAIT_MS)
    while (sessions.bookTurn && !sessions.bookTurn({ isJob: true }) && !canceledWhileStarting.has(jobId)) {
      if (Date.now() >= until) return false
      await new Promise((resolve) => setTimeout(resolve, Math.min(ROOM_POLL_MS, Math.max(1, until - Date.now()))))
    }
    return true
  }

  async function startJob(clientId: string, engineWorkspaceId: string, root: string, workspaceId: string, req: SpecAgentJobRequest, askedBy: string | undefined): Promise<SpecAgentJobStart> {
    if (!sessionsSwept.has(root)) {
      sessionsSwept.add(root)
      const kept = (sessionId: string) => [...running.values()].some((job) => job.sessionId === sessionId)
      await sweepSpecAgentSessions(sessions, engineWorkspaceId, [SPEC_AGENT_SESSION_NAMES.job], kept, log, TAG)
    }
    let checkout: Extract<PreparedAgentJobCheckout, { ok: true }> | null = null
    let prompt = req.prompt
    if (req.checkout) {
      const prepared: PreparedAgentJobCheckout = checkouts
        ? await prepareAgentJobCheckout(checkouts, req.jobId, req.checkout, jobsWithCheckout)
        : { ok: false, error: 'ref_not_found', detail: 'no_repositories' }
      if (!prepared.ok) {
        log.info(`SPECS_AGENT_JOB: job ${req.jobId} checkout failed: ${prepared.error} (${prepared.detail})`)
        releaseReading(req.jobId)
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
    const slug = await specsSource(root, req)
    const removeSource = async () => {
      if (!slug) return
      try {
        await removeSpecsMcpSource(root, slug, log, TAG)
      } catch (err) {
        log.warn(`${TAG}: job ${req.jobId} source not removed: ${err instanceof Error ? err.name : 'error'}`)
      }
    }
    if (!(await roomForTurn(req.jobId))) {
      await removeSource()
      await removeCheckout()
      log.info(`${TAG}: job ${req.jobId} did not start: the memory is taken by the turns that work now`)
      throw new Error(SPEC_AGENT_CHAT_NO_ROOM)
    }
    if (canceledWhileStarting.has(req.jobId)) {
      await removeSource()
      await removeCheckout()
      throw canceled()
    }

    // No folder, no checkout and no Specs tools: all the job needs is in its prompt, so it gets no tool (what people wrote
    // in it could otherwise have it read the files of other repositories on this machine)
    const promptOnly = !req.workingDirectory && !req.checkout && !req.mcp
    let session: { id: string }
    try {
      session = await sessions.createSession(
        engineWorkspaceId,
        {
          name: `${SPEC_AGENT_SESSION_NAMES.job}${req.jobId}`,
          hidden: true,
          unattended: true,
          // Explore mode: files and commands stay read-only, and of the source only the read tools are allowed
          permissionMode: 'safe',
          enabledSourceSlugs: slug ? [slug] : [],
          memoryEnabled: false,
          workingDirectory: checkout?.path ?? req.workingDirectory ?? 'none',
          ...(req.llmConnection ? { llmConnection: req.llmConnection } : {}),
          ...(req.model ? { model: req.model } : {}),
          ...(req.thinking ? { thinkingLevel: req.thinking } : {}),
        },
        { emitCreatedEvent: false },
      )
    } catch (err) {
      await removeSource()
      await removeCheckout()
      throw err
    }
    const sessionId = session.id
    sessions.setWork?.(sessionId, specsWork(askedBy))
    setSessionForSpecsAgent(sessionId, true)
    // what other people asked and read on this machine is not this job's to read
    keepSpecAgentSessionApart(sessionId, true)
    setSessionPromptOnly(sessionId, promptOnly)
    if (canceledWhileStarting.has(req.jobId)) {
      await removeCheckout()
      setSessionForSpecsAgent(sessionId, false)
      setSessionPromptOnly(sessionId, false)
      await sessions.deleteSession(sessionId).catch(() => {})
      keepSpecAgentSessionApart(sessionId, false)
      await removeSource()
      throw canceled()
    }
    const started = now()
    // Set in `stop`, which the compiler does not follow: with a type on the left it would think of it as null for good
    let stopReason = null as Exclude<SpecAgentJobError, 'turn_failed'> | null
    const stop = async (reason: Exclude<SpecAgentJobError, 'turn_failed'>) => {
      if (stopReason) return
      stopReason = reason
      try {
        await sessions.cancelProcessing(sessionId, true)
      } catch (err) {
        log.warn(`SPECS_AGENT_JOB: job ${req.jobId} could not stop session ${sessionId}: ${err instanceof Error ? err.name : 'error'}`)
      }
    }
    let end: (usage: SpecAgentJobResult['usage']) => void = () => {}
    const ended = new Promise<SpecAgentJobResult['usage']>((resolve) => { end = resolve })
    const job: RunningJob = { sessionId, clientId, stop, ended, slug, ...(checkout ? { commit: checkout.commit } : {}), ...(req.mcp ? { toolsReachable: slug !== null } : {}) }
    running.set(req.jobId, job)
    log.info(`SPECS_AGENT_JOB: job ${req.jobId} started in session ${sessionId}${req.mcp ? ` (${slug ? 'with' : 'without'} the Specs tools)` : ''}`)

    const costNow = (): number => sessions.getSessionSnapshot(sessionId)?.tokenUsage?.costUsd ?? 0
    const tag = specAgentAnswerTag(prompt)
    const wantsLastWords = tag !== null && takesLastWords(prompt)
    let lastWords = false
    const isNearlyOver = (): boolean => costNow() >= req.maxCostUsd * SPEC_AGENT_LAST_WORDS_AT || now() - started >= req.timeoutMs * SPEC_AGENT_LAST_WORDS_AT
    const askForLastWords = async (): Promise<void> => {
      lastWords = true
      log.info(`SPECS_AGENT_JOB: job ${req.jobId} is asked for what it knows after ${Math.round((now() - started) / 1000)} s, cost ${costNow().toFixed(4)} USD`)
      try {
        await sessions.cancelProcessing(sessionId, true, { ownEnd: true })
      } catch (err) {
        log.warn(`SPECS_AGENT_JOB: job ${req.jobId} could not stop session ${sessionId} for its answer: ${err instanceof Error ? err.name : 'error'}`)
      }
    }
    const poll = setInterval(() => {
      if (costNow() >= req.maxCostUsd) void stop('cost_limit')
    }, pollMs)
    const deadline = setTimeout(() => void stop('timeout'), req.timeoutMs)
    /** TIM-3: the last request to the model was not answered. */
    let modelAway = false
    const offErrors = sessions.onSessionActivity(sessionId, (event) => {
      const e = (event ?? {}) as { type?: string; error?: { code?: unknown } }
      if (e.type === 'typed_error') modelAway = saysModelAway(e.error?.code)
      else if (e.type === 'text_delta') modelAway = false
      // an answer that is being written is left alone: only one that goes on looking is stopped
      else if (e.type === 'tool_start' && wantsLastWords && !lastWords && !stopReason && isNearlyOver()) void askForLastWords()
    })

    void (async () => {
      let reply: string | undefined
      /** DPH-4: of an answer in parts, what is whole when the time or the money ends in the middle of a later part. */
      let wholeSoFar: string | undefined
      let failure: unknown
      const waits = { idleMs: req.timeoutMs + WAIT_GRACE_MS, maxMs: req.timeoutMs + WAIT_GRACE_MS, mayGoOn: () => !stopReason }
      const say = (text: string) => waitForTurnReply(sessions, sessionId, () => sessions.sendMessage(sessionId, text), waits)
      try {
        reply = await say(prompt).catch((err: unknown) => {
          if (!lastWords || stopReason) throw err
          return say(askForSpecAgentLastWords(tag!))
        })
        // Nobody watches this turn who could ask for the answer that is missing. One more message, in the same time and
        // for the same money; when it brings none either, platform-api words the first one
        const inParts = writesInParts(prompt)
        if (tag && !stopReason && !holdsSpecAgentAnswer(reply, tag)) {
          log.info(`SPECS_AGENT_JOB: job ${req.jobId} ended without its answer (${reply.length} characters) and is asked for it`)
          const second = await say(askForSpecAgentAnswer(tag)).catch(() => '')
          if (holdsSpecAgentAnswer(second, tag)) reply = second
        }
        // DPH-4: the next requirements of its plan, or the rest of an answer that was cut, until the document is whole.
        // A part that does not come leaves what is there; platform-api says what is missing
        for (let part = 2; inParts && !stopReason && part <= SPEC_AGENT_PARTS_MAX; part++) {
          const more = goOnWith(reply)
          if (!more) break
          reply = wholeSoFar = more.whole
          log.info(`SPECS_AGENT_JOB: job ${req.jobId} goes on with part ${part} (${reply.length} characters so far)`)
          const joined = joinParts(more, await say(more.ask).catch(() => ''))
          if (joined === null || joined.length > SPEC_AGENT_RAW_REPLY_MAX_CHARS) break
          reply = joined
        }
        if (inParts) reply = goOnWith(reply)?.whole ?? reply
      } catch (err) {
        failure = err
      } finally {
        clearInterval(poll)
        clearTimeout(deadline)
        offErrors()
      }
      const usage = usageOf(sessions, sessionId, req.model)
      end(usage)
      let result: SpecAgentJobResult
      if (!stopReason && usage.costUsd >= req.maxCostUsd) stopReason = 'cost_limit'
      if (wholeSoFar !== undefined && reply !== undefined && (stopReason as SpecAgentJobError | null) !== 'canceled') result = { jobId: req.jobId, sessionId, ok: true, reply, usage }
      else if (stopReason) result = { jobId: req.jobId, sessionId, ok: false, error: stopReason, usage }
      else if (failure !== undefined || reply === undefined) result = { jobId: req.jobId, sessionId, ok: false, error: 'turn_failed', detail: modelAway ? SPEC_AGENT_MODEL_AWAY : failureDetail(failure), usage }
      else if (reply.length > SPEC_AGENT_RAW_REPLY_MAX_CHARS) result = { jobId: req.jobId, sessionId, ok: false, error: 'turn_failed', detail: 'reply_too_large', usage }
      else result = { jobId: req.jobId, sessionId, ok: true, reply, usage }
      if (checkout) result.checkout = { commit: checkout.commit }
      // The worktree goes before the result does, so a check's answer finds every checkout as it was
      try {
        await removeCheckout()
      } catch (err) {
        log.warn(`SPECS_AGENT_JOB: job ${req.jobId} checkout not removed: ${err instanceof Error ? err.name : 'error'}`)
      }
      releaseReading(req.jobId)
      if (slug) closing.add(slug)
      running.delete(req.jobId)
      log.info(
        `SPECS_AGENT_JOB: job ${req.jobId} ${result.ok ? 'answered' : `ended ${result.error}${result.detail ? ` (${result.detail})` : ''}`} after ${Math.round((now() - started) / 1000)} s, cost ${usage.costUsd.toFixed(4)} USD`,
      )
      keepAnswer(startOf(job), result)
      deliver(job.clientId, workspaceId, result)
      setSessionForSpecsAgent(sessionId, false)
      setSessionPromptOnly(sessionId, false)
      try {
        await sessions.deleteSession(sessionId)
      } catch (err) {
        log.warn(`SPECS_AGENT_JOB: job ${req.jobId} session ${sessionId} not deleted: ${err instanceof Error ? err.name : 'error'}`)
      }
      keepSpecAgentSessionApart(sessionId, false)
      // the session first: its MCP connection goes with it, then the source and its credential (platform-api revokes
      // the token itself when the result arrives)
      await removeSource()
      if (slug) closing.delete(slug)
    })()

    return startOf(job)
  }

  server.handle(RPC_CHANNELS.specs.CANCEL_AGENT_JOB, async (_ctx, workspaceId: string, jobId: unknown): Promise<SpecAgentJobStop> => {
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
    // The money is spent all the same, and who stopped the job no longer waits for its result
    let late: ReturnType<typeof setTimeout> | undefined
    const soFar = new Promise<SpecAgentJobResult['usage']>((resolve) => { late = setTimeout(() => resolve(usageOf(sessions, job.sessionId)), CANCEL_USAGE_WAIT_MS) })
    const usage = await Promise.race([job.ended, soFar]).finally(() => clearTimeout(late))
    log.info(`SPECS_AGENT_JOB: job ${jobId} canceled, cost ${usage.costUsd.toFixed(4)} USD`)
    return { stopped: true, usage }
  })
}
