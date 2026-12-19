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
 *   are removed; a session whose tools changed (reachable then, not now, or the other way) is replaced at once, and a
 *   turn that failed removes its session. Sources a runner left behind (it restarted) are removed at the first turn.
 * - The session's cost is read every 2 seconds; at `maxCostUsd` (this turn's cost: a kept session's earlier turns do
 *   not count), at `timeoutMs`, or on `specs:agentChatCancel` the turn is stopped.
 * - `specs:agentChatEvent` (workspaceId, SpecAgentChatEvent) goes to the connection that asked, never to other clients:
 *   `delta` events with the text written so far (every 100 ms at most; sub-agents' text is left out, a tool call starts
 *   a new paragraph), then `done` with the whole final answer, its usage and the commit of each repository it was
 *   asked about, or `error`.
 *
 * Logs carry the chat id, session id, outcome, duration and cost; never a prompt, a token or an answer.
 */
import { execFile } from 'child_process'
import { existsSync, readdirSync, statSync, writeFileSync } from 'fs'
import { join } from 'path'
import { RPC_CHANNELS } from '@nexgile/shared/protocol'
import { getWorkspaceByNameOrId } from '@nexgile/shared/config'
import { deleteSource, getSourceCredentialManager, getSourcePath, loadSource, saveSourceConfig } from '@nexgile/shared/sources'
import type { FolderSourceConfig } from '@nexgile/shared/sources'
import {
  checkSpecAgentChatRequest,
  SPEC_AGENT_CHAT_IDLE_MS,
  SPEC_AGENT_CHAT_REPLY_MAX_CHARS,
  SPEC_AGENT_CHAT_TOOL_PATTERNS,
  specAgentChatSourceSlug,
  type SpecAgentChatError,
  type SpecAgentChatEvent,
  type SpecAgentChatRequest,
  type SpecAgentChatStart,
  type SpecAgentChatUsage,
} from '@nexgile/shared/specs/agent-chat-runner'
import { pushTyped, type RpcServer } from '@nexgile/server-core/transport'
import type { HandlerDeps } from '../handler-deps'
import type { ISessionManager } from '../session-manager-interface'
import { waitForTurnReply } from './tasks'

export const HANDLED_CHANNELS = [
  RPC_CHANNELS.specs.AGENT_CHAT_SEND,
  RPC_CHANNELS.specs.AGENT_CHAT_CANCEL,
] as const

/** How often the running session's cost is read. */
export const AGENT_CHAT_COST_POLL_MS = 2_000
/** Text deltas are pushed at most this often. */
export const AGENT_CHAT_DELTA_MS = 100
/** How long the MCP check may take. */
export const AGENT_CHAT_PROBE_MS = 5_000
/** Extra time `waitForTurnReply` gives a turn after `timeoutMs` (the turn's own timer stops it first). */
const WAIT_GRACE_MS = 10_000
const SOURCE_PREFIX = 'specs-chat-'

type ChatSessions = Pick<ISessionManager, 'createSession' | 'sendMessage' | 'cancelProcessing' | 'deleteSession' | 'getSessionSnapshot' | 'onSessionComplete' | 'onSessionActivity'>

/** Whether the Specs MCP server answers `initialize` with the token (true: the tools can be used). */
export type McpProbe = (mcp: { url: string; token: string }, timeoutMs: number) => Promise<boolean>

/** `HEAD` of a checkout, or null when it cannot be read. */
export type CommitReader = (folder: string) => Promise<string | null>

export interface SpecAgentChatHandlerOptions {
  /** Cost read interval; tests pass a short one. */
  pollMs?: number
  deltaMs?: number
  now?: () => number
  probe?: McpProbe
  readCommit?: CommitReader
}

interface RunningTurn {
  messageId: string
  start: SpecAgentChatStart
  stop(reason: Exclude<SpecAgentChatError, 'turn_failed'>): Promise<void>
}

interface KeptChat {
  chatId: string
  workspaceRoot: string
  sessionId: string
  /** The chat's source while its tools are reachable; null for a session without tools. */
  slug: string | null
  idle: ReturnType<typeof setTimeout> | null
  running: RunningTurn | null
}

/** Chats whose session this runner keeps, by chat id (one registration per server). */
let keptChats: ReadonlyMap<string, KeptChat> | null = null

/** RUN-08 and tests: chats whose session is kept now, and how many of them run a turn. */
export function specAgentChatSessions(): { kept: number; running: number } {
  const all = [...(keptChats?.values() ?? [])]
  return { kept: all.length, running: all.filter((c) => c.running).length }
}

/** `initialize` on the server's address with the token; any 2xx answer within `timeoutMs` is reachable. */
export const probeSpecsMcp: McpProbe = async (mcp, timeoutMs) => {
  try {
    const res = await fetch(mcp.url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream', Authorization: `Bearer ${mcp.token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'nexgile-specs-agent', version: '1' } } }),
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    })
    await res.body?.cancel().catch(() => {})
    return res.status >= 200 && res.status < 300
  } catch {
    return false
  }
}

/** `git rev-parse HEAD` in the folder (5 s), the 40 or 64 hex digits, else null. */
export const readGitCommit: CommitReader = (folder) =>
  new Promise((resolve) => {
    if (!existsSync(join(folder, '.git'))) return resolve(null)
    execFile('git', ['-C', folder, 'rev-parse', 'HEAD'], { timeout: 5_000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } }, (err, stdout) => {
      const commit = String(stdout ?? '').trim()
      resolve(!err && /^[0-9a-f]{40}([0-9a-f]{24})?$/.test(commit) ? commit : null)
    })
  })

/** A short code for a failed turn, never the error's text (which may quote the model or a provider). */
function failureDetail(err: unknown): string {
  const message = err instanceof Error ? err.message : ''
  if (/stalled/i.test(message)) return 'turn_stalled'
  if (/timed out/i.test(message)) return 'turn_timeout'
  if (/stopped/i.test(message)) return 'turn_stopped'
  return 'turn_error'
}

const errName = (err: unknown) => (err instanceof Error ? err.name : 'error')

export function registerSpecAgentChatHandlers(server: RpcServer, deps: HandlerDeps, options: SpecAgentChatHandlerOptions = {}): void {
  const log = deps.platform.logger
  const sessions = deps.sessionManager as ChatSessions
  const pollMs = options.pollMs ?? AGENT_CHAT_COST_POLL_MS
  const deltaMs = options.deltaMs ?? AGENT_CHAT_DELTA_MS
  const now = options.now ?? Date.now
  const probe = options.probe ?? probeSpecsMcp
  const readCommit = options.readCommit ?? readGitCommit
  const chats = new Map<string, KeptChat>()
  keptChats = chats
  /** Turns being set up (the probe, the source, the session), by chat id. */
  const starting = new Map<string, { messageId: string; promise: Promise<SpecAgentChatStart> }>()
  /** Chats canceled while their turn was set up: no turn runs for them. */
  const canceledWhileStarting = new Set<string>()
  /** Workspace folders whose leftover chat sources were removed. */
  const swept = new Set<string>()

  // ── the chat's source ─────────────────────────────────────────────────────

  async function removeSource(root: string, slug: string): Promise<void> {
    const source = loadSource(root, slug)
    if (source) {
      try {
        await getSourceCredentialManager().delete(source)
      } catch (err) {
        log.warn(`SPECS_AGENT_CHAT: source ${slug} credential not removed: ${errName(err)}`)
      }
    }
    deleteSource(root, slug)
  }

  /** Removes `specs-chat-*` sources no kept chat uses (left by a runner that stopped while it kept them). */
  async function sweep(root: string): Promise<void> {
    if (swept.has(root)) return
    swept.add(root)
    const dir = join(root, 'sources')
    if (!existsSync(dir)) return
    const inUse = new Set([...chats.values()].map((c) => c.slug))
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory() || !entry.name.startsWith(SOURCE_PREFIX) || inUse.has(entry.name) || [...starting.keys()].some((id) => specAgentChatSourceSlug(id) === entry.name)) continue
      await removeSource(root, entry.name).catch((err) => log.warn(`SPECS_AGENT_CHAT: leftover source ${entry.name} not removed: ${errName(err)}`))
    }
  }

  async function saveToken(root: string, slug: string, token: string): Promise<void> {
    const source = loadSource(root, slug)
    if (!source) throw new Error('The chat\'s source is gone.')
    await getSourceCredentialManager().save(source, { value: token, tokenType: 'Bearer' })
  }

  /** The chat's MCP source: config, read-only tool patterns, and the token. A source of that name left over is replaced. */
  async function makeSource(root: string, slug: string, mcp: { url: string; token: string }): Promise<void> {
    if (existsSync(getSourcePath(root, slug))) await removeSource(root, slug)
    const at = now()
    const config: FolderSourceConfig = {
      id: `${slug}_${at.toString(36)}`,
      name: 'Specs (Ask the agent)',
      slug,
      enabled: true,
      provider: 'nexgile-specs',
      type: 'mcp',
      mcp: { transport: 'http', url: mcp.url, authType: 'bearer' },
      isAuthenticated: true,
      icon: '💬',
      createdAt: at,
      updatedAt: at,
    }
    saveSourceConfig(root, config)
    writeFileSync(join(getSourcePath(root, slug), 'permissions.json'), `${JSON.stringify({ allowedMcpPatterns: [...SPEC_AGENT_CHAT_TOOL_PATTERNS] }, null, 2)}\n`)
    await saveToken(root, slug, mcp.token)
  }

  /** Removes a kept chat's session and source (idle, failed, or replaced). */
  async function close(kept: KeptChat): Promise<void> {
    if (kept.idle) clearTimeout(kept.idle)
    kept.idle = null
    if (chats.get(kept.chatId) === kept) chats.delete(kept.chatId)
    try {
      await sessions.deleteSession(kept.sessionId)
    } catch (err) {
      log.warn(`SPECS_AGENT_CHAT: chat ${kept.chatId} session ${kept.sessionId} not deleted: ${errName(err)}`)
    }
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
      if (running.messageId === req.messageId) return running.start
      throw new Error('A turn of this chat is still running.')
    }
    const pending = starting.get(req.chatId)
    if (pending) {
      if (pending.messageId === req.messageId) return pending.promise
      throw new Error('A turn of this chat is still running.')
    }
    if (req.workingDirectory && !(existsSync(req.workingDirectory) && statSync(req.workingDirectory).isDirectory())) {
      throw new Error('The chat\'s working directory does not exist on this runner.')
    }
    canceledWhileStarting.delete(req.chatId)
    const promise = startTurn(ctx.clientId, workspace.id, workspace.rootPath, workspaceId, req)
    starting.set(req.chatId, { messageId: req.messageId, promise })
    try {
      return await promise
    } finally {
      starting.delete(req.chatId)
      canceledWhileStarting.delete(req.chatId)
    }
  })

  async function startTurn(clientId: string, engineWorkspaceId: string, root: string, workspaceId: string, req: SpecAgentChatRequest): Promise<SpecAgentChatStart> {
    await sweep(root)
    const reachable = req.mcp ? await probe(req.mcp, AGENT_CHAT_PROBE_MS) : false
    const canceled = () => new Error('The chat turn was canceled before it started.')
    if (canceledWhileStarting.has(req.chatId)) throw canceled()

    let kept = chats.get(req.chatId)
    let continued = false
    if (kept && (kept.slug !== null) === reachable && kept.workspaceRoot === root) {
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
            name: `Ask the agent: ${req.chatId}`,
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
      kept = { chatId: req.chatId, workspaceRoot: root, sessionId: session.id, slug, idle: null, running: null }
      chats.set(req.chatId, kept)
    }
    if (canceledWhileStarting.has(req.chatId)) {
      keepIdle(kept, req.idleMs ?? SPEC_AGENT_CHAT_IDLE_MS)
      throw canceled()
    }
    return runTurn(clientId, workspaceId, kept, req, { continued, reachable })
  }

  function runTurn(clientId: string, workspaceId: string, kept: KeptChat, req: SpecAgentChatRequest, how: { continued: boolean; reachable: boolean }): SpecAgentChatStart {
    const { sessionId } = kept
    const start: SpecAgentChatStart = { sessionId, continued: how.continued, toolsReachable: how.reachable }
    const toolsUnreachable = !how.reachable
    const message = how.continued ? req.followUp : how.reachable ? req.prompt : req.promptWithoutTools
    const before = sessions.getSessionSnapshot(sessionId)?.tokenUsage
    const base = { inputTokens: before?.inputTokens ?? 0, outputTokens: before?.outputTokens ?? 0, costUsd: before?.costUsd ?? 0 }
    const costNow = () => Math.max(0, (sessions.getSessionSnapshot(sessionId)?.tokenUsage?.costUsd ?? 0) - base.costUsd)
    const started = now()
    let seq = 0
    const push = (event: Omit<SpecAgentChatEvent, 'chatId' | 'messageId' | 'seq'>) => {
      try {
        pushTyped(server, RPC_CHANNELS.specs.AGENT_CHAT_EVENT, { to: 'client', clientId }, workspaceId, { chatId: req.chatId, messageId: req.messageId, seq: ++seq, ...event })
      } catch (err) {
        log.warn(`SPECS_AGENT_CHAT: chat ${req.chatId} event not delivered: ${errName(err)}`)
      }
    }

    // the text as it is written: the main agent's only, a new paragraph after a tool call
    let pending = ''
    let wrote = false
    let paragraph = false
    let toolCalls = 0
    const flush = () => {
      if (!pending) return
      const text = pending
      pending = ''
      push({ kind: 'delta', text })
    }
    const offActivity = sessions.onSessionActivity(sessionId, (event) => {
      const e = (event ?? {}) as { type?: string; text?: unknown; parentToolUseId?: unknown }
      if (e.parentToolUseId) return
      if (e.type === 'text_delta' && typeof e.text === 'string' && e.text) {
        if (paragraph && wrote) pending += '\n\n'
        paragraph = false
        pending += e.text
        wrote = true
      } else if (e.type === 'tool_start') {
        toolCalls++
        paragraph = true
      }
    })
    const flushTimer = setInterval(flush, deltaMs)

    let stopReason: Exclude<SpecAgentChatError, 'turn_failed'> | null = null
    const stop = async (reason: Exclude<SpecAgentChatError, 'turn_failed'>) => {
      if (stopReason) return
      stopReason = reason
      try {
        await sessions.cancelProcessing(sessionId, true)
      } catch (err) {
        log.warn(`SPECS_AGENT_CHAT: chat ${req.chatId} could not stop session ${sessionId}: ${errName(err)}`)
      }
    }
    kept.running = { messageId: req.messageId, start, stop }
    log.info(`SPECS_AGENT_CHAT: chat ${req.chatId} turn started in session ${sessionId} (${how.continued ? 'follow-up' : 'new session'}, ${how.reachable ? 'with' : 'without'} the Specs tools)`)

    const poll = setInterval(() => {
      if (costNow() >= req.maxCostUsd) void stop('cost_limit')
    }, pollMs)
    const deadline = setTimeout(() => void stop('timeout'), req.timeoutMs)

    void (async () => {
      let reply: string | undefined
      let failure: unknown
      try {
        reply = await waitForTurnReply(sessions, sessionId, () => sessions.sendMessage(sessionId, message), {
          idleMs: req.timeoutMs + WAIT_GRACE_MS,
          maxMs: req.timeoutMs + WAIT_GRACE_MS,
        })
      } catch (err) {
        failure = err
      } finally {
        clearInterval(poll)
        clearTimeout(deadline)
        clearInterval(flushTimer)
        offActivity()
      }
      flush()
      const snapshot = sessions.getSessionSnapshot(sessionId)
      const t = snapshot?.tokenUsage
      const model = snapshot?.model ?? req.model
      const usage: SpecAgentChatUsage = {
        inputTokens: Math.max(0, (t?.inputTokens ?? 0) - base.inputTokens),
        outputTokens: Math.max(0, (t?.outputTokens ?? 0) - base.outputTokens),
        costUsd: costNow(),
        ...(model ? { model } : {}),
        toolCalls,
      }
      if (!stopReason && usage.costUsd >= req.maxCostUsd) stopReason = 'cost_limit'
      let failed = false
      if (stopReason) push({ kind: 'error', error: stopReason, usage, toolsUnreachable })
      else if (failure !== undefined || reply === undefined) {
        failed = true
        push({ kind: 'error', error: 'turn_failed', detail: failureDetail(failure), usage, toolsUnreachable })
      } else if (reply.length > SPEC_AGENT_CHAT_REPLY_MAX_CHARS) {
        failed = true
        push({ kind: 'error', error: 'turn_failed', detail: 'reply_too_large', usage, toolsUnreachable })
      } else {
        const commits: Record<string, string> = {}
        for (const repository of req.workingDirectory ? (req.repositories ?? []) : []) {
          const commit = await readCommit(join(req.workingDirectory as string, repository)).catch(() => null)
          if (commit) commits[repository] = commit
        }
        push({ kind: 'done', text: reply, usage, toolsUnreachable, ...(Object.keys(commits).length > 0 ? { commits } : {}) })
      }
      log.info(
        `SPECS_AGENT_CHAT: chat ${req.chatId} ${stopReason ? `ended ${stopReason}` : failed ? 'failed' : 'answered'} after ${Math.round((now() - started) / 1000)} s, cost ${usage.costUsd.toFixed(4)} USD, ${toolCalls} tool calls`,
      )
      kept.running = null
      // a session whose turn broke is not used again; any other is kept for a follow-up
      if (failed) await close(kept)
      else keepIdle(kept, req.idleMs ?? SPEC_AGENT_CHAT_IDLE_MS)
    })()

    return start
  }

  server.handle(RPC_CHANNELS.specs.AGENT_CHAT_CANCEL, async (_ctx, workspaceId: string, chatId: unknown): Promise<{ stopped: boolean }> => {
    if (!getWorkspaceByNameOrId(workspaceId)) throw new Error(`Workspace not found: ${workspaceId}`)
    if (typeof chatId !== 'string' || chatId.length > 100) throw new TypeError('chatId must be a string')
    const id = chatId.toLowerCase()
    const running = chats.get(id)?.running
    if (running) {
      await running.stop('canceled')
      log.info(`SPECS_AGENT_CHAT: chat ${id} canceled`)
      return { stopped: true }
    }
    if (starting.has(id)) {
      canceledWhileStarting.add(id)
      log.info(`SPECS_AGENT_CHAT: chat ${id} canceled before its turn`)
      return { stopped: true }
    }
    return { stopped: false }
  })
}

