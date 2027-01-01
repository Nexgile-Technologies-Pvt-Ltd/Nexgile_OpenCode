/**
 * What the program does in a folder: the engine it talks to, the chat, what the person chose for it, and what waits for them. Shows nothing
 * itself: the full screen (`screen/app.ts`) and the plain reading (`plain/plain.ts`) both stand on this.
 */
import { homedir } from 'node:os'
import type { EditorServer } from '@nexgile/shared/agent/editor'
import type { PermissionMode } from '@nexgile/shared/agent/mode-types'
import { permissionModeCycle } from '@nexgile/shared/agent/mode-types'
import type { ThinkingLevel } from '@nexgile/shared/agent/thinking-levels'
import { resolveEffectiveConnectionSlug, type LlmConnectionWithStatus } from '@nexgile/shared/config/llm-connections'
import { getModelShortName } from '@nexgile/shared/config/models'
import { RPC_CHANNELS, type CreateSessionOptions, type Session, type WorkspaceSettings } from '@nexgile/shared/protocol'
import type { PermissionModeState } from '@nexgile/shared/protocol'
import { Chat, type Ask, type SentFiles } from '../chat/chat'
import { EngineGoneError, type EngineApi, type EngineConnection } from '../engine/connection'
import { ASKING } from '../engine/key-store/asking'
import { EngineError } from '../engine/start'
import { allProviders, areKeysLocked, choicesOf, findModel, keysInEnv, LOCKED, offered, setUpProvider, usable, type KeyInEnv } from '../engine/models'
import { t } from '../words'
import type { Line } from '../screen/text'
import { hardWrap, wrap } from '../screen/text'
import { askParts, partsToTell } from './ask-parts'
import { dialogOf } from './asks'
import type { Dialog, Reply } from './dialog'
import { trustAsItIs, waitingWords } from './folder-parts'
import type { History } from './history'

export interface Wishes {
  mode?: PermissionMode
  thinking?: ThinkingLevel
  model?: string
  connection?: string
  costLimitUsd?: number
  /** Names of the sources that a new chat may use, beside those of the workspace */
  sources?: string[]
}

export interface TalkOptions {
  engine: EngineConnection
  workspaceId(): Promise<string>
  folder: string
  branch(folder: string): string | null
  env: Record<string, string>
  wishes: Wishes
  history: History
  /** The call goes on with a chat (`resume`, `--continue`): the wishes are for that chat too */
  isGoingOn?: boolean
  /** The person said with the call that the folder is trusted (`--trust`) */
  isTrusting?: boolean
  /** Opens a page in the person's browser, or throws when there is none */
  openPage(url: string): Promise<void>
  /** The work ends when this program is gone, however that came */
  endsWithProgram?: boolean
  /** What the editor that the program speaks for does for the agent (`nexgile acp`) */
  editor?: { readsFiles: boolean; writesFiles: boolean; hasTerminals?: boolean }
  /** The MCP servers that the person entered in that editor */
  editorServers?: readonly EditorServer[]
  signIn(sourceSlug: string, show: (url: string) => void, sessionId: string, requestId: string): Promise<void>
  signInCode(sourceSlug: string, code: string): Promise<boolean>
}

export interface Notice {
  text: string
  tone?: 'good' | 'warn' | 'bad' | 'quiet'
}

/** Something that the program says in between, at its place in the chat (the answer to a command). */
export interface Card {
  /** After how many turns of the chat it stands */
  after: number
  lines(cells: number): Line[]
}

const words = (error: unknown): string => (error instanceof Error ? error.message : String(error))

/** The sources that somebody named, by their name or by the short one. */
export async function sourcesNamed(api: EngineApi, workspaceId: string, names: string[]): Promise<string[]> {
  const all = await api.getSources(workspaceId)
  return names.map((name) => {
    const found = all.find(({ config }) => config.slug === name || config.name.toLowerCase() === name.toLowerCase())
    if (!found) throw new Error(`There is no source "${name}". nexgile mcp list shows them all.`)
    return found.config.slug
  })
}

export class Talk {
  chat: Chat | null = null
  connections: LlmConnectionWithStatus[] = []
  settings: WorkspaceSettings | null = null
  isTrusted = true
  wishes: Wishes
  /** `starting`: the engine does not answer yet; `lost`: it did, and is looked for again */
  state: 'starting' | 'ready' | 'lost' = 'starting'
  /** An older chat is being looked for */
  isOpening = false
  cards: Card[] = []
  notice: Notice | null = null
  reply: Reply | null = null
  /** The question of the chat that `reply` answers, when it answers one */
  private replyFor: string | null = null
  /** A dialog that the person opened, or that the program shows by itself; goes before what waits in the chat */
  private opened: Dialog | null = null
  private workspace = ''
  private standardThinking: ThinkingLevel = 'medium'
  /** Written while there is no engine, model or chat yet to send it to */
  private readonly waiting: Array<{ text: string; files?: SentFiles }> = []
  /** Ends what this talk listens to */
  private readonly offs: Array<() => void> = []
  private isMaking: Promise<Chat> | null = null
  /** When the turn that runs now began */
  workingSince: number | null = null
  onChange: () => void = () => {}
  /** Words come back into the message box. */
  onGiveBack: (text: string) => void = () => {}
  /** Something waits for the person, or a long turn is over. */
  onCall: (why: 'asks' | 'done') => void = () => {}

  constructor(readonly options: TalkOptions) {
    this.wishes = { ...options.wishes }
    if (options.isGoingOn) this.along = { ...options.wishes }
    const { engine } = options
    this.offs.push(
      engine.onLost(() => { this.state = 'lost'; this.onChange() }),
      engine.onBack(() => { void this.back().catch((error: unknown) => this.say(words(error), 'bad')) }),
    )
  }

  get api() { return this.options.engine.api }

  /** What there is to say while no engine answers, or null. */
  get lostWords(): string | null {
    if (this.options.engine.isAsking) return ASKING
    if (this.state !== 'lost') return null
    const { lastProblem } = this.options.engine
    return lastProblem ? `The engine ended, and no other one can be reached yet: ${words(lastProblem).replace(/[^.!?]$/, '$&.')} It is tried again; nothing that you wrote is lost.` : 'The engine ended. Another one is starting; nothing that you wrote is lost.'
  }

  get folder(): string { return this.chat?.session.workingDirectory ?? this.options.folder }
  get workspaceId(): string { return this.workspace }

  /** Finds the engine and reads what the program needs. `find` names a chat to go on with, once the chats can be read. */
  async start(find?: () => Promise<string | null>): Promise<void> {
    await this.begin(find)
    await this.askFirst()
    await this.sendWaiting()
  }

  /** As `start`, without a question to the person. */
  async begin(find?: () => Promise<string | null>): Promise<void> {
    const { engine } = this.options
    await engine.open()
    this.workspace = await this.options.workspaceId()
    await engine.useWorkspace(this.workspace)
    this.state = 'ready'
    // Once trusted, what is new in the folder is asked about, also with --trust
    if (this.options.isTrusting && !await this.api.isFolderTrusted(this.options.folder)) await trustAsItIs(engine, this.workspace, this.options.folder)
    const resume = await find?.()
    this.isOpening = !!resume
    await Promise.all([this.readConnections(), this.readSettings(), this.api.getDefaultThinkingLevel().then((level) => { this.standardThinking = level }), resume ? this.open(resume) : this.readTrust()])
    this.isOpening = false
    if (this.chat) await this.takeAlong()
    this.offs.push(this.api.onLlmConnectionsChanged(() => { void this.readConnections() }), this.api.onManagedSettingsChanged(() => { void this.readConnections() }), this.api.onTrustChanged(() => { void this.readTrust() }))
    for (const listen of [this.api.onProjectMcpChanged, this.api.onHooksChanged, this.api.onSkillMcpChanged]) this.offs.push(listen(() => { void this.tellParts() }))
    this.onChange()
  }

  /** What a person must decide before the agent begins in this folder. */
  async askFirst(): Promise<void> {
    if (!this.isTrusted) await this.askTrust()
    if (this.isTrusted) await this.askNewParts()
    if (!this.opened && !usable(this.connections).length) await this.needKey()
  }

  private async back(): Promise<void> {
    this.state = 'ready'
    if (this.chat) {
      await this.giveShell(this.chat.id)
      await this.chat.load(true)
    }
    await this.readConnections()
    await this.sendWaiting()
  }

  async readConnections(): Promise<void> {
    const [connections, managed] = await Promise.all([this.api.listLlmConnectionsWithStatus(), this.api.getManagedSettings().catch(() => null)])
    this.connections = connections.map((one) => offered(one, managed?.settings))
    this.useWishedModel()
    if (this.chat && !this.isOpening) await this.takeAlong()
    this.onChange()
  }

  /**
   * `--model` holds what the person wrote; the connections say which model that is. Without a provider nobody can say it yet: it is
   * looked up when the first one is there, or the chat would begin with the provider's usual model, which may cost much more.
   */
  private useWishedModel(): void {
    const { model, connection } = this.wishes
    if (!model || connection || !usable(this.connections).length) return
    const { found, near } = findModel(choicesOf(this.connections), model)
    if (found) { this.wishes.model = found.model; this.wishes.connection = found.connection } else {
      delete this.wishes.model
      this.say(near.length ? `Several models fit "${model}": ${near.slice(0, 5).map((one) => one.model).join(', ')}. /model chooses one.` : `No model here is called "${model}". /model shows them all.`, 'warn')
    }
  }

  /** What the call says (`--model`, `--mode` …) and the chat that it goes on with was not told yet */
  private along: Wishes = {}

  /**
   * `nexgile resume … --mode plan`: as with `-p`, what the call says is for the chat that it opens, and before anything is sent to it.
   * Only for that one: a chat that is opened later from here stays as it is.
   */
  private async takeAlong(): Promise<void> {
    const { mode, thinking, costLimitUsd, model, sources } = this.along
    // Without a provider nobody can say yet which model is meant
    this.along = model && !usable(this.connections).length ? { model } : {}
    const named = sources?.length ? await sourcesNamed(this.api, this.workspace, sources) : []
    if (mode) await this.setMode(mode)
    if (thinking) await this.setThinking(thinking)
    if (costLimitUsd !== undefined) await this.setCostLimit(costLimitUsd)
    if (model && this.wishes.model && this.wishes.connection) await this.setModel(this.wishes.model, this.wishes.connection)
    if (named.length) await this.chat!.command({ type: 'setSources', sourceSlugs: [...new Set([...this.chat!.session.enabledSourceSlugs ?? [], ...named])] })
  }

  async readSettings(): Promise<void> {
    this.settings = await this.api.getWorkspaceSettings(this.workspace)
  }

  private async readTrust(): Promise<void> {
    this.isTrusted = await this.api.isFolderTrusted(this.folder)
    this.onChange()
  }

  /** The shell commands of this chat see the environment of this terminal, also when the engine was started from another one. */
  private async giveShell(id: string): Promise<void> {
    const { engine, env, endsWithProgram, editor, editorServers } = this.options
    const options = { ...(endsWithProgram ? { endsWithClient: true } : {}), ...(editor ? { editor } : {}), ...(editorServers?.length ? { editorServers } : {}) }
    await engine.invoke(RPC_CHANNELS.terminalProgram.SHELL, id, env, ...(Object.keys(options).length ? [options] : []))
  }

  // ---- what stands in the head of the screen ----

  get mode(): PermissionMode {
    const session = this.chat?.session as (Session & { permissionModeState?: PermissionModeState }) | undefined
    return session?.permissionMode ?? this.wishes.mode ?? this.settings?.permissionMode ?? 'guarded'
  }

  get thinking(): ThinkingLevel {
    return this.chat?.session.thinkingLevel ?? this.wishes.thinking ?? this.settings?.thinkingLevel ?? this.standardThinking
  }

  get connection(): LlmConnectionWithStatus | undefined {
    const good = usable(this.connections)
    const slug = resolveEffectiveConnectionSlug(this.chat?.session.llmConnection ?? this.wishes.connection, this.settings?.defaultLlmConnection, good)
    return this.connections.find((one) => one.slug === slug)
  }

  get model(): string {
    return this.chat?.session.model ?? this.wishes.model ?? this.connection?.defaultModel ?? ''
  }

  get cost(): { usd: number; limit: number | null } {
    return { usd: this.chat?.session.tokenUsage?.costUsd ?? 0, limit: this.chat?.session.costLimitUsd ?? this.wishes.costLimitUsd ?? null }
  }

  /** Where the chat is, with what, and what the agent may do */
  get place(): { path: string; branch: string | null; model: string | null; effort: string; mode: string } {
    const home = homedir()
    const { folder } = this
    const path = home && home !== '/' && (folder === home || folder.startsWith(`${home}/`) || folder.startsWith(`${home}\\`)) ? `~${folder.slice(home.length)}` : folder
    const branch = this.options.branch(folder)
    const name = choicesOf(this.connections).find((one) => one.model === this.model)?.name ?? getModelShortName(this.model)
    return { path, branch, model: this.model ? name : null, effort: t(`thinking.${this.thinking}`).toLowerCase(), mode: t(`mode.${this.mode}`) }
  }

  /** `~/shop-demo · main · standard, medium · Auto` */
  get head(): string {
    const { path, branch, model, effort, mode } = this.place
    return [path, branch, model && `${model}, ${effort}`, mode].filter(Boolean).join(' · ')
  }

  // ---- what waits for the person ----

  /** What of the chat the dialog is about, or null when it is about something else. */
  get asked(): Ask | null { return this.opened ? null : this.chat?.asks[0] ?? null }

  get dialog(): Dialog | null {
    if (this.reply) return null
    if (this.opened) return this.opened
    const ask = this.asked
    if (!ask || !this.chat) return null
    const { chat } = this
    return dialogOf(ask, {
      chat,
      reply: (reply) => { this.reply = reply; this.replyFor = reply ? ask.id : null; this.onChange() },
      openPage: this.options.openPage,
      problem: (error) => this.say(words(error), 'bad'),
      signIn: (slug, requestId) => this.options.signIn(slug, (url) => this.showAddress(url), chat.id, requestId),
      signInCode: this.options.signInCode,
    })
  }

  show(dialog: Dialog | null): void {
    this.opened = dialog
    this.onChange()
  }

  ask(reply: Reply | null): void {
    this.reply = reply
    this.replyFor = null
    this.onChange()
  }

  /** What was written into the box while it belonged to `reply`. A failure leaves the question open, so that it can be answered again. */
  async submitReply(text: string): Promise<boolean> {
    const { reply } = this
    if (!reply || (!text.trim() && !reply.isOptional)) return false
    this.notice = null
    try {
      await reply.send(text)
    } catch (error) {
      this.say(words(error), 'bad')
      return false
    }
    if (this.reply === reply) this.ask(null)
    return true
  }

  say(text: string, tone: Notice['tone'] = 'quiet'): void {
    this.notice = { text, tone }
    this.onChange()
  }

  /** The answer to a command, which stays in the chat. */
  card(lines: Card['lines']): Card {
    const card = { after: this.chat?.turns.length ?? 0, lines }
    this.cards.push(card)
    this.onChange()
    return card
  }

  /** A page that the person opens on another computer: it stays in the chat, whole, so that it can be copied. */
  private showAddress(url: string): void {
    this.card((cells) => [...wrap([{ text: 'Open this page where you are:' }], cells), ...hardWrap(url, cells, { underline: true }), ...wrap([{ text: 'Then paste the code that it shows, or the address that it ends at, when it could not come back here by itself.', style: { tone: 'quiet' } }], cells)])
  }

  /** Runs what a person chose; a failure is told, not thrown. */
  async run(what: () => unknown): Promise<void> {
    try {
      await what()
    } catch (error) {
      this.say(words(error), 'bad')
    }
    this.onChange()
  }

  /** What the person was told about already, as `signature` words it */
  private knownParts = ''

  /** Asks about the hooks and sources of the folder that nobody allowed yet. */
  private async askNewParts(): Promise<void> {
    const found = await partsToTell(this, this.knownParts)
    if (!found) return
    this.knownParts = found.signature
    await askParts(this, found.parts)
  }

  /** The person changed it themselves: nothing about it is news. */
  async knowParts(): Promise<void> {
    this.knownParts = (await partsToTell(this, ''))?.signature ?? ''
  }

  /** The same in the middle of the work: words, and no question over what is being written. */
  async tellParts(): Promise<void> {
    if (this.state !== 'ready' || !this.isTrusted || this.opened?.id.startsWith('folder')) return
    try {
      const found = await partsToTell(this, this.knownParts)
      if (!found) return
      this.knownParts = found.signature
      this.say(`${waitingWords(found.parts)}: /trust`, 'warn')
    } catch {
      // The engine that answers next is asked again with the next message
    }
  }

  async distrust(): Promise<void> {
    const answer = await this.api.removeTrustedFolder(this.folder)
    if (!answer.success) throw new Error(answer.error ?? 'The trust could not be taken away.')
    await this.readTrust()
    this.say(this.isTrusted ? 'This folder is still trusted, because a folder above it is.' : 'This folder is not trusted any more: its hooks, sources, skills and instructions are off.', this.isTrusted ? 'warn' : 'quiet')
  }

  async askTrust(): Promise<void> {
    const { folder } = this
    // A folder that nobody can trust says why, without a question
    const refusal = await this.api.getTrustRefusal(folder)
    if (typeof refusal === 'string') return this.say(refusal, 'warn')
    await new Promise<void>((done) => {
      const end = () => { this.show(null); done() }
      this.show({
        id: 'trust',
        isFromWork: true,
        body: (cells) => [
          ...wrap([{ text: 'Do you trust the files in this folder?', style: { tone: 'warn', bold: true } }, { text: `  ${folder}` }], cells),
          ...wrap([{ text: 'A trusted folder may bring its own hooks, sources, skills and instructions, and commands in it can run without asking. Trust only what you or your team wrote.', style: { tone: 'quiet' } }], cells),
        ],
        options: [
          {
            label: 'Yes, I trust this folder',
            means: 'always',
            run: async () => {
              const answer = await this.api.addTrustedFolder(folder)
              if (!answer.success) throw new Error(answer.error ?? 'This folder cannot be trusted.')
              this.isTrusted = true
              end()
            },
          },
          { label: 'No, work without them', detail: 'hooks, sources, skills and instructions of the folder stay off, and commands ask first', means: 'no', run: end },
        ],
        cancel: end,
      })
    })
  }

  /** A new key could not be saved either while the saved ones are locked. */
  private async needKey(): Promise<void> {
    if (await areKeysLocked(this.api)) this.say(LOCKED, 'bad')
    else if (!this.opened) this.askForKey()
  }

  /** No model can be used yet: a key from the environment, or one that is typed. */
  askForKey(then?: () => unknown): void {
    const found = keysInEnv(this.options.env)
    const use = ({ provider, key }: { provider: KeyInEnv['provider']; key: string }) => async () => {
      this.say(`Trying the key at ${provider.name}…`)
      await setUpProvider(this.api, { provider, key })
      await this.readConnections()
      this.show(null)
      this.say(`${provider.name} is ready.`, 'good')
      await then?.()
      await this.sendWaiting()
    }
    this.show({
      id: 'key',
      body: (cells) => wrap([{ text: 'Which model should do the work?', style: { bold: true } }, { text: ' No provider is set up on this computer yet. A key is kept in the store of the system, and the desktop app uses the same one.', style: { tone: 'quiet' } }], cells),
      options: [
        ...found.map((one) => ({ label: `Use the key in ${one.variable}`, detail: one.provider.name, run: use(one) })),
        { label: 'Type the key of a provider', needsSecret: true, run: () => this.pickProvider(use) },
      ],
      cancel: () => this.show(null),
    })
  }

  private pickProvider(use: (one: { provider: KeyInEnv['provider']; key: string }) => () => Promise<void>): void {
    void this.run(async () => this.show({
      id: 'provider',
      isSearched: true,
      body: () => [[{ text: 'Whose key is it?', style: { bold: true } }]],
      options: (await allProviders(this.api)).map((provider) => ({
        label: provider.name,
        run: () => {
          this.show(null)
          this.ask({
            prompt: `The key of ${provider.name}`,
            isSecret: true,
            send: async (text) => { await use({ provider, key: text.trim() })() },
            cancel: () => { this.ask(null); this.askForKey() },
          })
        },
      })),
      cancel: () => this.askForKey(),
    }))
  }

  // ---- the chat ----

  /** Opens a chat that exists. */
  async open(id: string): Promise<boolean> {
    const chat = await this.connectChat(id)
    if (!chat) return false
    this.chat?.close()
    this.chat = chat
    this.cards = []
    this.reply = null
    this.workingSince = chat.isWorking ? Date.now() : null
    await this.giveShell(id)
    await this.readTrust()
    void this.tellParts()
    const draft = await this.api.getDraft(id).catch(() => null)
    if (draft?.text) this.onGiveBack(draft.text)
    if (!this.isOpening) await this.takeAlong()
    this.onChange()
    return true
  }

  private async connectChat(id: string): Promise<Chat | null> {
    let asked = 0
    const chat: Chat | null = await Chat.open(this.options.engine, id, {
      change: () => {
        if (!chat) return
        if (chat.isWorking) this.workingSince ??= Date.now()
        const count = chat.asks.length
        if (count > asked) this.onCall('asks')
        asked = count
        // A question that is gone takes its answer with it
        if (this.replyFor && !chat.asks.some((ask) => ask.id === this.replyFor)) { this.reply = null; this.replyFor = null }
        this.onChange()
      },
      end: () => {
        if (this.workingSince && Date.now() - this.workingSince > 15_000) this.onCall('done')
        this.workingSince = null
      },
      giveBack: (text) => this.onGiveBack(text),
    })
    asked = chat?.asks.length ?? 0
    return chat
  }

  /** The chat, made now when there is none yet: an empty one is never left behind by a program that was only looked at. */
  async ensureChat(): Promise<Chat> {
    if (this.chat) return this.chat
    this.isMaking ??= this.make().finally(() => { this.isMaking = null })
    return this.isMaking
  }

  private async make(): Promise<Chat> {
    const { mode, thinking, model, connection, costLimitUsd, sources } = this.wishes
    const wanted: CreateSessionOptions = {
      workingDirectory: this.options.folder,
      ...(mode ? { permissionMode: mode } : {}),
      ...(thinking ? { thinkingLevel: thinking } : {}),
      ...(model ? { model } : {}),
      ...(connection ? { llmConnection: connection } : {}),
      ...(costLimitUsd ? { costLimitUsd } : {}),
      // Someone in a terminal works on code, unless the workspace says something else
      ...(this.settings?.codingMode === undefined ? { codingMode: true } : {}),
      ...(sources?.length ? { enabledSourceSlugs: [...new Set([...this.settings?.enabledSourceSlugs ?? [], ...await sourcesNamed(this.api, this.workspace, sources)])] } : {}),
    }
    this.along = {}
    const session = await this.api.createSession(this.workspace, wanted)
    await this.open(session.id)
    return this.chat!
  }

  /** A new chat with what is chosen now; the old one stays as it is. */
  startAnew(): void {
    this.chat?.close()
    this.chat = null
    this.along = {}
    this.cards = []
    this.reply = null
    this.opened = null
    this.workingSince = null
    this.onChange()
  }

  /** Words of the person for the agent. Kept until there is something to send them to. */
  async send(text: string, files?: SentFiles): Promise<void> {
    this.notice = null
    // Seen from here on, also while its chat is made: until then nothing would say that Enter did something
    this.waiting.push({ text, ...(files ? { files } : {}) })
    this.onChange()
    if (this.state === 'ready' && !this.opened && !usable(this.connections).length) await this.needKey()
    else await this.sendWaiting()
    this.onChange()
  }

  /** Whether what is written now goes to the agent, or waits for something first */
  get canSend(): boolean {
    return this.state === 'ready' && this.opened?.id !== 'trust' && !this.opened?.id.startsWith('folder-') && usable(this.connections).length > 0
  }

  /** What was written and not sent yet. */
  get unsent(): readonly string[] { return this.waiting.map((one) => one.text) }

  /** The person does not want it sent any more. */
  takeBack(): void { this.waiting.length = 0 }

  private async sendWaiting(): Promise<void> {
    while (this.waiting.length && this.canSend) {
      let chat: Chat
      try {
        chat = await this.ensureChat()
      } catch (error) {
        // The engine that answers next gets it (`back`)
        if (error instanceof EngineGoneError || error instanceof EngineError) return
        for (const { text } of this.waiting.splice(0)) this.onGiveBack(text)
        throw error
      }
      const next = this.waiting.shift()
      if (next) await chat.send(next.text, {}, undefined, next.files)
    }
    void this.tellParts()
  }

  async stop(): Promise<void> {
    if (!this.chat?.isWorking) return
    this.reply = null
    await this.chat.stop()
  }

  // ---- what the person chooses ----

  async setMode(mode: PermissionMode): Promise<void> {
    this.wishes.mode = mode
    if (this.chat) await this.chat.command({ type: 'setPermissionMode', mode })
    this.onChange()
  }

  /** The next of the modes that the workspace lets a person go through; the one without any question is chosen by name only. */
  async cycleMode(): Promise<void> {
    const cycle = permissionModeCycle(this.settings?.cyclablePermissionModes)
    await this.setMode(cycle[(cycle.indexOf(this.mode) + 1) % cycle.length]!)
  }

  async setThinking(level: ThinkingLevel): Promise<void> {
    this.wishes.thinking = level
    if (this.chat) await this.chat.command({ type: 'setThinkingLevel', level })
    this.onChange()
  }

  async setModel(model: string, connection: string): Promise<void> {
    if (this.chat) {
      // The connection of a chat is fixed with its first message; the engine says so if it must
      if (this.chat.session.llmConnection && this.chat.session.llmConnection !== connection) await this.chat.command({ type: 'setConnection', connectionSlug: connection })
      await this.api.setSessionModel(this.chat.id, this.workspace, model, connection)
    }
    this.wishes.model = model
    this.wishes.connection = connection
    this.onChange()
  }

  async setCostLimit(usd: number | null): Promise<void> {
    if (usd === null) delete this.wishes.costLimitUsd
    else this.wishes.costLimitUsd = usd
    if (this.chat) await this.chat.command({ type: 'setCostLimit', usd })
    this.onChange()
  }

  /** What stands in the message box when the program ends, so that it is there the next time, here or in the app. */
  async leave(draft: string): Promise<void> {
    if (this.chat && this.state === 'ready') await this.api.setDraft(this.chat.id, { text: draft }).catch(() => {})
    this.close()
  }

  /** Nobody looks any more. The chat stays. */
  close(): void {
    for (const off of this.offs.splice(0)) off()
    this.chat?.close()
  }
}
