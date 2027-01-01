/**
 * The workspace's screen (MCH-7): one display for the programs that are no web page, shared by everybody in the workspace
 * and by the agents. This module says whether there is one, who drives it, who sees it and when it ends; `server.ts` runs
 * it, `driver.ts` acts on it and `picture.ts` reads it. docs/cloud/screen.md describes the whole.
 *
 * - It is offered while the switch `cloud.desktop_screen` is on, the image has the programs and the workspace the memory.
 *   Offered means a socket: the display starts when the first program opens a window, or when a person presses Start.
 * - Who watches it, who drives it and which agent uses it: `surface.ts`.
 * - It ends 10 minutes after its last use: a look at it, an input, an agent's action, a film, or a window that opened,
 *   closed or moved. The programs on it end with it.
 */
import type { BrowserHostLog } from '@nexgile/browser-host'
import type { BrowserPanelCaller, IScreenHost } from '@nexgile/server-core/handlers'
import {
  isScreenSize, SCREEN_LIMITS, SCREEN_MESSAGES,
  type BrowserPanelFrame, type BrowserPanelInputResult, type BrowserPanelWatchOptions, type BrowserPanelWatchResult, type ScreenSize, type ScreenState, type ScreenTakeoverAction,
} from '@nexgile/shared/protocol'
import { logEvent } from '../log.ts'
import type { ScreenFilms, ScreenFilmsOptions } from './film.ts'
import { OwnScreen, type OwnScreenOptions } from './own/server.ts'
import { ScreenServer, type RunningScreen, type ScreenEnd, type ScreenServerOptions, type ServesScreen } from './server.ts'
import { LiveSurface, type SurfaceDriver } from './surface.ts'
import { assertMayDrive } from './takeover.ts'

/** The live view knows its sources by name: there is one screen. */
const SCREEN = 'screen'
/** Window events come in bursts: the state is told once they settle. */
const SETTLE_MS = 150
const SWEEP_MS = 5_000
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
  /** MCH-11: the screen of a company's Windows or Mac, in the place of a display of the workspace's own. */
  own?: Pick<OwnScreenOptions, 'system' | 'folder' | 'start'>
}

/** What an agent gets that may act on the screen now. */
export interface ScreenForAgent extends RunningScreen {
  size: ScreenSize
  /** A member had the screen since the agent's last action. */
  handedBack: boolean
}

/** The display as people see it and use it. */
class ScreenOfPeople implements RunningScreen, SurfaceDriver {
  readonly driver: RunningScreen['driver']
  readonly picture: RunningScreen['picture']

  constructor({ driver, picture }: RunningScreen, private readonly size: () => ScreenSize) {
    this.driver = driver
    this.picture = picture
  }

  take(onlyChanged: boolean): ReturnType<RunningScreen['picture']['take']> {
    return this.picture.take(this.size(), onlyChanged)
  }

  forget(): void {
    this.picture.forget()
  }

  person(event: Parameters<RunningScreen['driver']['person']>[0]): Promise<void> {
    return this.driver.person(event)
  }

  sync(): Promise<unknown> {
    return this.driver.sync()
  }

  releaseAll(): void {
    this.driver.releaseAll()
  }
}

export class WorkspaceScreen implements IScreenHost {
  private readonly server: ServesScreen
  private readonly surface: LiveSurface<ScreenOfPeople>
  private readonly now: () => number
  private readonly scale: number
  private readonly stateListeners = new Set<(state: ScreenState) => void>()
  private readonly sweeper: ReturnType<typeof setInterval>
  private on = false
  private running: ScreenOfPeople | null = null
  private isStarting = false
  private size: ScreenSize = { ...SCREEN_LIMITS.defaultSize }
  private programs: string[] = []
  private memory = 0
  private ended: ScreenState['ended']
  private endReason: 'unused' | null = null
  private usedAt: number
  private settle: ReturnType<typeof setTimeout> | null = null
  private told = ''
  private switching: Promise<void> = Promise.resolve()

  constructor(private readonly options: WorkspaceScreenOptions) {
    this.now = options.now ?? Date.now
    this.scale = options.timeScale ?? 1
    this.usedAt = this.now()
    const told = {
      onStarting: () => {
        this.isStarting = true
        this.ended = undefined
        this.used()
        this.changed()
      },
      onRunning: (running: RunningScreen) => this.began(running),
      onEnded: (end: ScreenEnd) => this.over(end),
    }
    this.server = options.own
      ? new OwnScreen({ ...options.own, ...told, timeScale: this.scale, onReason: () => this.changed(), onSize: size => this.hasSize(size) })
      : new ScreenServer({ ...options.server, ...told, launch: options.launch, size: () => this.size })
    this.surface = new LiveSurface<ScreenOfPeople>({
      id: SCREEN, what: 'screen', now: this.now, scale: this.scale,
      ...(options.log ? { log: options.log } : {}),
      ...(options.film ? { film: options.film } : {}),
      running: () => this.running,
      size: () => this.size,
      used: () => this.used(),
      changed: () => this.changed(),
    })
    this.sweeper = setInterval(() => this.sweep(), Math.max(200, SWEEP_MS * this.scale))
    this.sweeper.unref()
  }

  // -- Whether there is a screen ---------------------------------------------------

  private get status(): ScreenState['status'] {
    if (!this.on || this.options.installed === false) return 'off'
    if (this.options.memoryMb !== null && this.options.memoryMb < SCREEN_LIMITS.memoryMb) return 'too-small'
    if (this.running) return 'running'
    if (this.server.reason) return 'not-here'
    return this.isStarting ? 'starting' : 'ready'
  }

  /** The screen of a computer has its own size, and another one when somebody changes it there. */
  private hasSize(size: ScreenSize): void {
    if (size.width === this.size.width && size.height === this.size.height) return
    this.size = size
    this.changed()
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

  get films(): ScreenFilms | null {
    return this.surface.films
  }

  /** The screen while it runs. */
  get current(): RunningScreen | null {
    return this.running
  }

  /** Why no screen can be used now, in words; null when one can. */
  unavailable(): string | null {
    return this.status === 'off' ? SCREEN_MESSAGES.off : this.status === 'too-small' ? SCREEN_MESSAGES.tooSmall : this.status === 'not-here' ? this.server.reason! : null
  }

  private began(running: RunningScreen): void {
    this.running = new ScreenOfPeople(running, () => this.size)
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
    this.running = null
    this.isStarting = false
    this.programs = []
    this.surface.gone()
    if (wasUp) this.ended = this.endReason ?? end
    this.endReason = null
    this.surface.takeovers.end('ended')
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
    const isLookedAt = this.surface.sweep()
    if (!this.running) return
    if (isLookedAt) this.used()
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
    const { holder, agentSessionId } = this.surface
    return {
      status,
      size: { ...this.size },
      programs: [...this.programs],
      ...(this.options.own ? { of: this.options.own.system } : {}),
      ...(status === 'not-here' ? { reason: this.server.reason! } : {}),
      ...(status === 'running' && this.memory > 0 ? { memoryBytes: this.memory } : {}),
      ...(holder ? { holder: { ...holder } } : {}),
      ...(agentSessionId ? { agentSessionId } : {}),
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

  private needRunning(): ScreenOfPeople {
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
    this.surface.takeovers.assertMayChange(caller, 'end it')
    await this.server.stop()
    return this.state()
  }

  takeover(action: ScreenTakeoverAction, caller: BrowserPanelCaller): void {
    if (action === 'take-over') this.needRunning()
    this.surface.takeovers.act(action, caller)
  }

  async setSize(size: ScreenSize, caller: BrowserPanelCaller): Promise<ScreenState> {
    this.surface.takeovers.assertMayChange(caller, 'change its size')
    this.refuseUnlessUsable()
    if (this.options.own) throw new Error(SCREEN_MESSAGES.ownSize)
    if (!isScreenSize(size)) throw new Error('This is not one of the screen\'s sizes.')
    const next = { width: size.width, height: size.height }
    const running = this.running
    if (running) {
      this.surface.live.hold(SCREEN)
      const taken = await running.driver.setSize(next.width, next.height)
      if (taken) this.size = next
      running.forget()
      await this.surface.live.restart(SCREEN)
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
    this.surface.takeovers.assertMayChange(caller, 'copy from it')
    this.used()
    return this.needRunning().driver.copied()
  }

  /** The member wrote to a chat: the screen is its agent's again, when they had taken it from that agent. */
  messageFrom(sessionId: string, from: string | undefined): void {
    this.surface.messageFrom(sessionId, from)
  }

  // -- The live picture ----------------------------------------------------------------

  watch(options: BrowserPanelWatchOptions | undefined, caller: BrowserPanelCaller): Promise<BrowserPanelWatchResult> {
    this.needRunning()
    return this.surface.watch(options, caller)
  }

  unwatch(caller: BrowserPanelCaller): void {
    this.surface.unwatch(caller)
  }

  frameAck(seq: unknown, caller: BrowserPanelCaller): void {
    this.surface.frameAck(seq, caller)
  }

  onFrame(listener: (clientId: string, frame: BrowserPanelFrame) => void): void {
    this.surface.onFrame(listener)
  }

  releaseClient(clientId: string): void {
    this.surface.live.releaseClient(clientId)
  }

  input(input: unknown, caller: BrowserPanelCaller): Promise<BrowserPanelInputResult> {
    return this.surface.input(input, caller)
  }

  // -- The agents ----------------------------------------------------------------------------

  /** The screen for an action of `sessionId`'s agent: starts it when it does not run, and waits while a person or the agent of another chat has it. */
  async forAgent(sessionId: string, goOn: () => boolean): Promise<ScreenForAgent> {
    this.refuseUnlessUsable()
    await this.switching
    const { handedBack } = await this.surface.forAgent(sessionId, goOn, () => this.server.start().catch(() => { throw new Error(SCREEN_MESSAGES.failed) }))
    const { driver, picture } = this.needRunning()
    return { driver, picture, size: { ...this.size }, handedBack }
  }

  /** The agent's action is done: what it changed shows soon. */
  agentActed(): void {
    this.surface.eager()
  }

  /** The chat's turn is over: its agent does not drive any more. */
  agentLeft(sessionId: string): void {
    this.surface.agentLeft(sessionId)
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
