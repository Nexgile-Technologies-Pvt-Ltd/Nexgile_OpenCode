/** A made-up engine for the parts that show a chat: it writes down what is asked of it, and says what a test tells it to. */
import { RPC_CHANNELS, type FolderParts, type Session, type SessionEvent } from '@nexgile/shared/protocol'
import type { EngineConnection } from '../../src/engine/connection'
import { App } from '../../src/screen/app'
import type { Key } from '../../src/screen/keys'
import type { Frame } from '../../src/screen/terminal'
import { plain } from '../../src/screen/text'
import { Talk, type Wishes } from '../../src/talk/talk'

export interface Call { name: string; args: unknown[] }

type Answers = Record<string, (...args: never[]) => unknown>

export class MadeUpEngine {
  readonly calls: Call[] = []
  readonly sessions = new Map<string, Session>()
  private readonly listeners = new Set<(event: SessionEvent) => void>()
  private lost: Array<() => void> = []
  private back: Array<() => void> = []
  /** What a test wants to be answered differently */
  answers: Answers = {}
  opened: Promise<void> = Promise.resolve()
  /** What the program does for the engine, by the name that the engine calls it with */
  readonly services = new Map<string, (...args: unknown[]) => unknown>()

  constructor() {
    const standard: Answers = {
      onSessionEvent: (callback: (event: SessionEvent) => void) => { this.listeners.add(callback); return () => this.listeners.delete(callback) },
      onLlmConnectionsChanged: () => () => {},
      onTrustChanged: () => () => {},
      isFolderTrusted: async () => true,
      getTrustRefusal: async () => null,
      addTrustedFolder: async () => ({ success: true }),
      getDefaultThinkingLevel: async () => 'medium',
      getWorkspaceSettings: async () => ({ permissionMode: 'ask' }),
      listLlmConnectionsWithStatus: async () => [{ slug: 'made-up', name: 'Made up', isAuthenticated: true, isDefault: true, defaultModel: 'made-up-pro', models: [{ id: 'made-up-pro', name: 'Pro' }, { id: 'made-up-flash', name: 'Flash' }] }],
      getSessionMessages: async (id: string) => structuredClone(this.sessions.get(id)) ?? null,
      getSessions: async () => [...this.sessions.values()],
      createSession: async (_workspace: string, options: Partial<Session>) => {
        const session = { id: `chat-${this.sessions.size + 1}`, messages: [], isProcessing: false, lastMessageAt: 1, ...options } as unknown as Session
        this.sessions.set(session.id, session)
        return session
      },
      getDraft: async () => null,
      setDraft: async () => {},
      sendMessage: async () => {},
      listSlashInvocations: async () => [{ name: 'release-notes', label: 'Release notes', description: 'Writes the notes' }],
      listSteering: async () => ({ files: [] }),
      searchFiles: async () => [{ name: 'cart.ts', relativePath: 'src/cart.ts', type: 'file' }],
      sessionCommand: async (_id: string, command: { type: string }) => (command.type === 'editorCommand' ? [] : undefined),
      listSkillMcpServers: async () => [],
      getMcpApprovedEnvVars: async () => ({ variables: [], isDefault: true, defaults: [] }),
      [RPC_CHANNELS.terminalProgram.FOLDER_PARTS]: async (_workspace: string, folder: string): Promise<FolderParts> => ({ areHooksOn: true, hooks: { projectRoot: folder, folderTrusted: true, never: false, hooks: [] }, servers: null }),
    }
    const api = new Proxy({}, {
      get: (_target, name: string) => (...args: never[]) => {
        if (!name.startsWith('on')) this.calls.push({ name, args })
        const answer = this.answers[name] ?? standard[name]
        // Whoever listens gets a way to stop
        return answer ? answer(...args) : name.startsWith('on') ? () => {} : Promise.resolve(undefined)
      },
    })
    this.connection = {
      api,
      open: () => this.opened,
      useWorkspace: async () => {},
      invoke: async (channel: string, ...args: never[]) => { this.calls.push({ name: channel, args }); return (this.answers[channel] ?? standard[channel])?.(...args) },
      onLost: (callback: () => void) => { this.lost.push(callback); return () => { this.lost = this.lost.filter((one) => one !== callback) } },
      onBack: (callback: () => void) => { this.back.push(callback); return () => { this.back = this.back.filter((one) => one !== callback) } },
      serve: (channel: string, service: (...args: unknown[]) => unknown) => { this.services.set(channel, service) },
    } as unknown as EngineConnection
  }

  readonly connection: EngineConnection

  say(event: Record<string, unknown> & { type: SessionEvent['type'] }, sessionId = 'chat-1'): void {
    for (const listener of [...this.listeners]) listener({ sessionId, ...event } as unknown as SessionEvent)
  }

  end(): void { for (const callback of this.lost) callback() }
  comeBack(): void { for (const callback of this.back) callback() }

  called(name: string): unknown[][] {
    return this.calls.filter((call) => call.name === name).map((call) => call.args)
  }
}

export interface Shown {
  engine: MadeUpEngine
  talk: Talk
  app: App
  /** What the person sees now */
  rows(): string[]
  text(): string
  key(name: Key['name'], more?: Partial<Key>): void
  type(text: string): void
  readonly quits: number
  settle(ms?: number): Promise<void>
}

export function show({ columns = 80, rows = 24, wishes = {}, engine = new MadeUpEngine(), folder = '/work/shop', openPage = async () => {}, env = {}, isGoingOn = false }: { columns?: number; rows?: number; wishes?: Wishes; engine?: MadeUpEngine; folder?: string; openPage?: (url: string) => Promise<void>; env?: Record<string, string>; isGoingOn?: boolean } = {}): Shown {
  const talk = new Talk({
    engine: engine.connection,
    workspaceId: async () => 'workspace',
    folder,
    branch: () => 'main',
    env,
    wishes,
    isGoingOn,
    history: { entries: [], add: () => {} },
    openPage,
    signIn: async () => {},
    signInCode: async () => true,
  })
  let quits = 0
  const size = { columns, rows }
  let frame: Frame = { lines: [], cursor: null }
  const app = new App({
    talk,
    terminal: { get columns() { return size.columns }, get rows() { return size.rows }, draw: (next) => { frame = next }, ring: () => {}, title: () => {}, copy: () => {}, redraw: () => {} },
    quit: () => { quits++ },
    doctor: async () => [[{ text: 'ok      nexgile' }]],
  })
  const read = () => {
    app.draw()
    return frame.lines.map((line) => plain(line).trimEnd())
  }
  return {
    engine, talk, app,
    rows: read,
    text: () => read().join('\n'),
    key: (name, more = {}) => app.key({ name, text: '', ...more }),
    type: (text) => app.key({ name: 'text', text }),
    get quits() { return quits },
    settle: (ms = 5) => Bun.sleep(ms),
  }
}
