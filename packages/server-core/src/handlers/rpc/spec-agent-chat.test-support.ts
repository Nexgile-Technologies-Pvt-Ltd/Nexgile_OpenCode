/**
 * The runner's side of Ask the agent against a session manager double, for its tests (spec-agent-chat.test.ts,
 * agent-helpers.test.ts): the handlers with their events, logs and probes, and a turn that the test plays.
 */
import type { BudgetEndNotice } from '@nexgile/core/types'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import type { PushTarget } from '@nexgile/shared/protocol'
import type { SpecAgentChatEvent } from '@nexgile/shared/specs/agent-chat-runner'
import type { HandlerFn, RequestContext, RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'
import { registerSpecAgentChatHandlers, type McpProbe, type SpecAgentChatHandlerOptions } from './spec-agent-chat'

export const CHAT_WORKSPACE_ID = 'ws-sag09-test'

interface Completion { sessionId: string; workspaceId: string; reason: 'complete' | 'interrupted' | 'error' | 'timeout'; finalText?: string; errorText?: string; refused?: true; mistakes?: number; budgetEnd?: BudgetEndNotice }
type Activity = (event?: unknown) => void

export interface FakeTurn {
  id: string
  message: string
  setUsage(u: Partial<{ inputTokens: number; outputTokens: number; costUsd: number }>): void
  activity(event: Record<string, unknown>): void
  finish(finalText?: string): void
  fail(): void
  endAtBudget(refused?: boolean): void
  endAtMistakes(): void
}

type Admission = 'started' | 'queued' | 'steered'

/**
 * A session manager double: each sendMessage to an idle session runs `turn`, which decides when and how the turn ends.
 * AGT-9: one to a session that processes is a steer: it is answered `steer.outcome` (the engine's admission) and kept
 * in `steers`; `steer.onSteer` may act on it (read it after the turn, say).
 */
function fakeSessions(turn: (s: FakeTurn) => void | Promise<void>) {
  const steer: { outcome: Admission; onSteer?: (id: string, message: string) => void } = { outcome: 'steered' }
  const steers: Array<{ id: string; message: string }> = []
  const processing = new Set<string>()
  const created: Array<{ workspaceId: string; options: Record<string, unknown>; internal: unknown }> = []
  const sent: Array<{ id: string; message: string }> = []
  const canceled: string[] = []
  /** The stops of `canceled` the host made by itself: the model is not told that the person cut its reply short. */
  const ownEnds: string[] = []
  const deleted: string[] = []
  /** The sessions of the workspace when the runner starts */
  const leftBehind: Array<{ id: string; workspaceId: string; name: string; hidden?: boolean }> = []
  const listeners = new Set<(e: Completion) => void>()
  const activity = new Map<string, Set<Activity>>()
  const usage = new Map<string, { inputTokens: number; outputTokens: number; costUsd: number }>()
  let n = 0
  const complete = (e: Completion) => {
    processing.delete(e.sessionId)
    for (const l of [...listeners]) l(e)
  }
  const manager = {
    async createSession(workspaceId: string, options: Record<string, unknown>, internal: unknown) {
      created.push({ workspaceId, options, internal })
      const id = `s${++n}`
      usage.set(id, { inputTokens: 0, outputTokens: 0, costUsd: 0 })
      return { id }
    },
    async sendMessage(id: string, message: string, ...rest: unknown[]) {
      const onAck = rest[5] as ((messageId: string, outcome: Admission) => void) | undefined
      sent.push({ id, message })
      if (processing.has(id)) {
        steers.push({ id, message })
        onAck?.('steer-1', steer.outcome)
        steer.onSteer?.(id, message)
        return
      }
      processing.add(id)
      onAck?.('question-1', 'started')
      await turn({
        id,
        message,
        setUsage: (u) => usage.set(id, { ...usage.get(id)!, ...u }),
        activity: (e) => { for (const l of [...(activity.get(id) ?? [])]) l(e) },
        finish: (finalText) => complete({ sessionId: id, workspaceId: CHAT_WORKSPACE_ID, reason: 'complete', finalText }),
        fail: () => complete({ sessionId: id, workspaceId: CHAT_WORKSPACE_ID, reason: 'error' }),
        /** The error limit stopped it (#2417). */
        endAtMistakes: () => complete({ sessionId: id, workspaceId: CHAT_WORKSPACE_ID, reason: 'interrupted', mistakes: 20 }),
        /** A budget in money is used up (CTL-1): before the turn, or in the middle of it. */
        endAtBudget: (refused) => complete({ sessionId: id, workspaceId: CHAT_WORKSPACE_ID, budgetEnd: { scope: 'person', work: 'all', period: 'day', amountUsd: 25, resetsAt: '2027-01-05T00:00:00.000Z', timeZone: 'UTC' }, ...(refused ? { reason: 'error', refused: true, finalText: 'A budget is used up.' } : { reason: 'interrupted', errorText: 'A budget is used up.' }) }),
      })
    },
    async cancelProcessing(id: string, _silent?: boolean, options?: { ownEnd?: boolean }) {
      canceled.push(id)
      if (options?.ownEnd) ownEnds.push(id)
      // a stop that comes before the session works stops nothing
      if (!processing.has(id)) return
      setTimeout(() => complete({ sessionId: id, workspaceId: CHAT_WORKSPACE_ID, reason: 'interrupted' }), 5)
    },
    async deleteSession(id: string) { deleted.push(id) },
    getSessions: (workspaceId?: string) => leftBehind.filter((s) => s.workspaceId === workspaceId),
    getSessionSnapshot(id: string) {
      const u = usage.get(id)
      return u ? { id, model: 'deepseek-chat', isProcessing: processing.has(id), tokenUsage: { ...u, totalTokens: u.inputTokens + u.outputTokens, contextTokens: 0 } } : null
    },
    onSessionComplete(l: (e: Completion) => void) { listeners.add(l); return () => listeners.delete(l) },
    onSessionActivity(id: string, l: Activity) {
      const set = activity.get(id) ?? new Set<Activity>()
      set.add(l)
      activity.set(id, set)
      return () => set.delete(l)
    },
  }
  return { manager: manager as unknown as HandlerDeps['sessionManager'], created, sent, canceled, ownEnds, deleted, leftBehind, steer, steers, processing }
}

export interface ChatHarnessOptions {
  /** The folder of the checkouts, for `refresh`. */
  checkouts?: string
  /** LIV-3: the times of the helpers. */
  helpers?: SpecAgentChatHandlerOptions['helpers']
  probe?: McpProbe
  pollMs?: number
  readCommit?: (folder: string) => Promise<string | null>
  /** RPO-5.1: the repositories opened on demand. */
  codeReading?: HandlerDeps['codeReading']
  /** RUN-03: clones what is not there. */
  refresh?: () => Promise<void>
  codeWaitMs?: number
}

export function chatHarness(turn: (s: FakeTurn) => void | Promise<void>, options: ChatHarnessOptions = {}) {
  const sessions = fakeSessions(turn)
  const handlers = new Map<string, HandlerFn>()
  const pushes: Array<{ channel: string; target: PushTarget; args: unknown[] }> = []
  const logs: string[] = []
  const probes: Array<{ url: string; token: string }> = []
  const server: RpcServer = {
    handle(channel, handler) { handlers.set(channel, handler) },
    push(channel, target, ...args) { pushes.push({ channel, target, args }) },
    async invokeClient() { return undefined },
    hasClientCapability() { return false },
    findClientsWithCapability() { return [] },
  }
  const log = (...a: unknown[]) => { logs.push(a.map(String).join(' ')) }
  const deps = {
    sessionManager: sessions.manager,
    oauthFlowStore: {} as HandlerDeps['oauthFlowStore'],
    platform: {
      appRootPath: '/', resourcesPath: '/', isPackaged: false, appVersion: '0.0.0-test', isDebugMode: true,
      logger: { info: log, warn: log, error: log, debug: log },
      imageProcessor: { getMetadata: async () => null, process: async () => Buffer.from('') },
    },
    ...(options.codeReading ? { codeReading: options.codeReading } : {}),
    ...(options.refresh ? { specAgentCheckouts: { workspaceRoot: options.checkouts ?? '/', repositories: () => [], refresh: options.refresh } } : {}),
  } as HandlerDeps
  const probe: McpProbe = async (mcp, timeoutMs) => {
    probes.push(mcp)
    return options.probe ? options.probe(mcp, timeoutMs) : true
  }
  registerSpecAgentChatHandlers(server, deps, { pollMs: options.pollMs ?? 20, deltaMs: 10, probe, ...(options.readCommit ? { readCommit: options.readCommit } : {}), ...(options.codeWaitMs ? { codeWaitMs: options.codeWaitMs } : {}), ...(options.helpers ? { helpers: options.helpers } : {}) })
  const ctx: RequestContext = { clientId: 'platform-conn-1', workspaceId: null, webContentsId: null }
  const call = (channel: string, ...args: unknown[]) => handlers.get(channel)!(ctx, ...args)
  const events = (messageId?: string) =>
    pushes.filter((p) => p.channel === RPC_CHANNELS.specs.AGENT_CHAT_EVENT).map((p) => p.args[1] as SpecAgentChatEvent).filter((e) => !messageId || e.messageId === messageId)
  const ended = async (messageId: string, timeoutMs = 5000): Promise<SpecAgentChatEvent> => {
    const until = Date.now() + timeoutMs
    while (Date.now() < until) {
      const e = events(messageId).find((x) => x.kind === 'done' || x.kind === 'error')
      if (e) {
        // the session is kept or removed right after the push
        await Bun.sleep(20)
        return e
      }
      await Bun.sleep(5)
    }
    throw new Error('no done or error event')
  }
  return { ...sessions, call, pushes, logs, probes, events, ended, handlers }
}
