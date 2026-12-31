/**
 * The workspace's screen (MCH-7): one display for the programs that are no web page, shared by everybody in the workspace
 * and by the agents. This module says whether there is one, who drives it, who sees it and when it ends; `server.ts` runs
 * it, `driver.ts` acts on it and `picture.ts` reads it. docs/cloud/screen.md describes the whole.
 *
 * - It is offered while the switch `cloud.desktop_screen` is on, the image has the programs and the workspace the memory.
 *   Offered means a socket: the display starts when the first program opens a window, or when a person presses Start.
 * - Its live picture and a person's input follow the Browser panel's rules (`BrowserLiveView`, `checkInput`).
 * - A person who drives it holds the agents' actions up (`forAgent`).
 * - It ends 10 minutes after its last use: a look at it, an input, an agent's action, a film, or a window that opened,
 *   closed or moved. The programs on it end with it.
 */
import { setTimeout as pause } from 'node:timers/promises'
import { BrowserLiveView, checkInput, InputQueue, InputRate, jpegSize, SILENT_LOG, type BrowserHostLog, type FrameShape, type LiveViewSource } from '@nexgile/browser-host'
import type { BrowserPanelCaller, IScreenHost } from '@nexgile/server-core/handlers'
import {
  BROWSER_LIVE_VIEW_LIMITS, BROWSER_TAKEOVER_MAX_MINUTES, isScreenSize, SCREEN_LIMITS, SCREEN_MESSAGES,
  type BrowserPanelFrame, type BrowserPanelInput, type BrowserPanelInputResult, type BrowserPanelWatchOptions, type BrowserPanelWatchResult,
  type ScreenSize, type ScreenState, type ScreenTakeoverAction,
} from '@nexgile/shared/protocol'
import { logEvent } from '../log.ts'
import { ScreenFilms, type ScreenFilmsOptions } from './film.ts'
import { jpegOf } from './picture.ts'
import { ScreenServer, type RunningScreen, type ScreenEnd, type ScreenServerOptions } from './server.ts'
import { assertMayDrive, ScreenTakeover } from './takeover.ts'

/** The live view knows its sources by name: there is one screen. */
const SCREEN = 'screen'
const FILM_TAP = 'film'
/** How often the picture is looked at while somebody watches, and right after an input. */
const LOOK_EVERY_MS = 100
const LOOK_AFTER_INPUT_MS = 16
const EAGER_FOR_MS = 500
/** Window events come in bursts: the state is told once they settle. */
const SETTLE_MS = 150
const SWEEP_MS = 5_000
/** An agent that did nothing for this long does not drive any more. */
const AGENT_STALE_MS = 2 * 60_000
/** How often a waiting agent looks whether it may go on. */
const WAIT_STEP_MS = 250

export interface WorkspaceScreenOptions {
  /** The runner's command launcher. */
  launch: ScreenServerOptions['launch']
  installed?: boolean
  /** The workspace's memory in MB; null when it has no limit. */
  memoryMb: number | null
  /** The test time scale shortens the waits (1 in production). */
  timeScale?: number
  now?: () => number
  log?: BrowserHostLog
  /** What films need: a folder of the runner's own, and the page of a browser that puts them together. */
  film?: Pick<ScreenFilmsOptions, 'dir' | 'openPage'>
  server?: Partial<Pick<ScreenServerOptions, 'socketDir' | 'pictureDir' | 'program' | 'windowManager' | 'display'>>
}

/** What an agent gets that may act on the screen now. */
export interface ScreenForAgent extends RunningScreen {
  size: ScreenSize
  /** A member had the screen since the agent's last action. */
  handedBack: boolean
}

export class WorkspaceScreen implements IScreenHost {
  private readonly server: ScreenServer
  private readonly live: BrowserLiveView
  private readonly takeovers: ScreenTakeover
  private readonly inputs = new InputQueue()
  readonly films: ScreenFilms | null
  private readonly rate: InputRate
  private readonly now: () => number
  private readonly scale: number
  private readonly stateListeners = new Set<(state: ScreenState) => void>()
  private readonly frameListeners = new Set<(clientId: string, frame: BrowserPanelFrame) => void>()
  private readonly sweeper: ReturnType<typeof setInterval>
  private on = false
  private running: RunningScreen | null = null
  private isStarting = false
  private size: ScreenSize = { ...SCREEN_LIMITS.defaultSize }
  private programs: string[] = []
  private memory = 0
  private ended: ScreenState['ended']
  private endReason: 'unused' | null = null
  private agent: { sessionId: string; at: number } | null = null
  /** How often a person took the screen or gave it back, and how often they had when each chat's agent used it last. */
  private hands = 0
  private readonly handsSeen = new Map<string, number>()
  private usedAt: number
  private eagerUntil = 0
  private look: { stop(): void; soon(): void } | null = null
  private settle: ReturnType<typeof setTimeout> | null = null
  private told = ''
  private switching: Promise<void> = Promise.resolve()

  constructor(private readonly options: WorkspaceScreenOptions) {
    this.now = options.now ?? Date.now
    this.scale = options.timeScale ?? 1
    this.usedAt = this.now()
    this.rate = new InputRate(BROWSER_LIVE_VIEW_LIMITS.eventsPerSecond, this.now)
    this.server = new ScreenServer({
      ...options.server,
      launch: options.launch,
      size: () => this.size,
      onStarting: () => {
        this.isStarting = true
        this.ended = undefined
        this.used()
        this.changed()
      },
      onRunning: running => this.began(running),
      onEnded: end => this.over(end),
    })
    this.takeovers = new ScreenTakeover({
      now: this.now,
      idleMs: BROWSER_LIVE_VIEW_LIMITS.holderIdleMs * this.scale,
      changed: (how) => {
        this.running?.driver.releaseAll()
        this.used()
        this.hands++
        if (how) this.films?.handedBack()
        logEvent('screen.takeover', { result: how ?? 'taken', holderSub: this.takeovers.holder?.sub ?? null })
        this.changed()
      },
    })
    this.live = new BrowserLiveView({
      source: this.source(),
      push: (clientId, _id, frame) => { for (const listener of this.frameListeners) listener(clientId, frame) },
      ...(options.log ? { log: options.log } : {}),
    })
    this.films = options.film ? new ScreenFilms({
      ...options.film,
      now: this.now,
      screen: SCREEN,
      tap: (_screen, onFrame, box) => this.live.tap(SCREEN, FILM_TAP, onFrame, box),
      untap: () => this.live.untap(SCREEN, FILM_TAP),
      picture: async (box) => {
        const pixels = this.running?.picture.take(this.size)
        if (!pixels) return null
        const data = (await jpegOf(pixels, { ...box, quality: BROWSER_LIVE_VIEW_LIMITS.quality })).toString('base64')
        return { data, ...jpegSize(data)!, pageWidth: pixels.width }
      },
      isHidden: () => this.running === null || this.takeovers.holder !== null,
      log: options.log ?? SILENT_LOG,
    }) : null
    this.sweeper = setInterval(() => this.sweep(), Math.max(200, SWEEP_MS * this.scale))
    this.sweeper.unref()
  }

  // -- Whether there is a screen ---------------------------------------------------

  private get status(): ScreenState['status'] {
    if (!this.on || this.options.installed === false) return 'off'
    if (this.options.memoryMb !== null && this.options.memoryMb < SCREEN_LIMITS.memoryMb) return 'too-small'
    if (this.running) return 'running'
    return this.isStarting ? 'starting' : 'ready'
  }

  /** The switch: on offers the screen, off ends it. */
  setOn(on: boolean): Promise<void> {
    if (this.on === on) return this.switching
    this.on = on
    const usable = this.status !== 'off' && this.status !== 'too-small'
    this.switching = this.switching.then(async () => {
      if (usable && this.on) await this.server.offer()
      else if (!this.on) await this.server.withdraw()
    }).catch((error: unknown) => {
      logEvent('screen.ended', { result: 'not_offered', reason: error instanceof Error ? error.message.slice(0, 300) : String(error) }, 'error')
    })
    this.changed()
    return this.switching
  }

  /** The screen while it runs. */
  get current(): RunningScreen | null {
    return this.running
  }

  /** Why no screen can be used now, in words; null when one can. */
  unavailable(): string | null {
    return this.status === 'off' ? SCREEN_MESSAGES.off : this.status === 'too-small' ? SCREEN_MESSAGES.tooSmall : null
  }

  private began(running: RunningScreen): void {
    this.running = running
    this.isStarting = false
    this.used()
    const look = () => {
      this.used()
      this.settle ??= setTimeout(() => {
        this.settle = null
        void this.readPrograms().catch(() => undefined)
      }, SETTLE_MS)
    }
    running.driver.onChange(look)
    // The window of the program that started the screen may be there already
    look()
    this.memory = this.server.memoryBytes()
    this.changed()
  }

  private over(end: ScreenEnd): void {
    const wasUp = this.running !== null || this.isStarting
    this.films?.screenGone()
    this.running = null
    this.isStarting = false
    this.programs = []
    this.agent = null
    this.live.instanceGone(SCREEN)
    if (wasUp) this.ended = this.endReason ?? end
    this.endReason = null
    this.takeovers.end('ended')
    if (wasUp) logEvent('screen.ended', { result: this.ended })
    this.changed()
  }

  /** The programs that have a window now; minimised ones come back, since there is no bar to do it from. */
  private async readPrograms(): Promise<void> {
    const running = this.running
    if (!running) return
    const windows = await running.driver.windows()
    if (this.running !== running) return
    const before = this.programs
    this.programs = [...new Set(windows.filter(window => !window.popup).map(window => window.app))]
    for (const program of this.programs) if (!before.includes(program)) this.films?.opened(program)
    this.memory = this.server.memoryBytes()
    this.changed()
    if (windows.some(window => window.minimized)) await running.driver.restoreMinimized()
  }

  private sweep(): void {
    this.takeovers.sweep()
    // Its message in the chat gives the screen back while a person has it (`messageFrom`)
    if (this.agent && !this.takeovers.holder && this.now() - this.agent.at >= AGENT_STALE_MS) {
      this.agent = null
      this.changed()
    }
    if (!this.running) return
    if (this.live.isWatched(SCREEN) || this.live.isTapped(SCREEN) || this.takeovers.holder) this.used()
    if (this.now() - this.usedAt < SCREEN_LIMITS.unusedMs * this.scale) return
    this.endReason = 'unused'
    void this.server.stop()
  }

  private used(): void {
    this.usedAt = this.now()
  }

  // -- Its state -------------------------------------------------------------------

  state(): ScreenState {
    const status = this.status
    const holder = this.takeovers.holder
    return {
      status,
      size: { ...this.size },
      programs: [...this.programs],
      ...(status === 'running' && this.memory > 0 ? { memoryBytes: this.memory } : {}),
      ...(holder ? { holder: { ...holder } } : {}),
      ...(this.agent ? { agentSessionId: this.agent.sessionId } : {}),
      ...(this.ended && status === 'ready' ? { ended: this.ended } : {}),
    }
  }

  onState(listener: (state: ScreenState) => void): void {
    this.stateListeners.add(listener)
  }

  private changed(): void {
    const state = this.state()
    const said = JSON.stringify(state)
    if (said === this.told) return
    this.told = said
    for (const listener of this.stateListeners) listener(state)
  }

  // -- A person ----------------------------------------------------------------------

  private refuseUnlessUsable(): void {
    const reason = this.unavailable()
    if (reason) throw new Error(reason)
  }

  private needRunning(): RunningScreen {
    this.refuseUnlessUsable()
    if (!this.running) throw new Error(SCREEN_MESSAGES.notRunning)
    return this.running
  }

  async start(caller: BrowserPanelCaller): Promise<ScreenState> {
    assertMayDrive(caller, 'start it')
    this.refuseUnlessUsable()
    await this.switching
    await this.server.start().catch(() => { throw new Error(SCREEN_MESSAGES.failed) })
    return this.state()
  }

  async stop(caller: BrowserPanelCaller): Promise<ScreenState> {
    this.takeovers.assertMayChange(caller, 'end it')
    await this.server.stop()
    return this.state()
  }

  takeover(action: ScreenTakeoverAction, caller: BrowserPanelCaller): void {
    if (action === 'take-over') this.needRunning()
    this.takeovers.act(action, caller)
  }

  async setSize(size: ScreenSize, caller: BrowserPanelCaller): Promise<ScreenState> {
    this.takeovers.assertMayChange(caller, 'change its size')
    this.refuseUnlessUsable()
    if (!isScreenSize(size)) throw new Error('This is not one of the screen\'s sizes.')
    const next = { width: size.width, height: size.height }
    const running = this.running
    if (running) {
      this.live.hold(SCREEN)
      const taken = await running.driver.setSize(next.width, next.height)
      if (taken) this.size = next
      running.picture.forget()
      await this.live.restart(SCREEN)
      if (!taken) throw new Error('The screen did not take this size.')
      await running.driver.bringBack()
    } else {
      this.size = next
    }
    this.used()
    this.changed()
    return this.state()
  }

  async copy(caller: BrowserPanelCaller): Promise<string | null> {
    this.takeovers.assertMayChange(caller, 'copy from it')
    this.used()
    return this.needRunning().driver.copied()
  }

  /** The member wrote to a chat: the screen is its agent's again, when they had taken it from that agent. */
  messageFrom(sessionId: string, from: string | undefined): void {
    if (this.agent?.sessionId === sessionId || this.waiting.has(sessionId)) this.takeovers.message(from)
  }

  // -- The live picture ----------------------------------------------------------------

  private source(): LiveViewSource {
    return {
      exists: () => this.running !== null,
      pageSize: () => ({ ...this.size }),
      start: async (_id, onFrame, box) => {
        this.look?.stop()
        this.running?.picture.forget()
        let timer: ReturnType<typeof setTimeout> | null = null
        let over = false
        let busy = false
        const step = async () => {
          timer = null
          const running = this.running
          if (over || busy || !running) return
          busy = true
          try {
            const pixels = running.picture.take(this.size, true)
            if (pixels) {
              const at = this.now()
              const jpeg = await jpegOf(pixels, box)
              if (!over) onFrame({ data: jpeg.toString('base64'), width: pixels.width, height: pixels.height, at })
            }
          } catch (error) {
            // The server is going away: its end says so
            logEvent('screen.picture', { result: 'failed', reason: error instanceof Error ? error.message.slice(0, 200) : String(error) }, 'warn')
          } finally {
            busy = false
          }
          if (!over && this.running) next()
        }
        const next = () => {
          if (timer) clearTimeout(timer)
          timer = setTimeout(() => void step(), this.now() < this.eagerUntil ? LOOK_AFTER_INPUT_MS : LOOK_EVERY_MS)
        }
        this.look = { stop: () => { over = true; if (timer) clearTimeout(timer) }, soon: () => { if (timer) next() } }
        void step()
      },
      stop: async () => {
        this.look?.stop()
        this.look = null
      },
    }
  }

  /** What was just done shows at once. */
  private eager(): void {
    this.eagerUntil = this.now() + EAGER_FOR_MS
    this.look?.soon()
  }

  watch(options: BrowserPanelWatchOptions | undefined, caller: BrowserPanelCaller): Promise<BrowserPanelWatchResult> {
    this.needRunning()
    this.used()
    return this.live.watch(caller.clientId, SCREEN, options)
  }

  unwatch(caller: BrowserPanelCaller): void {
    this.live.unwatch(caller.clientId, SCREEN)
  }

  frameAck(seq: unknown, caller: BrowserPanelCaller): void {
    this.live.ack(caller.clientId, SCREEN, seq)
  }

  onFrame(listener: (clientId: string, frame: BrowserPanelFrame) => void): void {
    this.frameListeners.add(listener)
  }

  releaseClient(clientId: string): void {
    this.live.releaseClient(clientId)
  }

  // -- A person's input ------------------------------------------------------------------

  async input(input: unknown, caller: BrowserPanelCaller): Promise<BrowserPanelInputResult> {
    const running = this.running
    if (!running) return { accepted: false, applied: 0, reason: 'unknown-instance' }
    const checked = checkInput(input)
    if (!this.takeovers.takesInput(caller)) return { accepted: false, applied: 0, reason: 'not-holder' }
    if ('refusal' in checked) return { accepted: false, applied: 0, reason: checked.refusal }
    const allowed = this.rate.take(caller.clientId, checked.events.length)
    this.used()
    // On the picture this person has now; the queue may take a while
    const seen = this.live.frameGeometry(SCREEN, caller.clientId)
    let applied = 0
    const stopped = await this.inputs.run(async (): Promise<BrowserPanelInputResult['reason'] | null> => {
      for (const event of checked.events.slice(0, allowed)) {
        if (this.running !== running) return 'unknown-instance'
        // Given back while the events before this one were typed
        if (this.takeovers.holder?.sub !== caller.sub) return 'not-holder'
        await running.driver.person(this.onScreen(event, seen))
        applied++
      }
      await running.driver.sync()
      return null
    }).catch(() => (this.running === running ? 'invalid' : 'unknown-instance') as BrowserPanelInputResult['reason'])
    this.eager()
    if (stopped) return { accepted: false, applied, reason: stopped }
    return allowed < checked.events.length ? { accepted: false, applied, reason: 'rate' } : { accepted: true, applied }
  }

  /** From the pixels of the frame somebody saw to the screen's. */
  private onScreen(event: BrowserPanelInput, frame: FrameShape | null): BrowserPanelInput {
    if (event.kind !== 'mouse' && event.kind !== 'wheel') return event
    const [across, down] = frame ? [frame.pageWidth / frame.width, frame.pageHeight / frame.height] : [1, 1]
    const inside = (at: number, end: number) => Math.min(end - 1, Math.max(0, Math.round(at)))
    return { ...event, x: inside(event.x * across, this.size.width), y: inside(event.y * down, this.size.height) }
  }

  // -- The agents ----------------------------------------------------------------------------

  private readonly waiting = new Set<string>()

  /**
   * The screen for an action of `sessionId`'s agent: starts it when it does not run, and waits while a person or the agent
   * of another chat has it; who waits longest is next. `goOn` false (the turn was stopped) ends the wait.
   */
  async forAgent(sessionId: string, goOn: () => boolean): Promise<ScreenForAgent> {
    this.refuseUnlessUsable()
    await this.switching
    const until = this.now() + BROWSER_TAKEOVER_MAX_MINUTES * 60_000 * this.scale
    this.waiting.add(sessionId)
    try {
      while (this.takeovers.holder || this.isOthers(sessionId)) {
        const who = this.takeovers.holder ? 'A person' : 'Another chat'
        if (!goOn()) throw new Error(`The turn was stopped while ${who.toLowerCase()} had the screen, so nothing was done.`)
        if (this.now() >= until) {
          throw new Error(`${who} has had the screen for ${BROWSER_TAKEOVER_MAX_MINUTES} minutes, so nothing was done. ${this.takeovers.holder ? 'Ask them in the chat to press Give back in the Screen panel, or go' : 'Go'} on without the screen.`)
        }
        await pause(WAIT_STEP_MS)
      }
      this.agent = { sessionId, at: this.now() }
    } finally {
      this.waiting.delete(sessionId)
    }
    await this.server.start().catch(() => { throw new Error(SCREEN_MESSAGES.failed) })
    const running = this.needRunning()
    this.used()
    this.agent = { sessionId, at: this.now() }
    this.changed()
    const seen = this.handsSeen.get(sessionId)
    this.handsSeen.set(sessionId, this.hands)
    return { ...running, size: { ...this.size }, handedBack: seen !== undefined && seen !== this.hands }
  }

  /** Whether the agent of another chat has the screen, or waits for it longer. */
  private isOthers(sessionId: string): boolean {
    if (this.agent) return this.agent.sessionId !== sessionId
    const [first] = this.waiting
    return first !== undefined && first !== sessionId
  }

  /** The agent's action is done: what it changed shows soon. */
  agentActed(): void {
    this.eager()
  }

  /** The chat's turn is over: its agent does not drive any more. */
  agentLeft(sessionId: string): void {
    this.films?.discard(sessionId)
    if (this.agent?.sessionId !== sessionId) return
    this.agent = null
    this.changed()
  }

  get idle(): boolean {
    return this.running === null && !this.isStarting
  }

  /** The runner stops. */
  async shutdown(): Promise<void> {
    clearInterval(this.sweeper)
    if (this.settle) clearTimeout(this.settle)
    this.on = false
    await this.switching
    await this.server.withdraw()
  }
}
