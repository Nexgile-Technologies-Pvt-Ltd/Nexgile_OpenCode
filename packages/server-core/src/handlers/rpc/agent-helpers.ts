/**
 * LIV-3: the helpers of one Ask the agent turn (`ask_helpers`, `@nexgile/shared/specs/agent-helpers`). spec-agent-chat.ts makes
 * one of these for a turn whose request has `helpers`, asks it from the agent's tool, and has it look after the time and the
 * money whenever it does so for the turn.
 *
 * - Each helper is a hidden session of its own: fresh memory, the turn's folder, its model or the one that `helpers` names (TIM-2), Explore mode, no app memory, kept
 *   apart from every other session. It reads through one source for all helpers of the turn, with their own token, and is
 *   refused every tool that does not read (`setSessionIsHelper`). It is not offered `ask_helpers`, so it has no helpers.
 * - At most `atOnce` work at the same time, over all calls of the turn; the others wait for their turn, as they do while the
 *   machine has no memory for one more.
 * - Money: what they cost is part of what the answer cost. When 80 % of the limit is used the ones that work are told to
 *   finish, and no new one begins. They are ended as soon as the calls that go on now could take the rest, so the answer
 *   never passes its limit by more than the one call the agent writes it with.
 * - Time: a helper has 5 minutes, and ends before the agent itself has to write its answer.
 * - One that is told to finish is asked once for what it found so far. One that is ended gives what it had written.
 * - `end` stops them all with the turn. Their sessions are deleted at once; the source goes with the last of them.
 *
 * Nothing here logs a task, a title, an answer or a token.
 */
import { setSessionForSpecsAgent, setSessionIsHelper, setSessionUnwatched, setSessionVerbatim } from '@nexgile/shared/agent'
import { SPEC_AGENT_CHAT_NO_WORDS, specAgentChatLastWordsMs } from '@nexgile/shared/specs/agent-chat-runner'
import type { SpecAgentChatStep } from '@nexgile/shared/specs/agent-chat-steps'
import {
  SPEC_AGENT_HELPER_LAST_WORDS,
  SPEC_AGENT_HELPER_MAX_MS,
  SPEC_AGENT_HELPER_TOOL_PATTERNS,
  SPEC_AGENT_HELPERS_FINISH_AT,
  SPEC_AGENT_HELPERS_PER_ANSWER,
  specAgentHelperLastWordsMs,
  specAgentHelperMessage,
  specAgentHelperResult,
  specAgentHelpersSourceSlug,
  specAgentHelpersText,
  specAgentHelperTasksOf,
  type SpecAgentChatHelper,
  type SpecAgentChatHelpers,
  type SpecAgentHelperOutcome,
  type SpecAgentHelpersOver,
  type SpecAgentHelperTask,
} from '@nexgile/shared/specs/agent-helpers'
import type { ISessionManager } from '../session-manager-interface'
import { AgentSteps, type AgentToolEvent } from './agent-steps'
import { specsWork } from '../../sessions/session-manager/turn-persons'
import { keepSpecAgentSessionApart, SPEC_AGENT_SESSION_NAMES } from './spec-agent-sessions'
import { makeSpecsMcpSource, removeSpecsMcpSource } from './specs-mcp-source'
import { waitForTurnReply } from './tasks'

/** A helper with less time than this would not get to anything. */
export const HELPER_MIN_MS = 20_000
/** The helpers end so long before the agent has to write its answer. */
const HELPERS_END_BEFORE_MS = 5_000
/** The first helper of a turn makes the platform give the turn more time and money (a workflow's): so long it is waited for. */
const MORE_COMES_MS = 5_000
/** How often a helper that found no memory looks again, and for how long when no other helper works. */
const MEMORY_AGAIN_MS = 1_000
const MEMORY_WAIT_MS = 60_000
const CANCEL_AGAIN_MS = 500
const WAIT_GRACE_MS = 10_000

type HelperSessions = Pick<ISessionManager, 'bookTurn' | 'createSession' | 'sendMessage' | 'cancelProcessing' | 'deleteSession' | 'getSessionSnapshot' | 'onSessionComplete' | 'onSessionActivity' | 'setWork'>

export interface AgentHelpersOptions {
  sessions: HelperSessions
  engineWorkspaceId: string
  workspaceRoot: string
  chatId: string
  helpers: SpecAgentChatHelpers
  /** The turn's MCP address. */
  url: string
  /** The person whose question the chat answers: their budget counts for its helpers too. */
  askedBy?: string
  workingDirectory?: string
  llmConnection?: string
  model?: string
  /** What the turn may take now (it may get more while it runs), and since when it runs. */
  limits: () => { maxCostUsd: number; timeoutMs: number }
  startedAt: number
  /** What the agent itself cost so far. */
  agentCostUsd: () => number
  push: (event: { kind: 'helper'; helper: SpecAgentChatHelper } | { kind: 'step'; step: SpecAgentChatStep }) => void
  log: { info(message: string): void; warn(message: string): void }
  tag: string
  now?: () => number
  isFile?: (path: string) => boolean
  /** Tests: shorter waits. */
  maxMs?: number
  minMs?: number
  endBeforeMs?: number
  moreComesMs?: number
  memoryAgainMs?: number
  memoryWaitMs?: number
}

type EndReason = NonNullable<SpecAgentHelperOutcome['reason']>

interface Usage {
  inputTokens: number
  outputTokens: number
  costUsd: number
}

interface Helper {
  id: string
  task: SpecAgentHelperTask
  state: SpecAgentChatHelper['state']
  reason: SpecAgentChatHelper['reason']
  sessionId: string | null
  startedAt: number
  steps: AgentSteps
  /** What it wrote so far. */
  said: string
  /** It writes text, and does not work with its tools. */
  writing: boolean
  /** It is told to finish, and why; `told`: it was asked for its last words. */
  finish: 'cost' | 'time' | null
  told: boolean
  /** It is ended, and why. */
  ending: EndReason | null
  usage: Usage
  /** The largest step its cost took between two looks: what the call that goes on now may cost. */
  largestCall: number
  costSaid: number
  wake: (() => void) | null
}

const errName = (err: unknown) => (err instanceof Error ? err.name : 'error')
const sleep = (ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms).unref?.() })
const isOver = (h: Helper) => h.state === 'done' || h.state === 'failed' || h.state === 'stopped'

export class AgentHelpers {
  private readonly all: Helper[] = []
  private readonly now: () => number
  private readonly slug: string
  /** The source is made for the first helper, and goes with the turn. */
  private source: Promise<void> | null = null
  private working = 0
  private ended = false
  /** The answer has no more money, or no more time, for helpers. */
  private over: SpecAgentHelpersOver = null
  private readonly running = new Set<Promise<unknown>>()
  /** Until then memory is waited for, by all helpers together. */
  private memoryUntil: number | null = null

  constructor(private readonly o: AgentHelpersOptions) {
    this.now = o.now ?? Date.now
    this.slug = specAgentHelpersSourceSlug(o.chatId)
  }

  /** Helpers that wait or work. */
  get open(): number {
    return this.all.filter((h) => !isOver(h)).length
  }

  usage(): Usage & { toolCalls: number } {
    const sum = { inputTokens: 0, outputTokens: 0, costUsd: 0, toolCalls: 0 }
    for (const h of this.all) {
      this.measure(h)
      sum.inputTokens += h.usage.inputTokens
      sum.outputTokens += h.usage.outputTokens
      sum.costUsd += h.usage.costUsd
      sum.toolCalls += h.steps.calls
    }
    return sum
  }

  /** Whether the agent was just told to write its answer because the money is used up. */
  get moneyIsOver(): boolean {
    return this.over === 'cost'
  }

  // ── the tool ──────────────────────────────────────────────────────────────

  async ask(value: unknown): Promise<{ ok: boolean; text: string }> {
    const no = (text: string) => ({ ok: false, text })
    const tasks = specAgentHelperTasksOf(value)
    if (typeof tasks === 'string') return no(tasks)
    const left = SPEC_AGENT_HELPERS_PER_ANSWER - this.all.length
    if (tasks.length > left) {
      return no(left > 0 ? `An answer has at most ${SPEC_AGENT_HELPERS_PER_ANSWER} helpers, and ${left} ${left === 1 ? 'is' : 'are'} left: no helper was started. Put parts together.` : `This answer has had its ${SPEC_AGENT_HELPERS_PER_ANSWER} helpers: do the rest yourself.`)
    }
    const refusal = await this.roomForMore()
    if (refusal) return no(refusal)
    const asked = tasks.map((task) => this.add(task))
    for (const h of asked) this.tell(h)
    this.o.log.info(`${this.o.tag}: chat ${this.o.chatId} asked ${asked.length} helpers (at most ${this.o.helpers.atOnce} at once)`)
    const outcomes = await Promise.all(asked.map((h) => this.tracked(this.work(h))))
    // what is left is for the answer itself: the agent looks nothing up any more
    if (this.agentAndHelpers() >= this.o.limits().maxCostUsd * SPEC_AGENT_HELPERS_FINISH_AT) this.over ??= 'cost'
    return { ok: true, text: specAgentHelpersText(outcomes, this.over) }
  }

  /** Why no helper can begin now, or null. A turn that asks for its first helpers may get a workflow's time and money for it. */
  private async roomForMore(): Promise<string | null> {
    const until = this.now() + (this.o.moreComesMs ?? MORE_COMES_MS)
    for (;;) {
      const refusal = this.ended
        ? 'This answer has ended.'
        : this.agentAndHelpers() >= this.finishAt()
          ? 'This answer has used most of what it may cost, so no helper was started. Do what matters most yourself, and say what you did not get to.'
          : this.msLeft() < (this.o.minMs ?? HELPER_MIN_MS)
            ? 'There is not enough time left for helpers, so none was started. Do what matters most yourself, and say what you did not get to.'
            : null
      if (refusal === null || this.ended || this.now() >= until) return refusal
      await sleep(100)
    }
  }

  private add(task: SpecAgentHelperTask): Helper {
    const id = `h${this.all.length + 1}`
    const steps = new AgentSteps({
      helper: id,
      slug: this.slug,
      ...(this.o.workingDirectory ? { workingDirectory: this.o.workingDirectory } : {}),
      ...(this.o.isFile ? { isFile: this.o.isFile } : {}),
      // its own to-do list is nobody's: the person sees the agent's
      push: (event) => { if (event.kind === 'step') this.o.push(event) },
    })
    const h: Helper = {
      id, task, state: 'waiting', reason: null, sessionId: null, startedAt: 0, steps, said: '', writing: false, finish: null, told: false, ending: null,
      usage: { inputTokens: 0, outputTokens: 0, costUsd: 0 }, largestCall: 0, costSaid: 0, wake: null,
    }
    this.all.push(h)
    return h
  }

  private tell(h: Helper, result?: string | null): void {
    h.costSaid = h.usage.costUsd
    this.o.push({ kind: 'helper', helper: { id: h.id, title: h.task.title, state: h.state, reason: h.reason, costUsd: h.usage.costUsd, ...(result ? { result } : {}) } })
  }

  private tracked<T>(work: Promise<T>): Promise<T> {
    this.running.add(work)
    const done = () => { this.running.delete(work) }
    work.then(done, done)
    return work
  }

  // ── one helper ────────────────────────────────────────────────────────────

  private async work(h: Helper): Promise<SpecAgentHelperOutcome> {
    if (await this.placeFor(h)) {
      try {
        const { text, state, reason } = await this.run(h)
        return this.close(h, state, reason, text)
      } finally {
        this.working--
        this.wakeNext()
      }
    }
    // it never began: its place is another one's
    this.wakeNext()
    return this.close(h, h.ending === null ? 'failed' : 'stopped', h.ending ?? 'memory', '')
  }

  private close(h: Helper, state: SpecAgentHelperOutcome['state'], reason: SpecAgentHelperOutcome['reason'], said: string): SpecAgentHelperOutcome {
    const { text, cut } = specAgentHelperResult(said)
    h.state = state
    h.reason = reason
    this.tell(h, text)
    this.o.log.info(`${this.o.tag}: chat ${this.o.chatId} helper ${h.id} ${state}${reason ? ` (${reason})` : ''}${h.startedAt ? ` after ${Math.round((this.now() - h.startedAt) / 1000)} s` : ''}, cost ${h.usage.costUsd.toFixed(4)} USD, ${h.steps.calls} tool calls`)
    return { title: h.task.title, state, reason, result: text || null, cut }
  }

  /** Waits until the helper may begin: a place among those that work, and memory. False: it was ended meanwhile, or there is none. */
  private async placeFor(h: Helper): Promise<boolean> {
    for (;;) {
      if (h.ending) return false
      if (this.working < this.o.helpers.atOnce) {
        if (!this.o.sessions.bookTurn || this.o.sessions.bookTurn()) {
          this.working++
          this.memoryUntil = null
          return true
        }
        // while another helper works its memory comes back; without one it is the machine's other answers that have it
        if (this.working === 0) this.memoryUntil ??= this.now() + (this.o.memoryWaitMs ?? MEMORY_WAIT_MS)
        else this.memoryUntil = null
        if (this.memoryUntil !== null && this.now() >= this.memoryUntil) return false
        await Promise.race([sleep(this.o.memoryAgainMs ?? MEMORY_AGAIN_MS), this.woken(h)])
      } else await this.woken(h)
    }
  }

  /** The connection and the model of a helper: those that the platform named for helpers, else the answer's. */
  private theirModel(): { llmConnection?: string; model?: string } {
    const { llmConnection, model } = this.o.helpers.model ? this.o.helpers : this.o
    return { ...(llmConnection ? { llmConnection } : {}), ...(model ? { model } : {}) }
  }

  private woken(h: Helper): Promise<void> {
    return new Promise((resolve) => { h.wake = resolve })
  }

  private wake(h: Helper): void {
    const { wake } = h
    h.wake = null
    wake?.()
  }

  /** The one that waits the longest goes first. */
  private wakeNext(): void {
    const next = this.all.find((h) => h.wake !== null)
    if (next) this.wake(next)
  }

  private async run(h: Helper): Promise<{ text: string; state: SpecAgentHelperOutcome['state']; reason: SpecAgentHelperOutcome['reason'] }> {
    const { sessions } = this.o
    let failure: unknown = null
    let reply = ''
    let off = () => {}
    try {
      this.source ??= this.makeSource()
      await this.source
      if (h.ending) return { text: '', state: 'stopped', reason: h.ending }
      const { id } = await sessions.createSession(
        this.o.engineWorkspaceId,
        {
          name: `${SPEC_AGENT_SESSION_NAMES.helper}${this.o.chatId}`,
          hidden: true,
          unattended: true,
          permissionMode: 'safe',
          enabledSourceSlugs: [this.slug],
          memoryEnabled: false,
          workingDirectory: this.o.workingDirectory ?? 'none',
          ...this.theirModel(),
        },
        { emitCreatedEvent: false },
      )
      h.sessionId = id
      // before its first message: which tools it has, and what a call may do, is judged by these
      setSessionIsHelper(id, { source: this.slug })
      setSessionUnwatched(id, true)
      sessions.setWork?.(id, specsWork(this.o.askedBy))
      setSessionForSpecsAgent(id, true)
      keepSpecAgentSessionApart(id, true)
      setSessionVerbatim(id, true)
      if (h.ending) return { text: '', state: 'stopped', reason: h.ending }
      h.startedAt = this.now()
      h.state = 'running'
      this.tell(h)
      off = this.listen(h, id)
      const leftMs = () => this.msLeftOf(h) + WAIT_GRACE_MS
      const ask = (message: string) => {
        const waitMs = Math.max(1, leftMs())
        return waitForTurnReply(sessions, id, () => sessions.sendMessage(id, message), { idleMs: waitMs, maxMs: waitMs, leftMs, mayGoOn: () => h.ending === null && h.finish === null })
      }
      reply = await ask(specAgentHelperMessage(this.o.helpers.prompt, h.task)).catch((err: unknown) => {
        if (!h.told || h.ending) throw err
        return ask(SPEC_AGENT_HELPER_LAST_WORDS)
      })
      // it ended with its last tool call: once more, for the words
      if (!reply.trim() && !h.said.trim() && !h.told && !h.ending && h.steps.calls > 0) reply = await ask(SPEC_AGENT_CHAT_NO_WORDS).catch(() => '')
    } catch (err) {
      failure = err
    } finally {
      off()
      h.steps.close(h.ending || failure !== null ? 'stopped' : 'done')
      await this.letGo(h)
    }
    if (h.ending) return { text: h.ending === 'person' || h.ending === 'answer' ? '' : h.said, state: 'stopped', reason: h.ending }
    const text = reply.trim() ? reply : h.said
    if (failure !== null) {
      this.o.log.warn(`${this.o.tag}: chat ${this.o.chatId} helper ${h.id} broke off: ${errName(failure)}`)
      return { text: h.said, state: 'failed', reason: 'error' }
    }
    return text.trim() ? { text, state: 'done', reason: h.told ? h.finish : null } : { text: '', state: 'failed', reason: 'empty' }
  }

  private listen(h: Helper, sessionId: string): () => void {
    let paragraph = false
    /** What it had said when the model began what it writes now: a request that is cut off is sent again from there. */
    let begun: { said: string; paragraph: boolean } | null = null
    return this.o.sessions.onSessionActivity(sessionId, (event) => {
      const e = (event ?? {}) as AgentToolEvent & { type?: string; text?: unknown; parentToolUseId?: unknown }
      if (e.parentToolUseId || h.ending) return
      if (e.type === 'tool_start') {
        h.steps.started(e)
        h.writing = false
        begun = null
        paragraph = true
        // it wrote when it was told to finish, and goes back to its tools
        if (h.finish) void this.lastWords(h)
      } else if (e.type === 'tool_result') {
        h.steps.finished(e)
        h.writing = false
      } else if (e.type === 'retry') {
        if (begun) ({ said: h.said, paragraph } = begun)
        begun = null
      } else if (e.type === 'text_delta' && typeof e.text === 'string' && e.text) {
        begun ??= { said: h.said, paragraph }
        h.writing = true
        h.said += `${paragraph && h.said ? '\n\n' : ''}${e.text}`
        paragraph = false
      }
    })
  }

  private makeSource(): Promise<void> {
    const { workspaceRoot, url, helpers, log, tag } = this.o
    return makeSpecsMcpSource(workspaceRoot, this.slug, { url, token: helpers.token }, { name: 'Specs (helpers)', icon: '🔎', patterns: SPEC_AGENT_HELPER_TOOL_PATTERNS }, this.now(), log, tag)
  }

  /** What it used is noted, and its session goes. */
  private async letGo(h: Helper): Promise<void> {
    this.measure(h)
    const id = h.sessionId
    if (id === null) return
    h.sessionId = null
    try {
      await this.o.sessions.deleteSession(id)
    } catch (err) {
      this.o.log.warn(`${this.o.tag}: chat ${this.o.chatId} helper ${h.id} session ${id} not deleted: ${errName(err)}`)
    }
    // only now: until it is gone it keeps to what a helper may do
    setSessionUnwatched(id, false)
    setSessionForSpecsAgent(id, false)
    setSessionVerbatim(id, false)
    keepSpecAgentSessionApart(id, false)
    setSessionIsHelper(id, null)
  }

  // ── time and money ────────────────────────────────────────────────────────

  private measure(h: Helper): void {
    if (h.sessionId === null) return
    const used = this.o.sessions.getSessionSnapshot(h.sessionId)?.tokenUsage
    if (!used) return
    const costUsd = Math.max(h.usage.costUsd, used.costUsd ?? 0)
    h.largestCall = Math.max(h.largestCall, costUsd - h.usage.costUsd)
    h.usage = { inputTokens: used.inputTokens ?? 0, outputTokens: used.outputTokens ?? 0, costUsd }
  }

  private agentAndHelpers(): number {
    return this.o.agentCostUsd() + this.usage().costUsd
  }

  /** What the calls that go on now may still cost. */
  private callsNow(): number {
    return this.all.reduce((sum, h) => sum + (h.state === 'running' ? h.largestCall : 0), 0)
  }

  /** From this cost on the helpers finish: 80 % of the limit, or earlier when one more round of their calls would reach it. */
  private finishAt(): number {
    const max = this.o.limits().maxCostUsd
    return Math.max(max / 2, Math.min(max * SPEC_AGENT_HELPERS_FINISH_AT, max - 2 * this.callsNow()))
  }

  /** How long helpers may work, from now: until shortly before the agent has to write its answer. */
  private msLeft(): number {
    const { timeoutMs } = this.o.limits()
    return this.o.startedAt + timeoutMs - specAgentChatLastWordsMs(timeoutMs) - (this.o.endBeforeMs ?? HELPERS_END_BEFORE_MS) - this.now()
  }

  private msLeftOf(h: Helper): number {
    return Math.min(h.startedAt + (this.o.maxMs ?? SPEC_AGENT_HELPER_MAX_MS) - this.now(), this.msLeft())
  }

  /** Looks after the helpers; called as often as the turn's own cost is read. */
  watch(): void {
    if (this.open === 0) return
    const total = this.agentAndHelpers()
    for (const h of this.all) if (h.state === 'running' && h.usage.costUsd > h.costSaid) this.tell(h)
    const max = this.o.limits().maxCostUsd
    if (total + this.callsNow() >= max) this.endAll('cost')
    else if (total >= this.finishAt()) {
      for (const h of this.all) {
        if (h.state === 'waiting') this.endOne(h, 'cost')
        else this.finish(h, 'cost')
      }
    }
    if (this.msLeft() <= 0) this.endAll('time')
    for (const h of this.all) {
      if (h.state !== 'running' || h.ending) continue
      const left = this.msLeftOf(h)
      if (left <= 0) this.endOne(h, 'time')
      else if (left <= specAgentHelperLastWordsMs(left + this.now() - h.startedAt)) this.finish(h, 'time')
    }
  }

  /** The helper is to write down what it has. One that writes already is left alone. */
  private finish(h: Helper, reason: 'cost' | 'time'): void {
    if (h.state !== 'running' || h.finish || h.ending) return
    h.finish = reason
    if (!h.writing) void this.lastWords(h)
  }

  private async lastWords(h: Helper): Promise<void> {
    if (h.told || h.ending || h.sessionId === null) return
    h.told = true
    h.steps.close('stopped')
    await this.cancel(h)
  }

  private async cancel(h: Helper): Promise<void> {
    const id = h.sessionId
    if (id === null) return
    try {
      await this.o.sessions.cancelProcessing(id, true)
    } catch (err) {
      this.o.log.warn(`${this.o.tag}: chat ${this.o.chatId} could not stop helper ${h.id}: ${errName(err)}`)
    }
  }

  private endOne(h: Helper, reason: EndReason): boolean {
    if (isOver(h) || h.ending) return false
    h.ending = reason
    this.wake(h)
    void this.cancelUntilGone(h)
    return true
  }

  /** A stop that comes before the session began to work stops nothing, so it is said again until the session is gone. */
  private async cancelUntilGone(h: Helper): Promise<void> {
    for (let i = 0; i < 20 && !isOver(h); i++) {
      await this.cancel(h)
      await sleep(CANCEL_AGAIN_MS)
    }
  }

  /** The person stops one helper: the agent is told so, and goes on without it. */
  stop(id: string): boolean {
    const h = this.all.find((x) => x.id === id)
    return h !== undefined && this.endOne(h, 'person')
  }

  /** The answer has no more money or time for helpers: the agent gets what they have, and writes. */
  endAll(reason: 'cost' | 'time'): void {
    this.over ??= reason
    for (const h of this.all) this.endOne(h, reason)
  }

  /** The turn ends, however it does: no helper works on, and nothing of them stays. Resolves once they are gone. */
  async end(): Promise<void> {
    this.ended = true
    for (const h of this.all) this.endOne(h, 'answer')
    await Promise.allSettled([...this.running])
    if (this.source === null) return
    await this.source.catch(() => {})
    this.source = null
    await removeSpecsMcpSource(this.o.workspaceRoot, this.slug, this.o.log, this.o.tag).catch((err: unknown) => this.o.log.warn(`${this.o.tag}: chat ${this.o.chatId} the helpers' source was not removed: ${errName(err)}`))
  }
}
