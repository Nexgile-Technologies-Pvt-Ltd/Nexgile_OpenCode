/** One session of an editor: a chat of this computer with what was chosen for it, its turns, and what waits for the person. */
import type { PermissionMode } from '@nexgile/shared/agent/mode-types'
import type { ShownCommand } from '@nexgile/shared/agent/editor'
import { PERMISSION_MODE_PICKER_ORDER } from '@nexgile/shared/agent/mode-types'
import { THINKING_LEVELS, type ThinkingLevel } from '@nexgile/shared/agent/thinking-levels'
import type { SentFiles } from '../chat/chat'
import { choicesOf, usable, type ModelChoice } from '../engine/models'
import { clean, type Line } from '../screen/text'
import { menuOf, submit, type Face } from '../talk/commands'
import type { Talk } from '../talk/talk'
import { t } from '../words'
import { Asks } from './asks'
import { Bridge } from './bridge'
import { named, type Written } from './content'
import { showsOlderText } from './editor'
import { RPC_ERROR, RpcError, type Peer } from './json-rpc'
import type { ClientCapabilities, ConfigOption, SessionState, SessionUpdate, StopReason } from './protocol'
import { CommandTerminals } from './terminals'

/** The names of `--mode`, which an editor may keep in its settings. */
const MODE_IDS: Record<PermissionMode, string> = { safe: 'plan', ask: 'manual', 'accept-edits': 'edits', guarded: 'auto', 'allow-all': 'bypass' }
const MODE_DETAILS: Record<PermissionMode, string> = { ask: 'mode.askFullDesc', 'accept-edits': 'mode.acceptEditsDesc', safe: 'mode.exploreFullDesc', guarded: 'mode.guardedDesc', 'allow-all': 'mode.executeFullDesc' }

/** What the editor does itself: it has its own list of chats, its own copy, and nothing folds here */
const NOT_HERE = new Set(['quit', 'exit', 'new', 'clear', 'resume', 'continue', 'sessions', 'steps', 'copy', 'help'])
/** What it has its own choice for; written out, they work */
const CHOSEN_BESIDE = new Set(['model', 'mode', 'effort'])

/** Between two turns that follow each other by themselves the chat rests for a moment */
const RESTS_MS = 150
/** An engine that does not say that it stopped is not waited for any longer */
const STOPS_WITHIN_MS = 10_000
const LOOKS_EVERY_MS = 20
/** What changed the mode is told to everybody, also to this program, a moment later */
const MODE_TOLD_WITHIN_MS = 1_000

const sleep = (ms: number) => new Promise<void>((done) => { setTimeout(done, ms) })
const wrong = (message: string): RpcError => new RpcError(RPC_ERROR.invalidParams, message)
const valueOf = (choice: ModelChoice): string => `${choice.connection}/${choice.model}`

export const NO_MODEL = 'No model is set up on this computer yet. Run nexgile login in a terminal once, or open the Nexgile app, and try again.'

export interface SessionPlace {
  talk: Talk
  peer: Peer
  client: ClientCapabilities
  doctor(): Promise<Line[]>
}

export class AcpSession {
  readonly id: string
  private readonly terminals: CommandTerminals | null
  private readonly bridge: Bridge
  private readonly asks: Asks
  private turn: { isStopped: boolean } | null = null
  private isLooking = false
  private isOpen = false
  private hasAskedFirst = false
  private told = { mode: '', options: '', commands: '' }
  /** Everybody who waits for something to change */
  private waiters: Array<() => void> = []
  private changes = 0
  /** Files that the editor wrote: whether its window is being looked at, or the person was told that it is older */
  private readonly windows = new Map<string, 'looks' | 'told'>()

  constructor(private readonly place: SessionPlace) {
    const { talk, peer, client } = place
    this.id = talk.chat!.id
    const send = (update: SessionUpdate) => peer.notify('session/update', { sessionId: this.id, update })
    this.terminals = client.terminal ? new CommandTerminals({ peer, sessionId: this.id, onChange: () => this.changed() }) : null
    this.bridge = new Bridge({ talk, send, hasNotices: !!client.session?.notices, terminals: this.terminals })
    this.asks = new Asks({
      talk, peer, bridge: this.bridge, sessionId: this.id, send, change: () => this.wake(),
      forms: { hasFields: !!client.elicitation?.form, hasPages: !!client.elicitation?.url },
    })
    talk.onChange = () => this.changed()
    // The editor keeps what was written in it
    talk.onGiveBack = () => {}
  }

  private get talk(): Talk { return this.place.talk }

  get isWorking(): boolean { return !!this.turn }
  get folder(): string { return this.talk.folder }

  private wake(): void {
    this.changes++
    for (const waiter of this.waiters.splice(0)) waiter()
  }

  private changed(): void {
    if (this.isLooking) return
    this.isLooking = true
    setTimeout(() => { this.isLooking = false; this.look() }, LOOKS_EVERY_MS)
  }

  private look(): void {
    if (!this.isOpen) return
    this.bridge.sync()
    this.tellChoices()
    this.asks.look()
    this.wake()
  }

  /** Tells the whole chat from its beginning (`session/load`), before the answer to that. */
  replay(): void { this.bridge.replay() }

  /** The editor does not want what is there already. */
  skip(): void { this.bridge.skip() }

  /** A command of the agent begins to run. */
  show(command: ShownCommand): void { void this.terminals?.open(command) }

  /** The editor wrote a file. Where its window keeps an older text, the person hears of it, once for each file until both are the same again. */
  async wrote(path: string): Promise<void> {
    const before = this.windows.get(path)
    if (before === 'looks') return
    this.windows.set(path, 'looks')
    if (!await showsOlderText(this.place.peer, this.id, path)) { this.windows.delete(path); return }
    this.windows.set(path, 'told')
    if (before === 'told' || !this.isOpen) return
    this.bridge.tell({ text: `Your editor still shows an older text of ${named(path, this.folder)}, because something in it was not saved. The file itself has the change of the agent. Load it again in the editor before you type on in it (in VS Code: "File: Revert File"), or the change is lost when you save.`, tone: 'warn' })
  }

  /** The editor knows the session now: what happens in it is told from here on. */
  open(remarks: string[] = []): void {
    this.isOpen = true
    for (const text of remarks) this.bridge.tell({ text, tone: 'warn' })
    this.look()
    void this.tellCommands()
  }

  // ---- what can be chosen ----

  get state(): SessionState {
    const { talk } = this
    const choices = choicesOf(talk.connections)
    const several = new Set(choices.map((one) => one.connection)).size > 1
    const current = choices.find((one) => one.model === talk.model && one.connection === talk.connection?.slug)
    const model = (one: ModelChoice) => ({ value: valueOf(one), name: clean(one.name) })
    const availableModes = PERMISSION_MODE_PICKER_ORDER.map((mode) => ({ id: MODE_IDS[mode], name: t(`mode.${mode}`), description: t(MODE_DETAILS[mode]) }))
    const configOptions: ConfigOption[] = [
      { type: 'select', id: 'mode', category: 'mode', name: 'Mode', description: 'What the agent may do without asking', currentValue: MODE_IDS[talk.mode], options: availableModes.map(({ id, ...one }) => ({ value: id, ...one })) },
      ...(current ? [{
        type: 'select' as const, id: 'model', category: 'model' as const, name: 'Model', currentValue: valueOf(current),
        options: several
          ? [...Map.groupBy(choices, (one) => one.connection)].map(([group, list]) => ({ group, name: clean(list[0]!.connectionName), options: list.map(model) }))
          : choices.map(model),
      }] : []),
      { type: 'select', id: 'effort', category: 'thought_level', name: 'Effort', description: 'How long the model may think', currentValue: talk.thinking, options: THINKING_LEVELS.map((level) => ({ value: level.id, name: t(level.nameKey), description: t(level.descriptionKey) })) },
    ]
    return { modes: { currentModeId: MODE_IDS[talk.mode], availableModes }, configOptions }
  }

  /** As an answer that the editor gets: what it says is told. */
  takeState(): SessionState {
    const { state } = this
    this.told = { ...this.told, mode: state.modes.currentModeId, options: JSON.stringify(state.configOptions) }
    return state
  }

  /** Also what was chosen in the app or in a terminal, and what the engine changed. */
  private tellChoices(): void {
    const { modes, configOptions } = this.state
    const send = (update: SessionUpdate) => this.place.peer.notify('session/update', { sessionId: this.id, update })
    if (modes.currentModeId !== this.told.mode) {
      this.told.mode = modes.currentModeId
      send({ sessionUpdate: 'current_mode_update', currentModeId: modes.currentModeId })
    }
    const sign = JSON.stringify(configOptions)
    if (sign !== this.told.options) {
      this.told.options = sign
      send({ sessionUpdate: 'config_option_update', configOptions })
    }
  }

  async setMode(id: string): Promise<void> {
    const mode = PERMISSION_MODE_PICKER_ORDER.find((one) => MODE_IDS[one] === id)
    if (!mode) throw wrong(`There is no mode "${id}".`)
    await this.talk.setMode(mode)
    for (const until = Date.now() + MODE_TOLD_WITHIN_MS; this.talk.mode !== mode && Date.now() < until;) await this.change(50)
    this.tellChoices()
    // The engine decides, as everywhere: an organisation may forbid one
    if (this.talk.mode !== mode) throw wrong(`${t(`mode.${mode}`)} is not allowed here. The chat is in ${t(`mode.${this.talk.mode}`)}.`)
  }

  async setOption(id: string, value: unknown): Promise<SessionState['configOptions']> {
    if (typeof value !== 'string') throw wrong(`"${id}" takes one of its values.`)
    if (id === 'mode') await this.setMode(value)
    else if (id === 'effort') {
      const level = THINKING_LEVELS.find((one) => one.id === value)
      if (!level) throw wrong(`There is no effort "${value}".`)
      await this.talk.setThinking(level.id as ThinkingLevel)
    } else if (id === 'model') {
      const choice = choicesOf(this.talk.connections).find((one) => valueOf(one) === value)
      if (!choice) throw wrong(`There is no model "${value}".`)
      await this.talk.setModel(choice.model, choice.connection)
    } else throw wrong(`There is no option "${id}".`)
    this.tellChoices()
    return this.takeState().configOptions
  }

  private async tellCommands(): Promise<void> {
    const menu = (await menuOf(this.talk).catch(() => [])).filter((one) => !NOT_HERE.has(one.name) && !CHOSEN_BESIDE.has(one.name))
    const availableCommands = menu.map(({ name, description, hint }) => ({ name, description: clean(description), ...(hint ? { input: { hint } } : {}) }))
    const sign = JSON.stringify(availableCommands)
    if (!menu.length || sign === this.told.commands) return
    this.told.commands = sign
    this.place.peer.notify('session/update', { sessionId: this.id, update: { sessionUpdate: 'available_commands_update', availableCommands } })
  }

  // ---- the turns ----

  async prompt({ text, files }: Written, signal: AbortSignal): Promise<{ stopReason: StopReason }> {
    if (this.turn) throw new RpcError(RPC_ERROR.invalidRequest, 'This session is at work on a prompt. Stop it, or wait for its end.')
    const turn = this.turn = { isStopped: false }
    this.bridge.begins()
    const onAbort = () => { void this.cancel() }
    signal.addEventListener('abort', onAbort, { once: true })
    try {
      if (!await this.asks.take(text)) await this.send(turn, text, files)
      await this.rest(turn)
      this.bridge.sync()
      await this.bridge.settled()
      if (turn.isStopped) return { stopReason: 'cancelled' }
      const problem = this.bridge.takeFailure() ?? this.talk.chat?.problem ?? null
      if (problem) throw new RpcError(RPC_ERROR.internal, clean(problem))
      return { stopReason: 'end_turn' }
    } finally {
      signal.removeEventListener('abort', onAbort)
      this.turn = null
    }
  }

  private async send(turn: { isStopped: boolean }, text: string, files: Written['files']): Promise<void> {
    const { talk } = this
    if (!usable(talk.connections).length) await talk.readConnections()
    if (!usable(talk.connections).length) throw new RpcError(RPC_ERROR.authRequired, NO_MODEL)
    if (!this.hasAskedFirst) {
      this.hasAskedFirst = true
      // Trust in the folder, and what it brings: asked when the work begins, and not when an editor is opened
      await talk.askFirst()
    }
    if (turn.isStopped) return
    const command = /^\/([\w:.-]+)/.exec(text)?.[1]?.toLowerCase()
    if (command && NOT_HERE.has(command)) return this.bridge.say(`The editor itself does what \`/${command}\` does elsewhere.`)
    await submit(talk, text, this.face, await this.store(files))
    void this.tellCommands()
  }

  private async store(files: Written['files']): Promise<SentFiles | undefined> {
    if (!files.length) return undefined
    const stored = await Promise.all(files.map((file) => this.talk.api.storeAttachment(this.id, file)))
    return { attachments: files.map((file, i) => ({ ...file, storedPath: stored[i]!.storedPath })), stored }
  }

  private readonly face: Face = { quit: () => {}, toggleSteps: () => false, copy: () => false, doctor: () => this.place.doctor() }

  /** Until the agent has nothing to do any more, or waits for words of the person. */
  private async rest(turn: { isStopped: boolean }): Promise<void> {
    const { talk, asks } = this
    const isAtRest = () => !asks.isBusy && !talk.dialog && !talk.reply && !talk.chat?.isWorking && !talk.unsent.length
    while (!turn.isStopped) {
      asks.look()
      if (asks.waitsForWords) return
      if (isAtRest()) {
        const { changes } = this
        await sleep(RESTS_MS)
        if (changes === this.changes && isAtRest()) return
      } else await this.change(1_000)
    }
    const until = Date.now() + STOPS_WITHIN_MS
    while (talk.chat?.isWorking && talk.state === 'ready' && Date.now() < until) await this.change(500)
  }

  /** The next change, or the time is over. */
  private async change(ms: number): Promise<void> {
    let timer: ReturnType<typeof setTimeout> | undefined
    await new Promise<void>((done) => { this.waiters.push(done); timer = setTimeout(done, ms) })
    clearTimeout(timer)
  }

  async cancel(): Promise<void> {
    const { turn, talk } = this
    if (turn) turn.isStopped = true
    const isWaiting = this.asks.waitsForWords
    this.asks.drop()
    // A question of the program itself is no work that could be stopped
    if (talk.dialog && !talk.asked) await talk.run(() => talk.dialog?.cancel())
    if (turn || isWaiting) await talk.run(() => talk.stop())
    talk.takeBack()
    this.wake()
  }

  /** Looks at the chat no longer; what works in it goes on. */
  leave(): void {
    this.asks.close()
    this.isOpen = false
    this.talk.onChange = () => {}
    this.talk.close()
  }

  /** The editor is done with it. The chat stays, unless nobody ever wrote in it. */
  async close(isNew: boolean): Promise<void> {
    const { talk } = this
    if (talk.state === 'ready') await this.cancel()
    this.leave()
    if (isNew && talk.state === 'ready') await talk.api.deleteSession(this.id, { ifUnused: true }).catch(() => {})
  }
}
