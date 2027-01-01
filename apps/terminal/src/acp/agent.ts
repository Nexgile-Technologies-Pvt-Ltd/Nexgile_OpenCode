/**
 * The Agent Client Protocol agent: it answers a client's `initialize`, `session/new`, `session/load`, `session/prompt`,
 * `session/cancel`, `session/set_mode` and `session/set_config_option` by driving the engine of this computer and one
 * chat a session, the headless way that `nexgile -p` uses (no screen, no blocking dialog). It streams each turn out as
 * ACP `session/update` through `SessionBridge`. See `docs/terminal/acp.md`.
 */
import type { PermissionMode } from '@nexgile/shared/agent/mode-types'
import { THINKING_LEVEL_IDS, type ThinkingLevel } from '@nexgile/shared/agent/thinking-levels'
import { RPC_CHANNELS, type CreateSessionOptions } from '@nexgile/shared/protocol'
import { MODE_NAMES } from '../args'
import { Chat } from '../chat/chat'
import type { EngineConnection } from '../engine/connection'
import { choicesOf, findModel, usable } from '../engine/models'
import { trustAsItIs } from '../talk/folder-parts'
import { withMentions } from '../talk/files'
import { SessionBridge } from './bridge'
import { Peer, RPC_ERROR, RpcError } from './json-rpc'
import {
  ACP_PROTOCOL_VERSION, type ConfigOption, type ContentBlock, type InitializeParams, type InitializeResult, type SessionCancelParams,
  type SessionLoadParams, type SessionLoadResult, type SessionModeState, type SessionNewParams, type SessionNewResult, type SessionPromptParams,
  type SessionPromptResult, type SessionSetConfigOptionParams, type SessionSetModeParams, type StopReason,
} from './protocol'

/** The app's mode names (plan/manual/edits/auto/bypass) in their order, with the engine mode each one is. */
const APP_MODES: Array<{ id: string; mode: PermissionMode }> = [
  { id: 'plan', mode: 'safe' }, { id: 'manual', mode: 'ask' }, { id: 'edits', mode: 'accept-edits' }, { id: 'auto', mode: 'guarded' }, { id: 'bypass', mode: 'allow-all' },
]
const MODE_LABEL: Record<string, string> = { plan: 'Plan', manual: 'Ask first', edits: 'Accept edits', auto: 'Auto', bypass: 'Bypass' }
const EFFORT_LABEL: Record<string, string> = { none: 'None', low: 'Low', medium: 'Medium', high: 'High', max: 'Max' }

interface Live {
  id: string
  cwd: string
  chat: Chat
  bridge: SessionBridge
  /** Resolves the running `session/prompt` when the turn ends or is cancelled. */
  finish: ((reason: StopReason) => void) | null
  settle: ReturnType<typeof setTimeout> | null
}

export interface AgentContext {
  engine: EngineConnection
  workspaceId: string
  configDir: string
  env: Record<string, string>
  version: string
  /** Opens a page in the person's browser where there is one (for a link the client cannot open). */
  appUrl(sessionId: string): string | undefined
}

export class AcpAgent {
  private readonly sessions = new Map<string, Live>()

  constructor(private readonly peer: Peer, private readonly context: AgentContext) {
    peer.onRequest('initialize', (params) => this.initialize(params as InitializeParams))
    peer.onRequest('authenticate', () => this.authenticate())
    peer.onRequest('session/new', (params) => this.newSession(params as SessionNewParams))
    peer.onRequest('session/load', (params) => this.loadSession(params as SessionLoadParams))
    peer.onRequest('session/prompt', (params) => this.prompt(params as SessionPromptParams))
    peer.onRequest('session/set_mode', (params) => this.setMode(params as SessionSetModeParams))
    peer.onRequest('session/set_config_option', (params) => this.setConfigOption(params as SessionSetConfigOptionParams))
    peer.onNotify('session/cancel', (params) => this.cancel(params as SessionCancelParams))
  }

  private get api() { return this.context.engine.api }

  private initialize(params: InitializeParams): InitializeResult {
    // We speak version 1 only: echo it when the client is at least there, else offer it.
    return {
      protocolVersion: params.protocolVersion >= ACP_PROTOCOL_VERSION ? ACP_PROTOCOL_VERSION : ACP_PROTOCOL_VERSION,
      agentCapabilities: { loadSession: true, promptCapabilities: { embeddedContext: true, image: false, audio: false }, mcpCapabilities: { http: false, sse: false } },
      agentInfo: { name: 'nexgile', title: 'Nexgile', version: this.context.version },
      // The client cannot sign in for us over the protocol; it says so and the person runs `nexgile login` once.
      authMethods: [{ id: 'nexgile-login', name: 'Sign in with nexgile login', description: 'Run `nexgile login` in a terminal (or set a provider key in the environment), then retry.' }],
    }
  }

  private async authenticate(): Promise<Record<string, never>> {
    if ((await this.models()).length) return {}
    throw new RpcError(RPC_ERROR.authRequired, 'No model is set up. Run `nexgile login`, or set a provider key in the environment, then retry.')
  }

  private async models() {
    return usable(await this.api.listLlmConnectionsWithStatus())
  }

  private async newSession(params: SessionNewParams): Promise<SessionNewResult> {
    const cwd = requireAbsolute(params.cwd)
    const settings = await this.api.getWorkspaceSettings(this.context.workspaceId)
    const options: CreateSessionOptions = {
      workingDirectory: cwd,
      unattended: false,
      ...(settings?.codingMode === undefined ? { codingMode: true } : {}),
    }
    const session = await this.api.createSession(this.context.workspaceId, options)
    const live = await this.attach(session.id, cwd)
    return { sessionId: session.id, modes: this.modeState(), configOptions: await this.configOptions(live) }
  }

  private async loadSession(params: SessionLoadParams): Promise<SessionLoadResult> {
    const cwd = requireAbsolute(params.cwd)
    const existing = await this.api.getSessionMessages(params.sessionId)
    if (!existing) throw new RpcError(RPC_ERROR.notFound, `There is no session ${params.sessionId}.`)
    const live = await this.attach(params.sessionId, cwd)
    // Replay the whole history as the protocol asks, then the modes and options of now.
    for (const message of existing.messages) this.replay(live, message)
    live.bridge.sync()
    return { modes: this.modeState(), configOptions: await this.configOptions(live) }
  }

  private replay(live: Live, message: { role?: string; content?: string }): void {
    const content = (message.content ?? '').toString()
    if (!content.trim()) return
    if (message.role === 'user') this.peer.notify('session/update', { sessionId: live.id, update: { sessionUpdate: 'user_message_chunk', content: { type: 'text', text: content } } })
  }

  private async attach(id: string, cwd: string): Promise<Live> {
    const existing = this.sessions.get(id)
    if (existing) return existing
    const trusted = await this.api.isFolderTrusted(cwd).catch(() => false)
    // Like `nexgile -p`, a folder stays untrusted (hooks and sources off) unless it was trusted before, or the client set NEXGILE_ACP_TRUST=1.
    if (!trusted && this.context.env.NEXGILE_ACP_TRUST === '1') await trustAsItIs(this.context.engine, this.context.workspaceId, cwd).catch(() => {})
    await this.context.engine.invoke(RPC_CHANNELS.terminalProgram.SHELL, id, this.context.env, { endsWithClient: true }).catch(() => {})
    // `live` is filled in below; the chat's callbacks close over it, so its chat and bridge are set before any event arrives.
    const live = { id, cwd, finish: null, settle: null } as Live
    const chat = await Chat.open(this.context.engine, id, {
      change: () => { if (live.chat) this.onChange(live) },
      end: () => { if (live.chat) this.onEnd(live) },
    })
    if (!chat) throw new RpcError(RPC_ERROR.notFound, `The session ${id} could not be opened.`)
    live.chat = chat
    live.bridge = new SessionBridge(this.peer, id, chat, { appUrl: this.context.appUrl })
    this.sessions.set(id, live)
    return live
  }

  private onChange(live: Live): void {
    live.bridge.sync()
    // While a turn is working again or something waits for a yes, it is not over: hold any finish that was scheduled.
    if (live.settle && (live.chat.isWorking || live.chat.asks.length)) { clearTimeout(live.settle); live.settle = null }
  }

  private onEnd(live: Live): void {
    live.bridge.sync()
    this.scheduleFinish(live)
  }

  private scheduleFinish(live: Live): void {
    if (!live.finish || live.settle) return
    live.settle = setTimeout(() => {
      live.settle = null
      if (!live.chat.isWorking && !live.chat.asks.length) {
        const done = live.finish
        live.finish = null
        live.bridge.sync()
        done?.(live.chat.problem ? 'refusal' : 'end_turn')
      }
    }, 150)
  }

  private async prompt(params: SessionPromptParams): Promise<SessionPromptResult> {
    const live = this.sessions.get(params.sessionId)
    if (!live) throw new RpcError(RPC_ERROR.notFound, `There is no session ${params.sessionId}.`)
    if (!(await this.models()).length) throw new RpcError(RPC_ERROR.authRequired, 'No model is set up. Run `nexgile login`, or set a provider key in the environment.')
    if (live.finish) throw new RpcError(RPC_ERROR.invalidRequest, 'This session is already working on a prompt.')
    const text = this.messageText(params.prompt, live.cwd)
    if (!text.trim()) throw new RpcError(RPC_ERROR.invalidParams, 'The prompt carried no text.')
    const reason = await new Promise<StopReason>((resolve) => {
      live.finish = resolve
      void this.send(live, text, resolve)
    })
    live.bridge.reset()
    if (live.settle) { clearTimeout(live.settle); live.settle = null }
    return { stopReason: reason }
  }

  private async send(live: Live, text: string, fail: (reason: StopReason) => void): Promise<void> {
    try {
      await live.chat.send(text)
    } catch (error) {
      live.finish = null
      this.peer.notify('session/update', { sessionId: live.id, update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: error instanceof Error ? error.message : String(error) } } })
      fail('refusal')
    }
  }

  private messageText(blocks: ContentBlock[], cwd: string): string {
    const parts: string[] = []
    for (const block of blocks) {
      if (block.type === 'text') parts.push(block.text)
      else if (block.type === 'resource_link') parts.push(pathMention(block.uri))
      else if (block.type === 'resource' && 'text' in block.resource) parts.push(`\n\n\`\`\`\n${block.resource.text}\n\`\`\`\n`)
      else if (block.type === 'resource') parts.push(pathMention(block.resource.uri))
      // image and audio are not advertised; a client that sends one anyway is told in words it is not read.
      else if (block.type === 'image' || block.type === 'audio') parts.push('[a file the terminal agent cannot read was left out]')
    }
    return withMentions(parts.join(' ').trim(), cwd)
  }

  private cancel(params: SessionCancelParams): void {
    const live = this.sessions.get(params.sessionId)
    if (!live) return
    void live.chat.stop().catch(() => {})
    live.bridge.reset()
    const done = live.finish
    live.finish = null
    if (live.settle) { clearTimeout(live.settle); live.settle = null }
    done?.('cancelled')
  }

  // ---- modes, models and effort ----

  private modeState(): SessionModeState {
    return { currentModeId: 'auto', availableModes: APP_MODES.map(({ id }) => ({ id, name: MODE_LABEL[id]! })) }
  }

  private async configOptions(live: Live): Promise<ConfigOption[]> {
    const models = await this.models()
    const choices = choicesOf(models)
    const session = live.chat.session
    const currentMode = APP_MODES.find((one) => one.mode === session.permissionMode)?.id ?? 'auto'
    return [
      { id: 'mode', name: 'Mode', category: 'mode', type: 'select', currentValue: currentMode, options: APP_MODES.map(({ id }) => ({ value: id, name: MODE_LABEL[id]! })) },
      { id: 'effort', name: 'Effort', category: 'thought_level', type: 'select', currentValue: session.thinkingLevel ?? 'medium', options: THINKING_LEVEL_IDS.map((id) => ({ value: id, name: EFFORT_LABEL[id] ?? id })) },
      ...(choices.length ? [{ id: 'model', name: 'Model', category: 'model' as const, type: 'select' as const, currentValue: session.model ?? choices[0]!.model, options: choices.map((one) => ({ value: one.model, name: one.name ?? one.model })) }] : []),
    ]
  }

  private async setMode(params: SessionSetModeParams): Promise<Record<string, never>> {
    const live = this.sessions.get(params.sessionId)
    if (!live) throw new RpcError(RPC_ERROR.notFound, `There is no session ${params.sessionId}.`)
    const mode = MODE_NAMES[params.modeId]
    if (!mode) throw new RpcError(RPC_ERROR.invalidParams, `There is no mode "${params.modeId}".`)
    await live.chat.command({ type: 'setPermissionMode', mode })
    this.peer.notify('session/update', { sessionId: live.id, update: { sessionUpdate: 'current_mode_update', currentModeId: params.modeId } })
    return {}
  }

  private async setConfigOption(params: SessionSetConfigOptionParams): Promise<ConfigOption[]> {
    const live = this.sessions.get(params.sessionId)
    if (!live) throw new RpcError(RPC_ERROR.notFound, `There is no session ${params.sessionId}.`)
    const value = String(params.value)
    if (params.configId === 'mode') {
      const mode = MODE_NAMES[value]
      if (!mode) throw new RpcError(RPC_ERROR.invalidParams, `There is no mode "${value}".`)
      await live.chat.command({ type: 'setPermissionMode', mode })
    } else if (params.configId === 'effort') {
      if (!THINKING_LEVEL_IDS.includes(value as ThinkingLevel)) throw new RpcError(RPC_ERROR.invalidParams, `There is no effort "${value}".`)
      await live.chat.command({ type: 'setThinkingLevel', level: value as ThinkingLevel })
    } else if (params.configId === 'model') {
      const { found } = findModel(choicesOf(await this.models()), value)
      if (!found) throw new RpcError(RPC_ERROR.invalidParams, `There is no model "${value}".`)
      await this.api.setSessionModel(live.id, this.context.workspaceId, found.model, found.connection)
    } else throw new RpcError(RPC_ERROR.invalidParams, `There is no option "${params.configId}".`)
    return this.configOptions(live)
  }

  /** Closes every chat; the run is ending. */
  close(): void {
    for (const live of this.sessions.values()) {
      if (live.settle) clearTimeout(live.settle)
      live.chat.close()
    }
    this.sessions.clear()
  }
}

function requireAbsolute(path: string): string {
  if (!path || !(path.startsWith('/') || /^[A-Za-z]:[\\/]/.test(path))) throw new RpcError(RPC_ERROR.invalidParams, 'cwd must be an absolute path.')
  return path
}

/** A file URI or a path becomes an `@mention` so the engine reads it as a file, as on the screen. */
function pathMention(uri: string): string {
  const path = uri.startsWith('file://') ? decodeURIComponent(new URL(uri).pathname) : uri
  return `@${path}`
}
