/**
 * One phone of the workspace (MCH-8): its start and its end, who watches and drives it (`../screen/surface.ts`), and what it is set to. It ends 10 minutes
 * after its last use, or when it does not answer any more.
 */
import { setTimeout as pause } from 'node:timers/promises'
import type { BrowserHostLog } from '@nexgile/browser-host'
import type { PhoneAction, PhoneEnd, PhoneState, PhoneSystem } from '@nexgile/shared/protocol'
import { logEvent } from '../log.ts'
import type { ScreenFilmsOptions } from '../screen/film.ts'
import { LiveSurface } from '../screen/surface.ts'
import type { PhoneDevice } from './device.ts'

/** From the start of the emulator to a phone that can be used: a common machine takes half a minute. */
const START_LIMIT_MS = 4 * 60_000
/** A new iPhone makes its first start: Apple's simulator prepares the whole system for it, for minutes on a small Mac. */
const IPHONE_LIMIT_MS = 10 * 60_000
const LOOK_WHETHER_MS = 1_000
/** It did not answer for this long: it hangs. */
const SILENT_MS = 60_000
const ASK_EVERY_MS = 15_000
/** What it is set to is asked again this long after something was done. */
const SETTLE_MS = 700

export interface PhoneOptions {
  id: string
  system: PhoneSystem
  now: () => number
  /** The test time scale shortens the waits (1 in production). */
  scale: number
  /** Without virtualisation everything takes ten times as long. */
  isSlow: boolean
  unusedMs: number
  log?: BrowserHostLog
  film?: Pick<ScreenFilmsOptions, 'dir' | 'openPage'>
  /** Starts the program of the phone; what `program` tells of its end comes with `over`. */
  begin: () => Promise<void>
  /** The device once it can be used; null while it is not yet. */
  device: (onTurned: () => void) => Promise<PhoneDevice | null>
  end: () => void
  changed: () => void
}

export class Phone {
  readonly surface: LiveSurface<PhoneDevice>
  private device: PhoneDevice | null = null
  private starting: Promise<PhoneDevice> | null = null
  private set = { isDark: false, hasNetwork: true, language: 'en-US' }
  private front: string | undefined
  private installed: PhoneState['installed']
  /** What was on it at the last look, and how often the agent installed something. */
  private apps: Map<string, string> | null = null
  private installs = 0
  private looking = false
  private isAsking = false
  private asksAgainAt = 0
  private walk: PhoneState['walk']
  private memory = 0
  private usedAt: number
  private askedAt = 0
  private asking = false
  /** Since when it does not answer what it is asked; null: it does. */
  private silentSince: number | null = null
  private sweptAt = 0
  private settle: ReturnType<typeof setTimeout> | null = null
  private why: { how: PhoneEnd; reason?: string } | null = null
  /** What the system said last while it did not start. */
  private last = ''
  private hasEnded = false

  constructor(private readonly o: PhoneOptions) {
    this.usedAt = o.now()
    this.surface = new LiveSurface<PhoneDevice>({
      id: o.id, what: 'phone', now: o.now, scale: o.scale,
      ...(o.log ? { log: o.log } : {}),
      ...(o.film ? { film: o.film } : {}),
      running: () => this.device,
      size: () => this.device?.size ?? { width: 720, height: 1280 },
      used: () => { this.usedAt = o.now() },
      changed: o.changed,
    })
  }

  get id(): string {
    return this.o.id
  }

  get system(): PhoneSystem {
    return this.o.system
  }

  get running(): PhoneDevice | null {
    return this.device
  }

  /** The app in front, by its package's name. */
  get app(): string | undefined {
    return this.front
  }

  get isOver(): boolean {
    return this.hasEnded
  }

  private get limitMs(): number {
    return (this.o.system === 'iphone' ? IPHONE_LIMIT_MS : START_LIMIT_MS) * (this.o.isSlow ? 10 : 1) * this.o.scale
  }

  /** Starts it, unless it runs or starts already; resolves with the phone once it can be used. */
  start(): Promise<PhoneDevice> {
    if (this.device) return Promise.resolve(this.device)
    this.starting ??= this.boot().finally(() => { this.starting = null })
    return this.starting
  }

  private async boot(): Promise<PhoneDevice> {
    const at = performance.now()
    await this.o.begin()
    const until = this.o.now() + this.limitMs
    let last = ''
    for (;;) {
      if (this.hasEnded) throw new Error(this.why?.reason ?? 'The phone ended while it started.')
      const device = await this.o.device(() => this.turned()).catch((error: unknown) => {
        last = error instanceof Error ? error.message : String(error)
        return null
      })
      if (this.hasEnded) continue
      if (device) {
        this.device = device
        break
      }
      if (this.o.now() >= until) {
        const reason = `The phone did not start in ${Math.round(this.limitMs / 60_000) || 1} minutes, so it was ended.`
        this.stop('hung', reason, last)
        throw new Error(reason)
      }
      await pause(LOOK_WHETHER_MS * this.o.scale)
    }
    this.usedAt = this.sweptAt = this.o.now()
    await this.read()
    void this.look()
    logEvent('phone.started', { system: this.o.system, ms: Math.round(performance.now() - at) })
    this.o.changed()
    return this.device
  }

  private turned(): void {
    // The watchers' frames have another shape now
    void this.surface.live.restart(this.o.id).catch(() => undefined)
    this.o.changed()
  }

  /** Reads what the phone is set to, and tells it when that changed. */
  private async read(): Promise<void> {
    const { device } = this
    if (!device) return
    const { app, ...set } = await device.settings()
    if (this.device !== device) return
    const before = JSON.stringify([this.set, this.front])
    this.set = set
    this.front = app
    if (JSON.stringify([this.set, this.front]) !== before) this.o.changed()
  }

  /**
   * Which app of the workspace is on it. The agent says it when it installs one; a person does it in the terminal, with Gradle or `adb install`, and what was
   * installed before the phone ended is there again at its next start.
   */
  private async look(): Promise<void> {
    const { device, installs } = this
    if (!device || this.looking) return
    this.looking = true
    const now = await device.packages().catch(() => null)
    this.looking = false
    if (!now || this.device !== device || this.installs !== installs) return
    const before = this.apps
    this.apps = now
    if (this.installed && !now.has(this.installed.app)) {
      this.installed = undefined
      this.o.changed()
    }
    // The first look after the agent installed one: that one is told already
    if (before === null && this.installed) return
    const [newest] = [...now].filter(([app, at]) => before?.get(app) !== at).sort(([, a], [, b]) => b.localeCompare(a))
    if (!newest) return
    this.installed = { app: newest[0] }
    this.walk = undefined
    this.o.changed()
  }

  /** How it is set, and which app is on it, as it is now. A phone that is slow with the answer is left alone for longer: it would do nothing else. */
  private async lookAround(): Promise<void> {
    if (this.isAsking || this.o.now() < this.asksAgainAt) return
    this.isAsking = true
    const from = this.o.now()
    await this.read().catch(() => undefined)
    await this.look()
    this.isAsking = false
    this.asksAgainAt = this.o.now() + 4 * (this.o.now() - from)
  }

  /** Something was done on it: how it is set, and which app is in front, may be another now. */
  acted(): void {
    this.surface.eager()
    this.settle ??= setTimeout(() => {
      this.settle = null
      void this.read().catch(() => undefined)
    }, SETTLE_MS * this.o.scale)
  }

  async act(action: PhoneAction): Promise<string | void> {
    const { device } = this
    if (!device) return
    this.usedAt = this.o.now()
    const said = await device.act(action)
    this.surface.eager()
    await pause(SETTLE_MS * this.o.scale / 2)
    await this.read()
    return said
  }

  wasInstalled(app: string, seconds: number): void {
    this.installed = { app, seconds }
    this.installs++
    this.apps = null
    this.walk = { steps: 0, right: 0 }
    this.acted()
    this.o.changed()
  }

  /** A step of the agent did what it was to do, or did not. */
  walked(isRight: boolean): void {
    this.walk = { steps: (this.walk?.steps ?? 0) + 1, right: (this.walk?.right ?? 0) + (isRight ? 1 : 0) }
    this.o.changed()
  }

  /** From time to time: whether anybody uses it, and whether it still answers. */
  sweep(memoryBytes: number): void {
    const isUsed = this.surface.sweep()
    if (isUsed) this.usedAt = this.o.now()
    if (!this.device) return
    // Who watches sees what is true, also when it was done from a terminal
    if (isUsed) void this.lookAround()
    if (Math.abs(memoryBytes - this.memory) > 20 << 20) {
      this.memory = memoryBytes
      this.o.changed()
    }
    const now = this.o.now()
    if (now - this.usedAt >= this.o.unusedMs * this.o.scale) {
      this.stop('unused')
      return
    }
    const patience = SILENT_MS * (this.o.isSlow ? 5 : 1) * this.o.scale
    // The workspace itself slept: the phone gets its time again
    if (now - this.sweptAt >= patience / 2 && this.silentSince !== null) this.silentSince = now
    this.sweptAt = now
    if (this.silentSince !== null && now - this.silentSince >= patience) {
      this.stop('hung', 'The phone did not answer for a minute, so it was ended.')
      return
    }
    if (this.asking || (this.silentSince === null && now - this.askedAt < ASK_EVERY_MS * this.o.scale)) return
    this.askedAt = now
    this.asking = true
    this.silentSince ??= now
    void this.device.answers(patience).then((answers) => { if (answers) this.silentSince = null }).finally(() => { this.asking = false })
  }

  /** Ends it, and says why; the program's own end follows. `last`: what the system said last, for the log. */
  stop(how: PhoneEnd, reason?: string, last = ''): void {
    if (this.hasEnded) return
    this.why = { how, ...(reason ? { reason } : {}) }
    this.last = last
    this.o.end()
    this.over()
  }

  /** Its program is over. Answers why. */
  over(reason?: string): { how: PhoneEnd; reason?: string } {
    this.why ??= { how: 'failed', ...(reason ? { reason } : {}) }
    if (!this.hasEnded) {
      this.hasEnded = true
      if (this.settle) clearTimeout(this.settle)
      this.device?.watched?.(false)
      this.device = null
      this.surface.gone()
      this.surface.takeovers.end('ended')
      logEvent('phone.ended', { system: this.o.system, result: this.why.how, ...(this.why.reason ? { reason: [this.why.reason, this.last].filter(Boolean).join(' Last: ').slice(0, 300) } : {}) }, this.why.how === 'failed' || this.why.how === 'hung' ? 'error' : 'info')
    }
    return this.why
  }

  state(fetching: number | null): PhoneState {
    const { holder, agentSessionId } = this.surface
    return {
      id: this.o.id,
      system: this.o.system,
      status: this.device ? 'running' : fetching === null ? 'starting' : 'fetching',
      ...(fetching !== null && !this.device ? { percent: fetching } : {}),
      size: { ...(this.device?.size ?? { width: 720, height: 1280 }) },
      isTurned: this.device ? this.device.size.width > this.device.size.height : false,
      ...this.set,
      ...(this.front && this.device ? { app: this.front } : {}),
      ...(this.device && this.memory > 0 ? { memoryBytes: this.memory } : {}),
      ...(holder ? { holder: { ...holder } } : {}),
      ...(agentSessionId ? { agentSessionId } : {}),
      ...(this.installed ? { installed: { ...this.installed } } : {}),
      ...(this.walk && this.walk.steps > 0 ? { walk: { ...this.walk } } : {}),
    }
  }
}
