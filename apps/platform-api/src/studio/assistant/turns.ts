/**
 * An answer of Studio's assistant on its runner (STU-3), as the chat of Specs has its answers written (specs/agent-chat/turns.ts): the
 * instance that stored the answer sends the prompt to the assistant's workspace, and writes the text into the database as it comes.
 *
 * - The session has the assistant's tools (mcp/studio-turn.ts) with a token that is only good for this answer, and nothing else: no file, no
 *   web page and no terminal (`reads` without a place).
 * - Documents that the person gave are read first (reading.ts), in the time and for the cost of the answer.
 * - What ends an answer: the model, its limits of time and cost, the person, Studio being turned off, or a runner that is gone. A stop on
 *   another instance is seen in the database within two seconds. When this instance goes away, the job of service.ts ends the answer.
 */
import { isDbUnavailable, throughOutage } from '@nexgile/db'
import { SPEC_AGENT_BUDGET_ENDED, SPEC_AGENT_CHAT_NO_ROOM, SPEC_AGENT_CHAT_PROMPT_MAX_CHARS, specAgentChatEventOf, type SpecAgentChatEvent, type SpecAgentChatRequest, type SpecAgentChatStart, type SpecAgentChatStopped } from '@nexgile/shared/specs/agent-chat-runner'
import { ApiError } from '../../http/errors.ts'
import { INTERNAL_AGENT_TOKEN_MAX_TTL_SECONDS, issueInternalAgentToken, revokeInternalAgentToken } from '../../modules/oauth/internal-agent.ts'
import { MAX_STARTING_MS, RunnerCallError, type RunnerCallDeps, type RunnerCallTarget } from '../../modules/runners/call-runner.ts'
import { WorkspaceUnavailableError } from '../../modules/runners/errors.ts'
import type { RunnerServices } from '../../modules/runners/index.ts'
import type { Place } from '../../modules/runners/line/work.ts'
import { forgetRunnerWorkspace, runnerWorkspaceId, unreachableCode } from '../../specs/agent-jobs/runner-workspace.ts'
import { openProject } from '../projects/service.ts'
import { filesOf } from '../projects/store.ts'
import { placeForAnswer } from './in-line.ts'
import { assistantPrompt, nextMessage, WITHOUT_TOOLS, type PromptMessage, type PromptProject } from './prompt.ts'
import { listDocuments } from './documents.ts'
import { readFound, readTheDocuments } from './reading.ts'
import { workOnTexts } from '../tool-texts/work.ts'
import { costOfEnded, finish, type AnswerRef, type AssistantEnv, type AssistantTurn, type TurnEnd, type TurnUsage } from './service.ts'
import { appendText, findChat, findMessage, isStreaming, keepCost, listMessages, readDraft, setWorkspace } from './store.ts'

const SERVICE = 'specs-agent'
const EVENT = 'specs:agentChatEvent'
/** The runner makes the session and looks whether the tools answer before it answers itself. */
const SEND_TIMEOUT_MS = 60_000
/** A chat whose answer was stopped a moment ago is still busy on the runner. */
const BUSY = /turn of this chat is still running/i
const BUSY_TRIES = 8
/** With less than this after the documents, the assistant does not begin. The next message goes on from there, with a whole answer's time and cost. */
const LEAST_COST_USD = 0.05
const LEAST_TIME_MS = 30_000

export interface AssistantTurnsDeps {
  runnerCalls: RunnerCallDeps
  runners: Pick<RunnerServices, 'createStudioWorkspace'> & Partial<Pick<RunnerServices, 'line'>>
  /** Where the runner calls the tools (`SPECS_AGENT_MCP_URL`). */
  mcpUrl: string
  enabled: (orgId: string, userId: string) => boolean
  /** Tests wait less. */
  busyRetryMs?: number
  flushMs?: number
  statusPollMs?: number
  flagPollMs?: number
  /** This much after the time of an answer the instance stops waiting for the runner to end it. */
  graceMs?: number
}

interface Held {
  /** Ends what is waited for. The caller tells the runner. */
  stop(): void
  /** This instance shuts down. */
  lost: boolean
}

const held = new Map<string, Held>()
const running = new Set<Promise<void>>()
let isShuttingDown = false

function track(work: Promise<void>): void {
  running.add(work)
  void work.finally(() => running.delete(work))
}

/** Every answer that this instance writes has ended (tests, shutdown). */
export async function assistantTurnsIdle(): Promise<void> {
  while (running.size > 0) await Promise.allSettled([...running])
}

/** Whether this instance writes the answer. */
export const isAnswerHere = (messageId: string): boolean => held.has(messageId)

/** Shutdown: tells the runner to stop the answers of this instance, and ends them. */
export async function stopAssistantTurns(): Promise<void> {
  isShuttingDown = true
  for (const turn of held.values()) {
    turn.lost = true
    turn.stop()
  }
  await assistantTurnsIdle()
}

/** Tests: starts answers again after `stopAssistantTurns`. */
export function resetAssistantTurnsForTests(): void {
  isShuttingDown = false
}

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, Math.max(0, ms)))
const actingForOf = ({ userId }: Pick<AssistantTurn, 'userId'>) => ({ userId })
const reasonOf = (error: unknown): string =>
  error instanceof RunnerCallError ? `${error.reason}${error.detail ? `:${error.detail}` : ''}`.slice(0, 200) : error instanceof ApiError ? error.code : error instanceof WorkspaceUnavailableError ? error.reason : error instanceof Error ? error.name : 'error'
const usageOf = ({ usage }: { usage?: SpecAgentChatEvent['usage'] }): TurnUsage | null =>
  usage && typeof usage === 'object' ? { costUsd: Number.isFinite(usage.costUsd) ? usage.costUsd : 0, ...(typeof usage.model === 'string' && usage.model ? { model: usage.model } : {}) } : null

/** `startTurn` and `stopTurn` of the assistant with a runner. */
export function assistantTurns(deps: AssistantTurnsDeps): { start: (env: AssistantEnv, turn: AssistantTurn) => void; stop: (env: AssistantEnv, answer: AnswerRef) => void } {
  return {
    start(env, turn) {
      if (isShuttingDown) return track(finish(env, turn.orgId, turn.messageId, { status: 'failed', errorCode: 'lost' }).then(() => undefined, () => undefined))
      track(runTurn(env, deps, turn))
    },
    stop(env, answer) {
      const here = held.get(answer.messageId)
      // the instance that writes the answer tells the runner itself, and so does another one that is about to see it ended
      if (here) return here.stop()
      track(stopOnRunner(env, deps, answer))
    },
  }
}

/** Stops an answer that another instance holds, on the runner on which it runs. */
async function stopOnRunner(env: AssistantEnv, deps: AssistantTurnsDeps, answer: AnswerRef): Promise<void> {
  try {
    const row = await env.db.withOrg(answer.orgId, (tx) => findMessage(tx, answer.messageId), { name: 'studio.assistant.stop_where' })
    if (!row?.workspaceId) return
    const target: RunnerCallTarget = { orgId: answer.orgId, workspaceId: row.workspaceId }
    const { id } = await runnerWorkspaceId(deps.runnerCalls, target, { service: SERVICE, actingFor: actingForOf(answer), wake: false, timeoutMs: 10_000 })
    await cancel(env, deps, target, id, answer)
  } catch (error) {
    env.logger.info('Studio assistant: the runner was not told to stop', { event: 'studio.assistant.stop_unsent', org_id: answer.orgId, chat_id: answer.chatId, reason: reasonOf(error) })
  }
}

/** Tells the runner to stop an answer, and keeps what it says that it cost. Never throws. */
async function cancel(env: AssistantEnv, deps: AssistantTurnsDeps, target: RunnerCallTarget, runnerWorkspace: string, answer: AnswerRef): Promise<TurnUsage | null> {
  try {
    const out = await deps.runnerCalls.callRunner<SpecAgentChatStopped>(target, 'specs:agentChatCancel', [runnerWorkspace, answer.chatId, answer.messageId], { service: SERVICE, actingFor: actingForOf(answer), wake: false, timeoutMs: 10_000 })
    const usage = usageOf(out ?? {})
    if (usage) await costOfEnded(env, answer.orgId, answer.messageId, usage)
    return usage
  } catch (error) {
    env.logger.info('Studio assistant: the runner was not told to stop', { event: 'studio.assistant.stop_unsent', org_id: answer.orgId, chat_id: answer.chatId, reason: reasonOf(error) })
    return null
  }
}

/** What the model is told. Null: the answer has ended, or the chat or the project is gone. */
async function promptsOf(env: AssistantEnv, turn: AssistantTurn): Promise<Pick<SpecAgentChatRequest, 'prompt' | 'promptWithoutTools' | 'followUp'> | null> {
  return env.db.withOrg(
    turn.orgId,
    async (tx) => {
      const chat = await findChat(tx, turn.chatId)
      if (!chat || !(await isStreaming(tx, turn.messageId))) return null
      const project = await openProject(tx, turn.projectId)
      const draft = await readDraft(tx, turn.chatId)
      const documents = await listDocuments(tx, turn.chatId)
      const found = documents.length > 0 ? await readFound(tx, turn.chatId, documents) : null
      const about: PromptProject = {
        title: project.title, description: project.description, version: project.version,
        files: (await filesOf(tx, project.id, project.version)).map(({ path }) => path),
        draft: draft && { summary: draft.summary, files: draft.files.map(([path]) => path) },
        documents, found: found && { rules: found.rules.length, objects: found.finds.length - found.rules.length }, on: env.groupsOn(turn.orgId, turn.userId),
      }
      // an answer that failed before it said something is not a part of the conversation
      const messages = (await listMessages(tx, turn.chatId)).filter(({ id, role, text, questions, proposals }) => id !== turn.messageId && (role !== 'assistant' || text !== '' || questions !== null || proposals !== null)) satisfies PromptMessage[]
      const last = messages.at(-1)
      if (!last) return null
      return { prompt: assistantPrompt(about, messages), followUp: nextMessage(about, messages), promptWithoutTools: `${WITHOUT_TOOLS}${last.text}`.slice(0, SPEC_AGENT_CHAT_PROMPT_MAX_CHARS) }
    },
    { userId: turn.userId, name: 'studio.assistant.prompt' },
  )
}

/** TOL-3: an answer that is no conversation, see tool-texts/work.ts. */
const isTextWork = (env: AssistantEnv, { orgId, chatId, userId }: AssistantTurn): Promise<boolean> =>
  env.db.withOrg(orgId, async (tx) => (await findChat(tx, chatId))?.purpose === 'texts', { userId, name: 'studio.assistant.purpose' })

async function runTurn(env: AssistantEnv, deps: AssistantTurnsDeps, turn: AssistantTurn): Promise<void> {
  const ids = { org_id: turn.orgId, chat_id: turn.chatId, message_id: turn.messageId }
  const abort = new AbortController()
  let isStopped = false
  const self: Held = {
    lost: false,
    stop() {
      isStopped = true
      abort.abort()
    },
  }
  held.set(turn.messageId, self)
  let token: string | null = null
  let place: Place | null = null
  /** TIM-4: it waits in line, and this instance has nothing to do with it any more. */
  let isInLine = false
  let runner: { target: RunnerCallTarget; workspace: string } | null = null
  const end = (how: TurnEnd) =>
    throughOutage(() => finish(env, turn.orgId, turn.messageId, how), {
      onAway: ({ reason }) => env.logger.warn('Studio assistant: the end of an answer was not written; it is tried again', { event: 'studio.assistant.end_not_written', ...ids, reason }),
    })
  const cancelNow = () => (runner ? cancel(env, deps, runner.target, runner.workspace, turn) : Promise.resolve(null))
  try {
    try {
      const workspaceId = (await deps.runners.createStudioWorkspace(turn.orgId)).id
      await env.db.withOrg(turn.orgId, (tx) => setWorkspace(tx, turn.messageId, workspaceId), { name: 'studio.assistant.workspace' })
      if (isStopped) return
      place = await placeForAnswer(env, deps.runners.line, turn, workspaceId)
      isInLine = place === null
      if (!place) return
      const target: RunnerCallTarget = { orgId: turn.orgId, workspaceId }
      runner = { target, workspace: (await runnerWorkspaceId(deps.runnerCalls, target, { service: SERVICE, actingFor: actingForOf(turn), startingMs: MAX_STARTING_MS, signal: abort.signal })).id }
    } catch (error) {
      if (isStopped) return
      env.logger.warn('Studio assistant: its workspace could not be reached', { event: 'studio.assistant.runner_unavailable', ...ids, reason: reasonOf(error) })
      return void (await end({ status: 'failed', errorCode: unreachableCode(error) }))
    }
    if (isStopped) return
    await place.began()
    const { target, workspace } = runner

    const limits = { signal: abort.signal, deadline: Date.now() + turn.timeoutMs }
    if (await isTextWork(env, turn)) {
      const how = await workOnTexts(env, deps, turn, runner, limits)
      if (!isStopped) await end(how)
      return
    }
    const read = await readTheDocuments(env, deps, turn, runner, limits)
    if (isStopped) return
    if (read.end) return void (await end(read.end))
    // what the documents took of the time and the cost of this answer is gone
    const left: AssistantTurn = { ...turn, maxCostUsd: turn.maxCostUsd - read.costUsd, timeoutMs: turn.timeoutMs - read.tookMs }
    if (left.maxCostUsd < LEAST_COST_USD) return void (await end({ status: 'failed', errorCode: 'cost_limit' }))
    if (left.timeoutMs < LEAST_TIME_MS) return void (await end({ status: 'failed', errorCode: 'timeout' }))
    const prompts = await promptsOf(env, turn)
    if (!prompts) return void (await end({ status: 'failed' }))

    const now = new Date(env.now())
    const ttlSeconds = Math.min(INTERNAL_AGENT_TOKEN_MAX_TTL_SECONDS, Math.ceil(left.timeoutMs / 1000) + 60)
    // bound to the chat and the answer in the same way as the token of a test agent is to its run (mcp/studio-turn.ts)
    token = (await issueInternalAgentToken(env.db, { userId: turn.userId, orgId: turn.orgId, projectId: turn.projectId, scopes: ['specs:read'], ttlSeconds, now, testTurn: { agentRunId: turn.chatId, executionId: turn.messageId } })).accessToken
    const request: SpecAgentChatRequest = {
      chatId: turn.chatId, messageId: turn.messageId, ...prompts, mcp: { url: deps.mcpUrl, token }, maxCostUsd: left.maxCostUsd, timeoutMs: left.timeoutMs, reads: { places: [] },
    }
    // before the call, so that no event is missed
    const events = deps.runnerCalls.subscribeRunner(target, EVENT, { service: SERVICE, actingFor: actingForOf(turn), signal: abort.signal })[Symbol.asyncIterator]()
    const first = events.next()
    first.catch(() => {})
    try {
      const start = await sendTurn(deps, target, workspace, request, turn, () => isStopped)
      env.logger.info('Studio assistant: the model works', { event: 'studio.assistant.running', ...ids, continued: start?.continued === true, tools_reachable: start?.toolsReachable === true })
    } catch (error) {
      if (isStopped) return void (await cancelNow())
      env.logger.warn('Studio assistant: the runner did not take the answer', { event: 'studio.assistant.refused', ...ids, reason: reasonOf(error) })
      if (error instanceof RunnerCallError && error.reason === 'runner_error') {
        if (/workspace not found/i.test(error.message)) forgetRunnerWorkspace(target.workspaceId)
        return void (await end({ status: 'failed', errorCode: 'turn_failed' }))
      }
      // it may have taken it all the same
      return void (await end({ status: 'failed', errorCode: unreachableCode(error), usage: await cancelNow() }))
    }
    const how = await follow(env, deps, left, { events, first, isStopped: () => isStopped })
    if (how === 'ended') return void (await cancelNow())
    abort.abort()
    const usage = how.toldToStop ? await cancelNow() : how.usage
    await end({ ...how, usage: usage ?? how.usage ?? null })
  } catch (error) {
    env.logger.error('Studio assistant: an answer failed', { event: 'studio.assistant.error', ...ids, error: error instanceof Error ? error.name : 'error' })
    const usage = await cancelNow()
    await end({ status: 'failed', errorCode: 'turn_failed', usage }).catch(() => {})
  } finally {
    abort.abort()
    place?.stop()
    held.delete(turn.messageId)
    if (self.lost && !isInLine) {
      env.logger.warn('Studio assistant: an answer ended because this instance shuts down', { event: 'studio.assistant.lost', ...ids })
      await end({ status: 'failed', errorCode: 'lost' }).catch(() => {})
    }
    if (token) {
      await revokeInternalAgentToken(env.db, token, new Date(env.now())).catch((error: unknown) => {
        env.logger.warn('Studio assistant: the token of an answer was not revoked (it ends by itself)', { event: 'studio.assistant.token_not_revoked', ...ids, error: error instanceof Error ? error.name : 'error' })
      })
    }
  }
}

async function sendTurn(deps: AssistantTurnsDeps, target: RunnerCallTarget, workspace: string, request: SpecAgentChatRequest, turn: AssistantTurn, isStopped: () => boolean): Promise<SpecAgentChatStart> {
  const until = Date.now() + MAX_STARTING_MS
  for (let tries = 1; ; tries++) {
    try {
      return await deps.runnerCalls.callRunner<SpecAgentChatStart>(target, 'specs:agentChatSend', [workspace, request], { service: SERVICE, actingFor: actingForOf(turn), timeoutMs: SEND_TIMEOUT_MS })
    } catch (error) {
      const isBusy = error instanceof RunnerCallError && error.reason === 'runner_error' && BUSY.test(error.message)
      // the answers of other people take the memory of the machine: this one is sent until there is room for it
      const waitsForRoom = isBusy && error.message.includes(SPEC_AGENT_CHAT_NO_ROOM) && Date.now() < until
      if (!isBusy || (tries >= BUSY_TRIES && !waitsForRoom) || isStopped()) throw error
      await sleep(deps.busyRetryMs ?? 1_000)
    }
  }
}

/** How an answer ended. `toldToStop`: the runner still works on it. */
type Ended = TurnEnd & { toldToStop?: true }

/** What an `error` event says. */
function endOfError(event: SpecAgentChatEvent): Ended {
  const usage = usageOf(event)
  if (event.error === 'canceled') return { status: 'canceled', usage }
  if (event.toolsUnreachable) return { status: 'failed', errorCode: 'tools_unreachable', usage }
  if (event.detail === SPEC_AGENT_BUDGET_ENDED) return { status: 'failed', errorCode: SPEC_AGENT_BUDGET_ENDED, usage }
  const errorCode = event.error === 'cost_limit' || event.error === 'timeout' || event.error === 'context_full' ? event.error : 'turn_failed'
  return { status: 'failed', errorCode, usage }
}

/** Writes the text of the answer as it comes, until it ends. `ended`: it was ended by somebody else, and only the runner has to hear it. */
async function follow(
  env: AssistantEnv, deps: AssistantTurnsDeps, turn: AssistantTurn, { events, first, isStopped }: { events: AsyncIterator<unknown>; first: Promise<IteratorResult<unknown>>; isStopped: () => boolean },
): Promise<Ended | 'ended'> {
  const [flushMs, statusMs, flagMs] = [deps.flushMs ?? 250, deps.statusPollMs ?? 2_000, deps.flagPollMs ?? 10_000]
  const deadline = Date.now() + turn.timeoutMs + (deps.graceMs ?? 30_000)
  const ids = { org_id: turn.orgId, chat_id: turn.chatId, message_id: turn.messageId }
  let next = first
  let [lastSeq, flushedAt, lookedAt, flagAt] = [0, 0, Date.now(), Date.now()]
  let text = ''
  /** What the answer held before a request to the model that was cut off: the next text goes after it. */
  let from: string | null = null

  /** A database that is away for a moment ends no answer: what was written or read is tried again. */
  const unlessAway = async <T>(work: () => Promise<T>, otherwise: T): Promise<T> => {
    try {
      return await work()
    } catch (error) {
      if (!isDbUnavailable(error)) throw error
      env.logger.warn('Studio assistant: the database did not answer during an answer; it is asked again', { event: 'studio.assistant.db_away', ...ids, reason: error.reason })
      return otherwise
    }
  }
  const inOrg = <T>(name: string, work: Parameters<typeof env.db.withOrg<T>>[1]) => env.db.withOrg(turn.orgId, work, { name })
  /** False when the answer has ended elsewhere. */
  const flush = async (): Promise<boolean> => {
    if (!text && from === null) return true
    const [written, after] = [text, from]
    flushedAt = Date.now()
    const stands = await unlessAway(() => inOrg('studio.assistant.append', (tx) => appendText(tx, turn.chatId, turn.messageId, written, after)), null)
    // away: the same text again with the next one
    if (stands === null) return true
    text = text.slice(written.length)
    from = null
    return stands
  }

  for (;;) {
    if (isStopped()) return 'ended'
    const now = Date.now()
    if (now >= deadline) {
      await flush()
      env.logger.warn('Studio assistant: the runner did not end an answer in its time', { event: 'studio.assistant.deadline', ...ids })
      return { status: 'failed', errorCode: 'timeout', toldToStop: true }
    }
    if (now - flagAt >= flagMs) {
      flagAt = now
      if (!deps.enabled(turn.orgId, turn.userId)) {
        await flush()
        return { status: 'canceled', errorCode: 'feature_disabled', toldToStop: true }
      }
    }
    if (now - lookedAt >= statusMs) {
      lookedAt = now
      if (!(await unlessAway(() => inOrg('studio.assistant.status', (tx) => isStreaming(tx, turn.messageId)), true))) return 'ended'
    }
    const isWaiting = text !== '' || from !== null
    if (isWaiting && now - flushedAt >= flushMs && !(await flush())) return 'ended'

    const wait = Math.min(text !== '' || from !== null ? flushMs : statusMs, flagMs, deadline - Date.now())
    const step = await Promise.race([
      next.then((result) => ({ is: 'event' as const, result }), (error: unknown) => ({ is: 'gone' as const, error })),
      sleep(wait).then(() => ({ is: 'time' as const })),
    ])
    if (step.is === 'time') continue
    if (isStopped()) return 'ended'
    if (step.is === 'gone' || step.result.done) {
      await flush()
      env.logger.warn('Studio assistant: the connection to the runner was lost', { event: 'studio.assistant.runner_lost', ...ids, reason: step.is === 'gone' ? reasonOf(step.error) : 'closed' })
      return { status: 'failed', errorCode: 'runner_unavailable', toldToStop: true }
    }
    next = events.next()
    next.catch(() => {})
    const event = specAgentChatEventOf(step.result.value)
    if (!event || event.chatId.toLowerCase() !== turn.chatId || event.messageId.toLowerCase() !== turn.messageId || event.seq <= lastSeq) continue
    lastSeq = event.seq
    if (event.kind === 'usage') {
      const usage = usageOf(event)
      if (usage) await unlessAway(() => inOrg('studio.assistant.cost', (tx) => keepCost(tx, turn.messageId, Math.max(0, usage.costUsd))), undefined)
    } else if (event.kind === 'delta') {
      text += event.text ?? ''
    } else if (event.kind === 'rewind') {
      text = ''
      from = event.text ?? ''
    } else if (event.kind === 'done' || event.kind === 'error') {
      if (!(await flush())) return 'ended'
      if (event.kind === 'error') return endOfError(event)
      // it could not look at the project, and says so: that is no answer to the person's message
      if (event.toolsUnreachable) return { status: 'failed', errorCode: 'tools_unreachable', text: event.text ?? '', usage: usageOf(event) }
      return { status: 'done', text: event.text ?? '', usage: usageOf(event) }
    }
  }
}
