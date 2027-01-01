/**
 * Ask the agent on a project's agent runner (SAG-09 step 3). platform-api's `specs-agent` service (PLT-15's
 * `callRunner`, the only caller: the cloud table marks these channels `callers: 'platform'`) runs one chat turn:
 *
 * - `specs:agentChatSend` (workspaceId, SpecAgentChatRequest) → `{ sessionId, continued, toolsReachable }` once the
 *   turn runs. The turn runs in a hidden, unattended session in Explore mode (`permissionMode: 'safe'`: the agent
 *   reads, never writes), memory off, in the checkouts folder when the project has repositories.
 * - The Specs tools: with `mcp`, the runner first asks `mcp.url` to `initialize` with the token (5 s). When it answers,
 *   the chat gets one source of its own, `specs-chat-<the chat id's last 12 hex digits>` (`type: 'mcp'`, HTTP,
 *   `authType: 'bearer'`), the token stored as its `source_bearer` credential, and a `permissions.json` whose
 *   `allowedMcpPatterns` let Explore mode call only tools named `list_…`, `get_…`, `read_…` and `search_…` and AGT-2's
 *   suggestions-only write tools by exact name (`SPEC_AGENT_CHAT_WRITE_TOOLS`; the app scopes them to
 *   `mcp__<slug>__`); files and commands stay read-only; the session's `enabledSourceSlugs` is that slug alone, so no
 *   other source joins.
 *   When it does not answer, or without `mcp`, the session has no source, gets `promptWithoutTools`, and the events say
 *   `toolsUnreachable`.
 * - The session is kept for `idleMs` (30 minutes) after the turn: a follow-up gets `followUp` in it and its token
 *   replaces the stored one (the MCP connection reconnects with it). Then the session, the source and the credential
 *   are removed; a session whose tools changed (reachable then, not now, or the other way), or whose connection or
 *   model changed (AGT-7: the chat chose another, or its model is no longer allowed), is replaced at once, as is one that
 *   read a file its model may not have any more (SRC-15: `fresh`), and a turn that failed removes its session. Sources a runner left behind (it restarted) are removed at the first turn.
 * - The session's cost is read every 2 seconds; at `maxCostUsd` (this turn's cost: a kept session's earlier turns do
 *   not count), at `timeoutMs`, or on `specs:agentChatCancel` the turn is stopped.
 * - `specs:agentChatEvent` (workspaceId, SpecAgentChatEvent) goes to the connection that asked, never to other clients:
 *   `delta` events with the text written so far (every 100 ms at most; sub-agents' text is left out, a tool call starts
 *   a new paragraph), then `done` with the whole final answer, its usage and the commit of each repository it was
 *   asked about and of each it opened on demand (RPO-5.1), and what the code blocks of the answer have that the files
 *   they stand beside do not (quoted-code.ts), or `error`.
 * - LIV-1: beside the text, at once, `step` when the main agent starts something with a tool and when that ends, and `todo`
 *   with its whole to-do list whenever it changed (agent-steps.ts). What still goes on when the turn ends has ended then.
 * - An answer that ends at the model's output limit is asked to go on (`waitForTurnReply`), in the same answer and
 *   within its limits; one that still says nothing is `turn_failed`, never an empty `done`. One that ended after tool calls
 *   without a word is asked once for its words (`SPEC_AGENT_CHAT_NO_WORDS`).
 * - RPO-5.1: what a chat opened on demand (`codeReading:open`, session `chat:<id>`) stays open while its session is kept.
 * - GRN-2: once a call of the main agent to `ask_questions` succeeded (the platform stored the Questions card on the
 *   answer), the turn is stopped and ends `done` with the text written before the call: the person answers the card
 *   in their next message, in the same session.
 * - Memory: each turn has a process of its own. When the machine has no room for one more beside those that work, the turn
 *   is refused before its session is made (`SPEC_AGENT_CHAT_NO_ROOM`), and the platform sends it again until there is.
 * - AGT-9: `specs:agentChatCancel` (workspaceId, chatId, messageId?) stops only the turn of that answer when it names
 *   one (a stop that comes late never ends the chat's next turn). RPO-7.2: it answers `{ stopped, usage? }`, what that
 *   turn used, also when the turn had ended already: the platform may have stopped listening before the event came.
 * - RPO-7.2: with `reads` the session is kept to those places of one repository for this turn
 *   (`setSessionReadScope`): one area of a long recovery run never reads another area's code. When that repository is
 *   not here, since its clone failed, the turn is refused before the model is asked (`SPEC_AGENT_CHAT_CODE_MISSING`), and
 *   with other words while the clone still goes on (`SPEC_AGENT_CHAT_CODE_COMING`): the platform sends it again.
 * - AGT-9: `specs:agentChatSteer` (workspaceId, SpecAgentChatSteer) → `{ steered }` gives a message the person sent
 *   while the answer streams to the running turn's session (the engine's `steer`). The engine delivers it into the
 *   turn, or, when the turn cannot take it now, reads it in the same session right after; either way the answer ends
 *   when the session is idle, and when it read one that way, the answer is the final text of each part. `steered` is
 *   false (nothing sent) when no turn of that answer runs here, it is ending, it asked its questions, or the session
 *   was idle by the time the message reached it (that turn is stopped at once: the platform keeps the message waiting).
 * - #1346: `specs:agentChatLimits` (workspaceId, SpecAgentChatLimits) → `{ set }` gives the running turn more time and cost,
 *   counted from its start: its agent took a skill that needs them. Never less than it has; `set` is false when no turn of
 *   that answer runs here, or when it is ending already (it was asked for its last words, say).
 *
 * - LIV-3: with `helpers` the agent is offered `ask_helpers`: up to four sessions that only read look into parts of its work
 *   at the same time (agent-helpers.ts). `helper` events say what each one is doing, their `step` events carry its id, and what
 *   they cost and use is in the turn's usage. They end with the turn, however it ends. When their money is used up the agent
 *   has one more request, for the answer itself. `specs:agentChatHelperStop` (workspaceId, SpecAgentChatHelperStop) →
 *   `{ stopped }` ends one of them. A kept session whose turns had helpers, or had none, is not used the other way.
 *
 * - TIM-1: a turn with `part` is one of several of the same answer: shortly before its time or its money is over it ends after the
 *   tool call that goes on (`endPart`), with `partOver`, instead of being asked for its last words.
 *
 * Logs carry the chat id, session id, outcome, duration and cost; never a prompt, a token or an answer.
 */
import { execFile } from 'child_process'
import { existsSync, statSync } from 'fs'
import { join } from 'path'
import { programOnPath } from '@nexgile/session-tools-core/program-on-path'
import { setSessionForSpecsAgent, setSessionHelpers, setSessionReadScope, setSessionUnwatched, setSessionVerbatim, type SessionReadScope } from '@nexgile/shared/agent'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import { getSessionPath } from '@nexgile/shared/sessions'
import {
  checkSpecAgentChatLimits,
  checkSpecAgentChatRequest,
  checkSpecAgentChatSteer,
  isSpecAgentChatAskTool,
  SPEC_AGENT_CHAT_CODE_COMING,
  SPEC_AGENT_CHAT_CODE_MISSING,
  SPEC_AGENT_CHAT_IDLE_MS,
  SPEC_AGENT_CHAT_LAST_WORDS,
  SPEC_AGENT_CHAT_NO_WORDS,
  SPEC_AGENT_CHAT_NO_ROOM,
  SPEC_AGENT_CHAT_REPLY_MAX_CHARS,
  SPEC_AGENT_CHAT_TOOL_PATTERNS,
  specAgentChatLastWordsMs,
  specAgentChatSourceSlug,
  type SpecAgentChatError,
  type SpecAgentChatEvent,
  type SpecAgentChatLimits,
  type SpecAgentChatLimitsSet,
  type SpecAgentChatRequest,
  type SpecAgentChatStart,
  type SpecAgentChatSteered,
  type SpecAgentChatStopped,
  type SpecAgentChatUsage,
  saysModelAway,
  SPEC_AGENT_BUDGET_ENDED,
  SPEC_AGENT_MISTAKES,
  SPEC_AGENT_MODEL_AWAY,
} from '@nexgile/shared/specs/agent-chat-runner'
import { checkSpecAgentChatHelperStop, specAgentHelpersSourceSlug, type SpecAgentChatHelperStopped } from '@nexgile/shared/specs/agent-helpers'
import { pushTyped, type RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'
import type { ISessionManager, MessageAdmission } from '../session-manager-interface'
import { AgentHelpers, type AgentHelpersOptions } from './agent-helpers'
import { AgentSteps, type AgentToolEvent } from './agent-steps'
import { quotedCodeDifferences } from './quoted-code'
import { personBehind } from '../message-author'
import { specsWork } from '../../sessions/session-manager/turn-persons'
import { keepSpecAgentSessionApart, SPEC_AGENT_SESSION_NAMES, sweepSpecAgentSessions } from './spec-agent-sessions'
import { makeSpecsMcpSource, probeSpecsMcp, removeSpecsMcpSource, saveSpecsMcpToken, SPECS_MCP_PROBE_MS, sweepSpecsMcpSources, type McpProbe } from './specs-mcp-source'
import { TurnEndedAtBudget, TurnEndedAtMistakes, waitForTurnReply } from './tasks'

export { probeSpecsMcp, type McpProbe }

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.specs.AGENT_CHAT_SEND,
  RPC_CHANNELS.specs.AGENT_CHAT_CANCEL,
  RPC_CHANNELS.specs.AGENT_CHAT_STEER,
  RPC_CHANNELS.specs.AGENT_CHAT_LIMITS,
  RPC_CHANNELS.specs.AGENT_CHAT_HELPER_STOP,
] as const

/** How often the running session's cost is read. */
export const AGENT_CHAT_COST_POLL_MS = 2_000
/** Text deltas are pushed at most this often. */
export const AGENT_CHAT_DELTA_MS = 100
/** How long the MCP check may take. */
export const AGENT_CHAT_PROBE_MS = SPECS_MCP_PROBE_MS
/** How long a cancel waits for the stopped turn to end, so that it can say what the turn used. */
const STOPPED_USAGE_MS = 5_000
/** How long a turn that may read one repository waits for its clone when it is not there. The caller waits a minute for the start. */
const CODE_WAIT_MS = 30_000
/** Extra time `waitForTurnReply` gives a turn after `timeoutMs` (the turn's own timer stops it first). */
const WAIT_GRACE_MS = 10_000
const SOURCE_PREFIX = 'specs-chat-'
const HELPERS_SOURCE_PREFIX = 'specs-help-'

type ChatSessions = Pick<ISessionManager, 'bookTurn' | 'createSession' | 'sendMessage' | 'cancelProcessing' | 'deleteSession' | 'getSessions' | 'getSessionSnapshot' | 'onSessionComplete' | 'onSessionActivity' | 'setWork'>

/** `HEAD` of a checkout, or null when it cannot be read. */
export type CommitReader = (folder: string) => Promise<string | null>

export interface SpecAgentChatHandlerOptions {
  /** Cost read interval; tests pass a short one. */
  pollMs?: number
  deltaMs?: number
  now?: () => number
  probe?: McpProbe
  readCommit?: CommitReader
  /** Whether a file of the checkouts is there; tests give one of their own. */
  isFile?: (path: string) => boolean
  /** How long a turn waits for the clone of the repository that it may read. */
  codeWaitMs?: number
  /** LIV-3: shorter times of the helpers, for tests. */
  helpers?: Pick<AgentHelpersOptions, 'maxMs' | 'minMs' | 'endBeforeMs' | 'moreComesMs' | 'memoryAgainMs' | 'memoryWaitMs'>
}

interface RunningTurn {
  messageId: string
  /** TIM-1: the part of a longer answer that it began as. */
  part: number | undefined
  start: SpecAgentChatStart
  stop(reason: Exclude<SpecAgentChatError, 'turn_failed' | 'context_full'>): Promise<void>
  /** RPO-7.2: what the turn used, once it ended. */
  ended: Promise<SpecAgentChatUsage>
  usageNow(): SpecAgentChatUsage
  /** AGT-9: gives a message to the turn's session; false when the turn can no longer take it (nothing stays sent). */
  steer(text: string): Promise<boolean>
  /** #1346: more time and cost for the turn; false when it is ending already. */
  extend(limits: Pick<SpecAgentChatLimits, 'maxCostUsd' | 'timeoutMs' | 'part'>): boolean
  /** LIV-3: ends one helper; false when there is none of that id that still works. */
  stopHelper(id: string): boolean
}

interface KeptChat {
  chatId: string
  workspaceRoot: string
  sessionId: string
  /** The chat's source while its tools are reachable; null for a session without tools. */
  slug: string | null
  /** AGT-7: the connection and model the session was made with (null: the workspace's default); another one makes a new session. */
  llmConnection: string | null
  model: string | null
  /** LIV-3: its agent was offered helpers: the tools of a session stay as they are. */
  helpers: boolean
  idle: ReturnType<typeof setTimeout> | null
  running: RunningTurn | null
  /** RPO-7.2: the last answer that ended here, and what it used. */
  last: { messageId: string; part: number | undefined; usage: SpecAgentChatUsage } | null
}

/** Chats whose session this runner keeps, by chat id (one registration per server). */
let keptChats: ReadonlyMap<string, KeptChat> | null = null

/** RUN-08 and tests: chats whose session is kept now, and how many of them run a turn. */
export function specAgentChatSessions(): { kept: number; running: number } {
  const all = [...(keptChats?.values() ?? [])]
  return { kept: all.length, running: all.filter((c) => c.running).length }
}

/** `git rev-parse HEAD` in the folder (5 s), the 40 or 64 hex digits, else null. */
export const readGitCommit: CommitReader = (folder) =>
  new Promise((resolve) => {
    if (!existsSync(join(folder, '.git'))) return resolve(null)
    execFile(programOnPath('git'), ['-C', folder, 'rev-parse', 'HEAD'], { timeout: 5_000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }, (err, stdout) => {
      const commit = String(stdout ?? '').trim()
      resolve(!err && /^[0-9a-f]{40}([0-9a-f]{24})?$/.test(commit) ? commit : null)
    })
  })

/** A short code for a failed turn, never the error's text (which may quote the model or a provider). */
function failureDetail(err: unknown): string {
  if (err instanceof TurnEndedAtBudget) return SPEC_AGENT_BUDGET_ENDED
  if (err instanceof TurnEndedAtMistakes) return SPEC_AGENT_MISTAKES
  const message = err instanceof Error ? err.message : ''
  if (/stalled/i.test(message)) return 'turn_stalled'
  if (/timed out/i.test(message)) return 'turn_timeout'
  if (/stopped/i.test(message)) return 'turn_stopped'
  return 'turn_error'
}

/** The chat as a reader of repositories that are opened on demand. */
const readingSession = (chatId: string) => `chat:${chatId}`

const isFolder = (path: string) => existsSync(path) && statSync(path).isDirectory()

/** RPO-7.2: the checkout of the one repository that the turn may read; null: it reads none, or whatever is there. */
const checkoutOf = (req: SpecAgentChatRequest): string | null => (req.workingDirectory && req.reads?.repository ? join(req.workingDirectory, ...req.reads.repository.split('/')) : null)

/** RPO-7.2: the places of the turn, in the checkout of its repository; what the session saved itself stays readable. */
const readScopeOf = (req: SpecAgentChatRequest, kept: Pick<KeptChat, 'workspaceRoot' | 'sessionId' | 'slug'>): SessionReadScope => ({
  folder: checkoutOf(req),
  places: req.reads?.places ?? [],
  own: [getSessionPath(kept.workspaceRoot, kept.sessionId)],
  source: kept.slug,
})

const errName = (err: unknown) => (err instanceof Error ? err.name : 'error')

export function registerSpecAgentChatHandlers(server: RpcServer, deps: HandlerDeps, options: SpecAgentChatHandlerOptions = {}): void {
  const log = deps.platform.logger
  const sessions = deps.sessionManager as ChatSessions
  const pollMs = options.pollMs ?? AGENT_CHAT_COST_POLL_MS
  const deltaMs = options.deltaMs ?? AGENT_CHAT_DELTA_MS
  const now = options.now ?? Date.now
  const probe = options.probe ?? probeSpecsMcp
  const readCommit = options.readCommit ?? readGitCommit
  const codeWaitMs = options.codeWaitMs ?? CODE_WAIT_MS
  const chats = new Map<string, KeptChat>()
  keptChats = chats
  /** Turns being set up (the probe, the source, the session), by chat id. */
  const starting = new Map<string, { messageId: string; part: number | undefined; promise: Promise<SpecAgentChatStart> }>()
  /** Chats canceled while their turn was set up: no turn runs for them. */
  const canceledWhileStarting = new Set<string>()
  /** Workspace folders whose leftover chat sources were removed. */
  const swept = new Set<string>()

  // ── the chat's source ─────────────────────────────────────────────────────

  const TAG = 'SPECS_AGENT_CHAT'
  const removeSource = (root: string, slug: string) => removeSpecsMcpSource(root, slug, log, TAG)
  const saveToken = saveSpecsMcpToken

  /** Removes `specs-chat-*` sources and chat sessions no kept chat uses (left by a runner that stopped while it kept them). */
  async function sweep(root: string, engineWorkspaceId: string): Promise<void> {
    if (swept.has(root)) return
    swept.add(root)
    const inUse = (name: string) => [...chats.values()].some((c) => c.slug === name) || [...starting.keys()].some((id) => specAgentChatSourceSlug(id) === name)
    const kept = (sessionId: string) => [...chats.values()].some((c) => c.sessionId === sessionId)
    await sweepSpecAgentSessions(sessions, engineWorkspaceId, [SPEC_AGENT_SESSION_NAMES.chat, SPEC_AGENT_SESSION_NAMES.helper], kept, log, TAG)
    await sweepSpecsMcpSources(root, SOURCE_PREFIX, inUse, log, TAG)
    await sweepSpecsMcpSources(root, HELPERS_SOURCE_PREFIX, (name) => [...chats.keys()].some((id) => specAgentHelpersSourceSlug(id) === name), log, TAG)
  }

  /** The chat's MCP source: config, read-only tool patterns, and the token. A source of that name left over is replaced. */
  const makeSource = (root: string, slug: string, mcp: { url: string; token: string }) =>
    makeSpecsMcpSource(root, slug, mcp, { name: 'Specs (Ask the agent)', icon: '💬', patterns: SPEC_AGENT_CHAT_TOOL_PATTERNS }, now(), log, TAG)

  /** Removes a kept chat's session and source (idle, failed, or replaced). */
  async function close(kept: KeptChat): Promise<void> {
    if (kept.idle) clearTimeout(kept.idle)
    kept.idle = null
    if (chats.get(kept.chatId) === kept) chats.delete(kept.chatId)
    deps.codeReading?.release(readingSession(kept.chatId))
    setSessionUnwatched(kept.sessionId, false)
    setSessionForSpecsAgent(kept.sessionId, false)
    setSessionVerbatim(kept.sessionId, false)
    setSessionReadScope(kept.sessionId, null)
    setSessionHelpers(kept.sessionId, null)
    try {
      await sessions.deleteSession(kept.sessionId)
    } catch (err) {
      log.warn(`SPECS_AGENT_CHAT: chat ${kept.chatId} session ${kept.sessionId} not deleted: ${errName(err)}`)
    }
    keepSpecAgentSessionApart(kept.sessionId, false)
    if (kept.slug) {
      try {
        await removeSource(kept.workspaceRoot, kept.slug)
      } catch (err) {
        log.warn(`SPECS_AGENT_CHAT: chat ${kept.chatId} source not removed: ${errName(err)}`)
      }
    }
    log.info(`SPECS_AGENT_CHAT: chat ${kept.chatId} session ${kept.sessionId} closed`)
  }

  function keepIdle(kept: KeptChat, idleMs: number): void {
    if (kept.idle) clearTimeout(kept.idle)
    kept.idle = setTimeout(() => {
      if (kept.running) return
      void close(kept)
    }, idleMs)
    kept.idle.unref?.()
  }

  // ── a turn ────────────────────────────────────────────────────────────────

  server.handle(RPC_CHANNELS.specs.AGENT_CHAT_SEND, async (ctx, workspaceId: string, raw: unknown): Promise<SpecAgentChatStart> => {
    const workspace = getWorkspaceByNameOrId(workspaceId)
    if (!workspace) throw new Error(`Workspace not found: ${workspaceId}`)
    const req = checkSpecAgentChatRequest(raw)
    const running = chats.get(req.chatId)?.running
    if (running) {
      // platform-api delivers at least once: the same answer again is the same turn
      if (running.messageId === req.messageId && running.part === req.part) return running.start
      throw new Error('A turn of this chat is still running.')
    }
    const pending = starting.get(req.chatId)
    if (pending) {
      if (pending.messageId === req.messageId && pending.part === req.part) return pending.promise
      throw new Error('A turn of this chat is still running.')
    }
    if (req.workingDirectory && !isFolder(req.workingDirectory)) {
      throw new Error('The chat\'s working directory does not exist on this runner.')
    }
    canceledWhileStarting.delete(req.chatId)
    const promise = startTurn(ctx.clientId, workspace.id, workspace.rootPath, workspaceId, req, personBehind(ctx.principal))
    starting.set(req.chatId, { messageId: req.messageId, part: req.part, promise })
    try {
      return await promise
    } finally {
      starting.delete(req.chatId)
      canceledWhileStarting.delete(req.chatId)
    }
  })

  /**
   * RPO-7.2: why a turn cannot read its code, or null when the code is here. What failed before is tried again, for a
   * moment: the clone of a repository that the workspace keeps (a large one takes minutes: it is still coming then), or that
   * of one it opens on demand; the agent itself waits for one of those that takes longer.
   */
  async function codeNotHere(req: SpecAgentChatRequest): Promise<string | null> {
    const folder = checkoutOf(req)
    if (!folder || isFolder(folder)) return null
    const soon = <T>(work: Promise<T>): Promise<T | 'later'> => {
      work.catch(() => {})
      return Promise.race([work, new Promise<'later'>((resolve) => setTimeout(() => resolve('later'), codeWaitMs).unref?.())])
    }
    try {
      const opened = deps.codeReading ? await soon(deps.codeReading.openAt(folder, readingSession(req.chatId))) : null
      if (opened) return opened === 'later' || opened.ok ? null : SPEC_AGENT_CHAT_CODE_MISSING
      if (deps.specAgentCheckouts?.refresh && (await soon(deps.specAgentCheckouts.refresh())) === 'later' && !isFolder(folder)) return SPEC_AGENT_CHAT_CODE_COMING
    } catch (err) {
      log.warn(`SPECS_AGENT_CHAT: chat ${req.chatId} its repository was not fetched: ${errName(err)}`)
    }
    return isFolder(folder) ? null : SPEC_AGENT_CHAT_CODE_MISSING
  }

  async function startTurn(clientId: string, engineWorkspaceId: string, root: string, workspaceId: string, req: SpecAgentChatRequest, askedBy: string | undefined): Promise<SpecAgentChatStart> {
    await sweep(root, engineWorkspaceId)
    const missing = await codeNotHere(req)
    if (missing) throw new Error(missing)
    const reachable = req.mcp ? await probe(req.mcp, AGENT_CHAT_PROBE_MS) : false
    const canceled = () => new Error('The chat turn was canceled before it started.')
    if (canceledWhileStarting.has(req.chatId)) throw canceled()
    if (sessions.bookTurn && !sessions.bookTurn()) {
      log.info(`SPECS_AGENT_CHAT: chat ${req.chatId} waits: the memory is taken by the turns that work now`)
      throw new Error(SPEC_AGENT_CHAT_NO_ROOM)
    }

    let kept = chats.get(req.chatId)
    let continued = false
    const sameModel = kept !== undefined && kept.llmConnection === (req.llmConnection ?? null) && kept.model === (req.model ?? null)
    const hasHelpers = reachable && req.helpers !== undefined
    if (kept && (kept.slug !== null) === reachable && kept.helpers === hasHelpers && kept.workspaceRoot === root && sameModel && !req.fresh) {
      if (kept.idle) clearTimeout(kept.idle)
      kept.idle = null
      // the follow-up's token replaces the last turn's (revoked when that turn ended); the MCP connection reconnects
      if (reachable && kept.slug && req.mcp) await saveToken(root, kept.slug, req.mcp.token)
      continued = true
    } else {
      if (kept) await close(kept)
      const slug = reachable ? specAgentChatSourceSlug(req.chatId) : null
      if (slug && req.mcp) await makeSource(root, slug, req.mcp)
      let session: { id: string }
      try {
        session = await sessions.createSession(
          engineWorkspaceId,
          {
            name: `${SPEC_AGENT_SESSION_NAMES.chat}${req.chatId}`,
            hidden: true,
            unattended: true,
            permissionMode: 'safe',
            enabledSourceSlugs: slug ? [slug] : [],
            memoryEnabled: false,
            workingDirectory: req.workingDirectory ?? 'none',
            ...(req.llmConnection ? { llmConnection: req.llmConnection } : {}),
            ...(req.model ? { model: req.model } : {}),
          },
          { emitCreatedEvent: false },
        )
      } catch (err) {
        if (slug) await removeSource(root, slug).catch(() => {})
        throw err
      }
      // GRN-2: nobody watches the turn: the app's own question tools are not offered (the Specs ask_questions is)
      setSessionUnwatched(session.id, true)
      setSessionForSpecsAgent(session.id, true)
      // what other people asked and read on this machine is not this person's to read
      keepSpecAgentSessionApart(session.id, true)
      // AGT-4: the platform writes every message: its `[file:…]` markers reach the model as written
      setSessionVerbatim(session.id, true)
      kept = { chatId: req.chatId, workspaceRoot: root, sessionId: session.id, slug, llmConnection: req.llmConnection ?? null, model: req.model ?? null, helpers: hasHelpers, idle: null, running: null, last: null }
      chats.set(req.chatId, kept)
    }
    if (canceledWhileStarting.has(req.chatId)) {
      keepIdle(kept, req.idleMs ?? SPEC_AGENT_CHAT_IDLE_MS)
      throw canceled()
    }
    sessions.setWork?.(kept.sessionId, specsWork(askedBy))
    return runTurn(clientId, workspaceId, engineWorkspaceId, kept, req, { continued, reachable, ...(askedBy ? { askedBy } : {}) })
  }

  function runTurn(clientId: string, workspaceId: string, engineWorkspaceId: string, kept: KeptChat, req: SpecAgentChatRequest, how: { continued: boolean; reachable: boolean; askedBy?: string }): SpecAgentChatStart {
    const { sessionId } = kept
    // before the first message: the session's first tool call is judged by it
    setSessionReadScope(sessionId, req.reads ? readScopeOf(req, kept) : null)
    const start: SpecAgentChatStart = { sessionId, continued: how.continued, toolsReachable: how.reachable }
    const toolsUnreachable = !how.reachable
    const message = how.continued ? req.followUp : how.reachable ? req.prompt : req.promptWithoutTools
    const before = sessions.getSessionSnapshot(sessionId)?.tokenUsage
    const base = { inputTokens: before?.inputTokens ?? 0, outputTokens: before?.outputTokens ?? 0, costUsd: before?.costUsd ?? 0 }
    const agentCostNow = () => Math.max(0, (sessions.getSessionSnapshot(sessionId)?.tokenUsage?.costUsd ?? 0) - base.costUsd)
    /** What the turn used: the agent, and its helpers. */
    const usageNow = (): SpecAgentChatUsage => {
      const snapshot = sessions.getSessionSnapshot(sessionId)
      const model = snapshot?.model ?? req.model
      const theirs = helpers?.usage()
      return {
        inputTokens: Math.max(0, (snapshot?.tokenUsage?.inputTokens ?? 0) - base.inputTokens) + (theirs?.inputTokens ?? 0),
        outputTokens: Math.max(0, (snapshot?.tokenUsage?.outputTokens ?? 0) - base.outputTokens) + (theirs?.outputTokens ?? 0),
        costUsd: agentCostNow() + (theirs?.costUsd ?? 0),
        ...(model ? { model } : {}),
        toolCalls: steps.calls + (theirs?.toolCalls ?? 0),
      }
    }
    const end = Promise.withResolvers<SpecAgentChatUsage>()
    const started = now()
    let seq = 0
    /** TIM-1: which part of a longer answer the turn is; one that is given more time while it runs becomes the first. */
    let part = req.part
    const push = (event: Omit<SpecAgentChatEvent, 'chatId' | 'messageId' | 'seq'>) => {
      try {
        pushTyped(server, RPC_CHANNELS.specs.AGENT_CHAT_EVENT, { to: 'client', clientId }, workspaceId, { chatId: req.chatId, messageId: req.messageId, seq: ++seq, ...(part !== undefined ? { part } : {}), ...event })
      } catch (err) {
        log.warn(`SPECS_AGENT_CHAT: chat ${req.chatId} event not delivered: ${errName(err)}`)
      }
    }

    // the text as it is written: the main agent's only, a new paragraph after a tool call
    let pending = ''
    let wrote = false
    let paragraph = false
    // GRN-2: all of it, for an answer that ends with a Questions card (stopped then, so the session gives no final text)
    let written = ''
    /** The answer as it was when the model began what it writes now: a request that is cut off is sent again from there. */
    let begun: { written: string; paragraph: boolean; wrote: boolean } | null = null
    let asked = false
    /** TIM-1: the part's time or money was nearly over, and it ended after what the agent was doing: the next one goes on from here. */
    let partOver = false
    // AGT-9: the main agent's final text of each part of the turn, and the steers the session read after a part
    const finals: string[] = []
    let readAfter = 0
    /** The agent writes text, and does not work with its tools. */
    let writing = false
    let ended = false
    /** #1350: what the session read fills the model's context window: the same question would end so again. */
    let contextFull = false
    /** TIM-3: the last request to the model was not answered. */
    let modelAway = false
    const flush = () => {
      if (!pending) return
      const text = pending
      pending = ''
      push({ kind: 'delta', text })
    }
    const steps = new AgentSteps({
      slug: kept.slug,
      ...(req.workingDirectory ? { workingDirectory: req.workingDirectory } : {}),
      ...(options.isFile ? { isFile: options.isFile } : {}),
      push: (event) => {
        // what was written before it comes before it
        flush()
        push(event)
      },
    })
    const helpers =
      kept.helpers && req.helpers && req.mcp
        ? new AgentHelpers({
            ...options.helpers,
            sessions,
            engineWorkspaceId,
            workspaceRoot: kept.workspaceRoot,
            chatId: req.chatId,
            helpers: req.helpers,
            url: req.mcp.url,
            ...(how.askedBy ? { askedBy: how.askedBy } : {}),
            ...(req.workingDirectory ? { workingDirectory: req.workingDirectory } : {}),
            ...(req.llmConnection ? { llmConnection: req.llmConnection } : {}),
            ...(req.model ? { model: req.model } : {}),
            limits: () => ({ maxCostUsd, timeoutMs }),
            startedAt: started,
            agentCostUsd: agentCostNow,
            push: (event) => {
              flush()
              push(event)
            },
            log,
            tag: TAG,
            now,
            ...(options.isFile ? { isFile: options.isFile } : {}),
          })
        : null
    /** LIV-3: the money is used up, and the agent writes its answer with what its helpers found: the one request that may still cost. */
    let writesLast = false
    // before the first message: the session is offered the tool by it
    setSessionHelpers(
      sessionId,
      helpers &&
        (async (tasks) => {
          const answer = await helpers.ask(tasks)
          writesLast = helpers.moneyIsOver
          return answer
        }),
    )
    const offActivity = sessions.onSessionActivity(sessionId, (event) => {
      const e = (event ?? {}) as AgentToolEvent & { type?: string; text?: unknown; parentToolUseId?: unknown; error?: { code?: unknown } }
      // what the main agent does after its Questions card is not part of the answer
      if (e.parentToolUseId || asked || partOver) return
      if (e.type === 'tool_start') steps.started(e)
      else if (e.type === 'tool_result') steps.finished(e)
      if (e.type === 'tool_start' || e.type === 'tool_result') writing = false
      else if (e.type === 'text_delta') writing = true
      if (e.type === 'retry') {
        if (!begun) return
        ;({ written, paragraph, wrote } = begun)
        begun = null
        pending = ''
        push({ kind: 'rewind', text: written })
      } else if (e.type === 'text_delta' && typeof e.text === 'string' && e.text) {
        begun ??= { written, paragraph, wrote }
        modelAway = false
        const text = `${paragraph && wrote ? '\n\n' : ''}${e.text}`
        paragraph = false
        pending += text
        written += text
        wrote = true
      } else if (e.type === 'tool_start') {
        begun = null
        modelAway = false
        paragraph = true
        writesLast = false
        if (timeIsShort && part === undefined) void askForLastWords()
      } else if (e.type === 'tool_result' && isSpecAgentChatAskTool(e.toolName, kept.slug) && e.isError !== true) {
        asked = true
        void endAfterQuestions()
      } else if (e.type === 'tool_result' && part !== undefined && timeIsShort && steps.open === 0) {
        void endPart()
      } else if (e.type === 'typed_error' && e.error?.code === 'context_full') {
        contextFull = true
      } else if (e.type === 'typed_error') {
        modelAway = saysModelAway(e.error?.code)
      } else if (e.type === 'text_complete' && typeof e.text === 'string' && (event as { isIntermediate?: unknown }).isIntermediate !== true && e.text.trim()) {
        begun = null
        finals.push(e.text)
      }
    })
    const flushTimer = setInterval(flush, deltaMs)

    let stopReason: Exclude<SpecAgentChatError, 'turn_failed' | 'context_full'> | null = null
    let timeIsShort = false
    let lastWords = false
    const stop = async (reason: Exclude<SpecAgentChatError, 'turn_failed' | 'context_full'>) => {
      if (stopReason) return
      stopReason = reason
      const theirEnd = helpers?.end()
      try {
        await sessions.cancelProcessing(sessionId, true)
      } catch (err) {
        log.warn(`SPECS_AGENT_CHAT: chat ${req.chatId} could not stop session ${sessionId}: ${errName(err)}`)
      }
      await theirEnd
    }
    /** GRN-2: the card is shown; the turn ends here (not a stop: the answer is done, and the agent goes on with the answers). */
    const endAfterQuestions = async () => {
      if (stopReason) return
      log.info(`SPECS_AGENT_CHAT: chat ${req.chatId} asked its questions; the turn ends`)
      try {
        await sessions.cancelProcessing(sessionId, true, { ownEnd: true })
      } catch (err) {
        log.warn(`SPECS_AGENT_CHAT: chat ${req.chatId} could not end session ${sessionId} after its questions: ${errName(err)}`)
      }
    }
    /**
     * TIM-1: the time or money of this part is nearly over, and what the agent did last has come back: the turn ends here, and the next
     * part of the answer goes on. Nothing is asked of the agent, and no call of it is cut off for this.
     */
    const endPart = async () => {
      if (ended || stopReason || asked || partOver) return
      partOver = true
      log.info(`SPECS_AGENT_CHAT: chat ${req.chatId} part ${part} ends after ${Math.round((now() - started) / 1000)} s; the next one goes on`)
      const theirEnd = helpers?.end()
      try {
        await sessions.cancelProcessing(sessionId, true, { ownEnd: true })
      } catch (err) {
        log.warn(`SPECS_AGENT_CHAT: chat ${req.chatId} could not end session ${sessionId} after its part: ${errName(err)}`)
      }
      await theirEnd
    }
    /**
     * The turn's time is nearly over and the agent is still looking things up: what it does is stopped, and the session is
     * asked for the answer with what it has found (below). An answer that is being written is left alone; when the agent
     * goes back to its tools after it, it is asked then. Not for a turn that has to read all of an area (RPO-7.2): what it
     * did not get to is another try, and not a sentence in an answer.
     */
    const askForLastWords = async () => {
      // TIM-1: a part ends after the call that goes on, or at its end
      if (part !== undefined || ended || stopReason || asked || lastWords || writing || req.reads) return
      // LIV-3: they end now, and the agent goes on with what they found: it is asked when it still does not write then
      if (helpers && helpers.open > 0) return helpers.endAll('time')
      lastWords = true
      paragraph = true
      log.info(`SPECS_AGENT_CHAT: chat ${req.chatId} is asked for its answer after ${Math.round((now() - started) / 1000)} s`)
      try {
        await sessions.cancelProcessing(sessionId, true, { ownEnd: true })
      } catch (err) {
        log.warn(`SPECS_AGENT_CHAT: chat ${req.chatId} could not stop session ${sessionId} for its answer: ${errName(err)}`)
      }
      steps.close('stopped')
    }
    /** AGT-9: the person's message, into the running turn (or read right after it, in the same answer). */
    const steer = async (text: string): Promise<boolean> => {
      if (ended || stopReason || asked || partOver || sessions.getSessionSnapshot(sessionId)?.isProcessing !== true) return false
      let outcome: MessageAdmission | null = null
      await sessions.sendMessage(sessionId, text, undefined, undefined, undefined, undefined, undefined, (_id, admitted) => {
        outcome = admitted
      })
      const took = outcome as MessageAdmission | null
      if (took === 'started') {
        // the turn ended meanwhile: this message must not become an answer nobody waits for
        log.info(`SPECS_AGENT_CHAT: chat ${req.chatId} steer came after its turn; stopped`)
        await sessions.cancelProcessing(sessionId, true).catch(() => {})
        return false
      }
      if (took === 'queued') readAfter++
      log.info(`SPECS_AGENT_CHAT: chat ${req.chatId} steer ${took === 'steered' ? 'delivered into the turn' : took === 'queued' ? 'read after this part' : 'not taken'}`)
      return took === 'steered' || took === 'queued'
    }
    // what the turn may take: the request's, or more once its agent took a skill that needs it
    let { maxCostUsd, timeoutMs } = req
    let deadline: ReturnType<typeof setTimeout> | undefined
    let lastWordsTimer: ReturnType<typeof setTimeout> | undefined
    const armTimers = () => {
      clearTimeout(deadline)
      clearTimeout(lastWordsTimer)
      const left = timeoutMs - (now() - started)
      deadline = setTimeout(() => void stop('timeout'), left)
      lastWordsTimer = setTimeout(() => {
        timeIsShort = true
        // TIM-1: what the helpers of a part found so far is what the agent has when it ends
        if (part !== undefined && helpers && helpers.open > 0) void helpers.endAll('time')
        void askForLastWords()
      }, left - specAgentChatLastWordsMs(timeoutMs))
    }
    const extend = (limits: Pick<SpecAgentChatLimits, 'maxCostUsd' | 'timeoutMs' | 'part'>): boolean => {
      if (ended || stopReason || asked || lastWords || partOver) return false
      part = limits.part ?? part
      maxCostUsd = Math.max(maxCostUsd, limits.maxCostUsd)
      timeoutMs = Math.max(timeoutMs, limits.timeoutMs)
      timeIsShort = false
      armTimers()
      log.info(`SPECS_AGENT_CHAT: chat ${req.chatId} may take ${Math.round(timeoutMs / 1000)} s and ${maxCostUsd} USD`)
      return true
    }
    const stopHelper = (id: string) => !ended && !stopReason && helpers !== null && helpers.stop(id)
    kept.running = { messageId: req.messageId, part: req.part, start, stop, steer, extend, stopHelper, ended: end.promise, usageNow }
    log.info(`SPECS_AGENT_CHAT: chat ${req.chatId} turn started in session ${sessionId} (${how.continued ? 'follow-up' : 'new session'}, ${how.reachable ? 'with' : 'without'} the Specs tools)`)

    let costSaid = -1
    /** The most that one step of the cost was: a request to the model. */
    let costliest = 0
    const poll = setInterval(() => {
      const usage = usageNow()
      if (usage.costUsd > costSaid) {
        costliest = Math.max(costliest, usage.costUsd - Math.max(0, costSaid))
        costSaid = usage.costUsd
        push({ kind: 'usage', usage })
      }
      helpers?.watch()
      // TIM-1: one more request would pass the part's money: it ends after the call that goes on
      if (part !== undefined && usage.costUsd + costliest >= maxCostUsd) timeIsShort = true
      if (usage.costUsd >= maxCostUsd && !writesLast && !helpers?.open) void stop('cost_limit')
    }, pollMs)
    armTimers()

    void (async () => {
      let reply: string | undefined
      let failure: unknown
      const leftMs = () => timeoutMs + WAIT_GRACE_MS - (now() - started)
      const replyTo = (text: string) => {
        const waitMs = leftMs()
        return waitForTurnReply(sessions, sessionId, () => sessions.sendMessage(sessionId, text), { idleMs: waitMs, maxMs: waitMs, leftMs, mayGoOn: () => !stopReason && !asked && !partOver && !(writesLast && usageNow().costUsd >= maxCostUsd) })
      }
      try {
        reply = await replyTo(message).catch((err: unknown) => {
          if (!lastWords || stopReason || asked || partOver) throw err
          return replyTo(SPEC_AGENT_CHAT_LAST_WORDS)
        })
        // a real model ended with its last tool call: once more, for the words. When they do not come either, what it did still counts
        if (!reply.trim() && !written.trim() && steps.calls > 0 && !lastWords && !stopReason && !asked && !partOver && !writesLast) reply = await replyTo(SPEC_AGENT_CHAT_NO_WORDS).catch(() => '')
      } catch (err) {
        failure = err
      } finally {
        ended = true
        clearInterval(poll)
        clearTimeout(deadline)
        clearTimeout(lastWordsTimer)
        clearInterval(flushTimer)
        offActivity()
        setSessionHelpers(sessionId, null)
        await helpers?.end()
      }
      flush()
      steps.close(stopReason || asked || partOver || failure !== undefined ? 'stopped' : 'done')
      const usage = usageNow()
      if (!stopReason && !partOver && usage.costUsd >= maxCostUsd && !(writesLast && (reply?.trim() || written.trim()))) stopReason = 'cost_limit'
      let failed = false
      // GRN-2: an answer that asked is the text written before its card, however the session ended after it; AGT-9: one
      // whose session read a steer after a part of it is each part's final text; BRN-1: one whose final text is blank
      // (a real model wrote its summary before its last tool calls, then ended with nothing) is what it wrote, which the
      // person saw stream, rather than an empty answer
      const answer = asked || partOver ? written : readAfter > 0 && finals.length > 1 ? finals.join('\n\n') : reply !== undefined && !reply.trim() && written.trim() ? written.trim() : reply
      if (stopReason) push({ kind: 'error', error: stopReason, usage, toolsUnreachable })
      else if (answer === undefined || (!asked && !partOver && failure !== undefined)) {
        failed = true
        push({ kind: 'error', error: contextFull ? 'context_full' : 'turn_failed', detail: modelAway ? SPEC_AGENT_MODEL_AWAY : failureDetail(failure), usage, toolsUnreachable })
      } else if (answer.length > SPEC_AGENT_CHAT_REPLY_MAX_CHARS) {
        failed = true
        push({ kind: 'error', error: 'turn_failed', detail: 'reply_too_large', usage, toolsUnreachable })
      } else {
        const commits: Record<string, string> = {}
        for (const repository of req.workingDirectory ? (req.repositories ?? []) : []) {
          const commit = await readCommit(join(req.workingDirectory as string, repository)).catch(() => null)
          if (commit) commits[repository] = commit
        }
        for (const { repository, commit } of deps.codeReading?.openOf(readingSession(req.chatId)) ?? []) if (commit) commits[repository] = commit
        // a turn that may read one area only is told of nothing outside it
        const quotes = req.workingDirectory && !req.reads ? await quotedCodeDifferences(answer, req.workingDirectory).catch(() => []) : []
        push({ kind: 'done', text: answer, usage, toolsUnreachable, ...(partOver ? { partOver: true as const } : {}), ...(Object.keys(commits).length > 0 ? { commits } : {}), ...(quotes.length > 0 ? { quotes } : {}) })
      }
      log.info(
        `SPECS_AGENT_CHAT: chat ${req.chatId} ${stopReason ? `ended ${stopReason}` : failed ? 'failed' : asked ? 'answered with questions' : partOver ? 'ended its part' : 'answered'} after ${Math.round((now() - started) / 1000)} s, cost ${usage.costUsd.toFixed(4)} USD, ${steps.calls} tool calls`,
      )
      kept.running = null
      kept.last = { messageId: req.messageId, part, usage }
      end.resolve(usage)
      // a session whose turn broke is not used again; any other is kept for a follow-up
      if (failed) await close(kept)
      else keepIdle(kept, req.idleMs ?? SPEC_AGENT_CHAT_IDLE_MS)
    })()

    return start
  }

  server.handle(RPC_CHANNELS.specs.AGENT_CHAT_STEER, async (_ctx, workspaceId: string, raw: unknown): Promise<SpecAgentChatSteered> => {
    if (!getWorkspaceByNameOrId(workspaceId)) throw new Error(`Workspace not found: ${workspaceId}`)
    const req = checkSpecAgentChatSteer(raw)
    const running = chats.get(req.chatId)?.running
    if (!running || running.messageId !== req.messageId) return { steered: false }
    return { steered: await running.steer(req.text) }
  })

  server.handle(RPC_CHANNELS.specs.AGENT_CHAT_LIMITS, async (_ctx, workspaceId: string, raw: unknown): Promise<SpecAgentChatLimitsSet> => {
    if (!getWorkspaceByNameOrId(workspaceId)) throw new Error(`Workspace not found: ${workspaceId}`)
    const req = checkSpecAgentChatLimits(raw)
    const running = chats.get(req.chatId)?.running
    return { set: running?.messageId === req.messageId && running.extend(req) }
  })

  server.handle(RPC_CHANNELS.specs.AGENT_CHAT_HELPER_STOP, async (_ctx, workspaceId: string, raw: unknown): Promise<SpecAgentChatHelperStopped> => {
    if (!getWorkspaceByNameOrId(workspaceId)) throw new Error(`Workspace not found: ${workspaceId}`)
    const req = checkSpecAgentChatHelperStop(raw)
    const running = chats.get(req.chatId)?.running
    const stopped = running?.messageId === req.messageId && running.stopHelper(req.helperId)
    if (stopped) log.info(`SPECS_AGENT_CHAT: chat ${req.chatId} helper ${req.helperId} stopped by the person`)
    return { stopped }
  })

  server.handle(RPC_CHANNELS.specs.AGENT_CHAT_CANCEL, async (_ctx, workspaceId: string, chatId: unknown, messageId?: unknown): Promise<SpecAgentChatStopped> => {
    if (!getWorkspaceByNameOrId(workspaceId)) throw new Error(`Workspace not found: ${workspaceId}`)
    if (typeof chatId !== 'string' || chatId.length > 100) throw new TypeError('chatId must be a string')
    if (messageId !== undefined && (typeof messageId !== 'string' || messageId.length > 100)) throw new TypeError('messageId must be a string')
    const id = chatId.toLowerCase()
    // AGT-9: a stop that names its answer leaves the chat's next turn alone (a message that waited starts at once)
    const only = typeof messageId === 'string' ? messageId.toLowerCase() : null
    const running = chats.get(id)?.running
    if (running) {
      if (only !== null && running.messageId !== only) return { stopped: false }
      await running.stop('canceled')
      log.info(`SPECS_AGENT_CHAT: chat ${id} canceled`)
      const waited = AbortSignal.timeout(STOPPED_USAGE_MS)
      const late = new Promise<SpecAgentChatUsage>((resolve) => waited.addEventListener('abort', () => resolve(running.usageNow()), { once: true }))
      return { stopped: true, usage: await Promise.race([running.ended, late]), ...(running.part !== undefined ? { part: running.part } : {}) }
    }
    if (starting.has(id) && (only === null || starting.get(id)?.messageId === only)) {
      canceledWhileStarting.add(id)
      log.info(`SPECS_AGENT_CHAT: chat ${id} canceled before its turn`)
      return { stopped: true, usage: { inputTokens: 0, outputTokens: 0, costUsd: 0, toolCalls: 0 } }
    }
    const last = chats.get(id)?.last
    return { stopped: false, ...(last && last.messageId === only ? { usage: last.usage, ...(last.part !== undefined ? { part: last.part } : {}) } : {}) }
  })
}

