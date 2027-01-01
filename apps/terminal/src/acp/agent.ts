/**
 * What an editor can ask of `nexgile acp`, by the names of the Agent Client Protocol. Every session is a chat of this computer that stands on
 * the same parts as the terminal (`talk/talk.ts`): its rights, its questions, its commands (`docs/terminal/acp.md`).
 */
import { CLIENT_EDITOR_READ, CLIENT_EDITOR_TERMINAL, CLIENT_EDITOR_WRITE } from '@nexgile/server-core/transport/client'
import type { ShownCommand } from '@nexgile/shared/agent/editor'
import type { Session } from '@nexgile/shared/protocol'
import type { EngineConnection } from '../engine/connection'
import { usable } from '../engine/models'
import { clean, type Line } from '../screen/text'
import { chatName, chatOptions } from '../talk/chats'
import type { Talk, TalkOptions } from '../talk/talk'
import { readPrompt } from './content'
import { readInEditor, writeInEditor } from './editor'
import { RPC_ERROR, RpcError, type Peer } from './json-rpc'
import { ACP_VERSION, type AuthMethod, type ClientCapabilities, type InitializeResult } from './protocol'
import { serversOf } from './servers'
import { AcpSession, NO_MODEL } from './session'

/** Chats in one answer of `session/list` */
const PAGE = 50

export interface AgentPlace {
  engine: EngineConnection
  version: string
  /** A chat in this folder, not begun yet */
  talk(folder: string, options: Pick<TalkOptions, 'editor' | 'editorServers' | 'endsWithProgram' | 'isGoingOn'>): Talk
  /** The folder by its real name; throws in words when there is none */
  folderOf(path: string): string
  doctor(): Promise<Line[]>
}

type Params = Record<string, unknown>

const wrong = (message: string): RpcError => new RpcError(RPC_ERROR.invalidParams, message)
const notThere = (sessionId: string): RpcError => new RpcError(RPC_ERROR.notFound, `There is no chat ${sessionId}.`, { sessionId })

function textIn(params: Params, name: string): string {
  const value = params[name]
  if (typeof value !== 'string' || !value) throw wrong(`"${name}" is missing.`)
  return value
}

export class AcpAgent {
  private readonly sessions = new Map<string, AcpSession>()
  /** Chats that began here: one that nobody wrote in does not stay behind */
  private readonly begun = new Set<string>()
  private client: ClientCapabilities | null = null

  constructor(private readonly peer: Peer, private readonly place: AgentPlace) {
    peer.onRequest('initialize', (params) => this.initialize(this.read(params)))
    const methods: Record<string, (params: Params, signal: AbortSignal) => unknown> = {
      authenticate: (params) => this.authenticate(params),
      'session/new': (params) => this.begin(params),
      'session/load': (params) => this.goOn(params, 'load'),
      'session/resume': (params) => this.goOn(params, 'resume'),
      'session/list': (params) => this.list(params),
      'session/close': (params) => this.end(textIn(params, 'sessionId')),
      'session/set_title': (params) => this.name(textIn(params, 'sessionId'), textIn(params, 'title')),
      'session/prompt': (params, signal) => {
        const session = this.session(params)
        return session.prompt(readPrompt(params.prompt, session.folder), signal)
      },
      'session/set_mode': async (params) => { await this.session(params).setMode(textIn(params, 'modeId')) },
      'session/set_config_option': async (params) => ({ configOptions: await this.session(params).setOption(textIn(params, 'configId'), params.value) }),
    }
    for (const [method, handler] of Object.entries(methods)) {
      peer.onRequest(method, (params, signal) => {
        if (!this.client) throw new RpcError(RPC_ERROR.invalidRequest, 'The first message is "initialize".')
        return handler(this.read(params), signal)
      })
    }
    peer.onNotify('session/cancel', (params) => this.sessions.get(String(this.read(params).sessionId))?.cancel())
    // What an engine that answers later asks for as well
    place.engine.serve(CLIENT_EDITOR_READ, (sessionId, path) => (this.client?.fs?.readTextFile ? readInEditor(peer, String(sessionId), String(path)) : null))
    place.engine.serve(CLIENT_EDITOR_WRITE, (sessionId, path, text) => {
      if (!this.client?.fs?.writeTextFile) throw new Error('This editor changes no files.')
      const written = writeInEditor(peer, String(sessionId), String(path), String(text))
      // The engine does not wait for what the person sees
      void written.then(() => this.sessions.get(String(sessionId))?.wrote(String(path))).catch(() => {})
      return written
    })
    // The command does not wait for its terminal
    place.engine.serve(CLIENT_EDITOR_TERMINAL, (sessionId, command) => { this.sessions.get(String(sessionId))?.show(command as ShownCommand) })
  }

  private read(params: unknown): Params {
    if (params === undefined || params === null) return {}
    if (typeof params !== 'object' || Array.isArray(params)) throw wrong('The parameters are an object.')
    return params as Params
  }

  private session(params: Params): AcpSession {
    const id = textIn(params, 'sessionId')
    const session = this.sessions.get(id)
    if (!session) throw notThere(id)
    return session
  }

  // ---- the beginning ----

  private initialize(params: Params): InitializeResult {
    if (typeof params.protocolVersion !== 'number') throw wrong('"protocolVersion" is missing.')
    this.client = (typeof params.clientCapabilities === 'object' && params.clientCapabilities) || {}
    const inTerminal: AuthMethod[] = this.client.auth?.terminal ? [{ type: 'terminal', id: 'login', name: 'Set up a provider', description: 'Asks for the key of a provider and keeps it in the store of this system', args: ['login'] }] : []
    return {
      // An editor that speaks another version only decides for itself whether this one will do
      protocolVersion: ACP_VERSION,
      agentCapabilities: {
        loadSession: true,
        promptCapabilities: { image: true, audio: false, embeddedContext: true },
        mcpCapabilities: { http: true, sse: false },
        sessionCapabilities: { list: {}, resume: {}, close: {}, title: {} },
      },
      agentInfo: { name: 'nexgile', title: 'Nexgile', version: this.place.version },
      authMethods: inTerminal.length ? inTerminal : [{ id: 'login', name: 'Set up a provider elsewhere', description: 'Run nexgile login in a terminal once, or open the Nexgile app. Then go on here.' }],
    }
  }

  /** The keys of the providers are the sign-in on this computer. None of them goes through an editor. */
  private async authenticate(params: Params): Promise<void> {
    if (textIn(params, 'methodId') !== 'login') throw wrong('There is no such way to sign in.')
    if (!usable(await this.place.engine.api.listLlmConnectionsWithStatus()).length) throw new RpcError(RPC_ERROR.authRequired, NO_MODEL)
  }

  // ---- sessions ----

  private talkFor(params: Params, isGoingOn: boolean): { talk: Talk; remarks: string[] } {
    const cwd = textIn(params, 'cwd')
    if (!/^(?:\/|\\\\|[A-Za-z]:[\\/])/.test(cwd)) throw wrong('"cwd" is an absolute path.')
    // What we do not say that we can, we do not leave out in silence
    if (Array.isArray(params.additionalDirectories) && params.additionalDirectories.length) throw wrong('A chat works in one folder. Leave "additionalDirectories" out.')
    if (params.systemPrompt) throw wrong('The agent has its own instructions. Leave "systemPrompt" out, and write yours into AGENTS.md.')
    let folder: string
    try { folder = this.place.folderOf(cwd) } catch (error) { throw wrong(error instanceof Error ? error.message : String(error)) }
    const { fs, terminal: hasTerminals } = this.client!
    const { servers, remarks } = serversOf(params.mcpServers)
    const talk = this.place.talk(folder, {
      isGoingOn, endsWithProgram: true,
      ...(fs?.readTextFile || hasTerminals ? { editor: { readsFiles: fs?.readTextFile === true, writesFiles: fs?.writeTextFile === true, ...(hasTerminals ? { hasTerminals: true } : {}) } } : {}),
      ...(servers.length ? { editorServers: servers } : {}),
    })
    return { talk, remarks }
  }

  private async begin(params: Params) {
    const { talk, remarks } = this.talkFor(params, false)
    try {
      await talk.begin()
      await talk.ensureChat()
    } catch (error) {
      talk.close()
      throw error
    }
    const session = this.keep(talk)
    this.begun.add(session.id)
    this.openAfterAnswer(session, remarks)
    return { sessionId: session.id, ...session.takeState() }
  }

  private async goOn(params: Params, how: 'load' | 'resume') {
    const id = textIn(params, 'sessionId')
    const before = this.sessions.get(id)
    if (before?.isWorking) throw new RpcError(RPC_ERROR.invalidRequest, 'This session is at work on a prompt. Stop it, or wait for its end.')
    const { talk, remarks } = this.talkFor(params, true)
    try {
      await talk.begin(async () => id)
    } catch (error) {
      talk.close()
      throw error
    }
    if (!talk.chat) { talk.close(); throw notThere(id) }
    // The same chat once more: what looked at it until now looks away
    await before?.leave()
    const session = this.keep(talk)
    if (how === 'load') session.replay()
    else session.skip()
    this.openAfterAnswer(session, remarks)
    return session.takeState()
  }

  private keep(talk: Talk): AcpSession {
    const session = new AcpSession({ talk, peer: this.peer, client: this.client!, doctor: this.place.doctor })
    this.sessions.set(session.id, session)
    return session
  }

  /** An editor knows a session when it has the answer, and not a moment before. */
  private openAfterAnswer(session: AcpSession, remarks: string[]): void {
    setTimeout(() => session.open(remarks), 0)
  }

  private async list({ cwd, cursor }: Params) {
    const from = cursor === undefined || cursor === null ? 0 : Number(/^after-(\d+)$/.exec(String(cursor))?.[1] ?? NaN)
    if (Number.isNaN(from)) throw wrong('This "cursor" is none of ours.')
    const folder = typeof cwd === 'string' ? this.realName(cwd) : null
    const all = await this.place.engine.api.getSessions()
    const byId = new Map(all.map((one) => [one.id, one]))
    const shown = chatOptions(all, { folder: folder ?? '', now: Date.now() }).flatMap(({ id }) => byId.get(id) ?? [])
      .filter((one): one is Session & { workingDirectory: string } => !!one.workingDirectory && (folder === null || one.workingDirectory === folder))
      .toSorted((a, b) => b.lastMessageAt - a.lastMessageAt)
    return {
      sessions: shown.slice(from, from + PAGE).map((one) => ({ sessionId: one.id, cwd: one.workingDirectory, title: chatName(one), ...(one.lastMessageAt ? { updatedAt: new Date(one.lastMessageAt).toISOString() } : {}) })),
      ...(shown.length > from + PAGE ? { nextCursor: `after-${from + PAGE}` } : {}),
    }
  }

  private realName(path: string): string {
    try { return this.place.folderOf(path) } catch { return path }
  }

  private async name(id: string, title: string) {
    const name = clean(title).replace(/\s+/g, ' ').trim().slice(0, 200)
    if (!name) throw wrong('A title has words.')
    if (!await this.place.engine.api.getSessionMessages(id)) throw notThere(id)
    await this.place.engine.api.sessionCommand(id, { type: 'rename', name })
    return { title: name }
  }

  /** Closing one that is closed is no mistake. */
  private async end(id: string): Promise<void> {
    const session = this.sessions.get(id)
    this.sessions.delete(id)
    await session?.close(this.begun.delete(id))
  }

  /** The editor is gone. */
  async close(): Promise<void> {
    await Promise.all([...this.sessions.keys()].map((id) => this.end(id)))
  }
}
