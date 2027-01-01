/**
 * MCH-11: in the place of `../server.ts`, the screen of a company's Windows or Mac: nothing is started for it but the program that sees and uses it (./hands.ts), and
 * nothing on it ends when nobody looks any more. It is there while the workspace's account is signed in at the computer and, on macOS, a person gave two consents.
 */
import { userInfo } from 'node:os'
import type { ScreenSize } from '@nexgile/shared/protocol'
import type { OwnSystem } from '@nexgile/shared/sandbox/own-system'
import { logEvent } from '../../log.ts'
import type { RunningScreen, ScreenServerOptions, ServesScreen } from '../server.ts'
import { OwnDriver, OwnPicture } from './driver.ts'
import { startHands, type Hands } from './hands.ts'

/** How often it is looked whether somebody signed in, and for new windows while the screen is shown. */
const LOOK_AGAIN_MS = 20_000
const WINDOWS_MS = 3_000

const CONSENT = (name: string, pane: string) => `macOS does not let the program of the workspace ${name} yet. At that Mac, signed in as "${userInfo().username}", open System Settings, Privacy & Security, ${pane}, and switch "bun" on.`
/** Why there is no screen now, and what to do. The app shows it as it is. */
export function whyNoScreen(why: string, system: OwnSystem): string | null {
  const computer = system === 'windows' ? 'this Windows computer' : 'this Mac'
  switch (why) {
    case '': return null
    case 'nobody': return `The workspace runs without a screen: nobody was signed in at ${computer} as "${userInfo().username}" when it started. Sign in there with this account, leave it signed in, then stop the workspace and start it again.`
    case 'away': return `Another person uses the screen of ${computer} now. Switch there to the account "${userInfo().username}".`
    case 'locked': return `The screen of ${computer} is locked. Unlock it there.`
    case 'consent-screen': return CONSENT('record the screen', 'Screen & System Audio Recording')
    case 'consent-control': return CONSENT('use the mouse and the keyboard', 'Accessibility')
    default: return `The screen of ${computer} cannot be used: ${why}`
  }
}

export interface OwnScreenOptions extends Pick<ScreenServerOptions, 'onStarting' | 'onRunning' | 'onEnded'> {
  system: OwnSystem
  /** Where its program is made. */
  folder: string
  /** `reason` is another one. */
  onReason(): void
  onSize(size: ScreenSize): void
  timeScale?: number
  start?: (system: OwnSystem, folder: string) => Promise<Hands>
}

export class OwnScreen implements ServesScreen {
  /** Why there is no screen now; null: there is one. */
  reason: string | null = null
  private running: (RunningScreen & { hands: Hands }) | null = null
  private starting: Promise<void> | null = null
  private offered = false
  private looks: ReturnType<typeof setInterval> | null = null
  private windowLooks: ReturnType<typeof setInterval> | null = null
  private stopping = false

  constructor(private readonly options: OwnScreenOptions) {}

  private get scale(): number {
    return this.options.timeScale ?? 1
  }

  private async hands(): Promise<Hands> {
    return (this.options.start ?? startHands)(this.options.system, this.options.folder)
  }

  private says(reason: string | null): void {
    if (this.reason === reason) return
    this.reason = reason
    this.options.onReason()
  }

  /** Whether it can be used now; with the size that it has. */
  private async look(): Promise<void> {
    if (this.running || !this.offered) return
    try {
      const hands = await this.hands()
      try {
        const { why = '', width = 0, height = 0 } = await hands.ask('why')
        if (why === '') this.options.onSize({ width, height })
        this.says(whyNoScreen(why, this.options.system))
      } finally {
        hands.end()
      }
    } catch (error) {
      this.says(whyNoScreen(error instanceof Error ? error.message : String(error), this.options.system))
    }
  }

  async offer(): Promise<void> {
    if (this.offered) return
    this.offered = true
    await this.look()
    if (!this.offered) return
    this.looks = setInterval(() => { if (this.reason !== null) void this.look() }, LOOK_AGAIN_MS * this.scale)
    this.looks.unref()
  }

  async withdraw(): Promise<void> {
    this.offered = false
    if (this.looks) clearInterval(this.looks)
    this.looks = null
    await this.stop()
  }

  start(): Promise<void> {
    if (this.running) return Promise.resolve()
    this.starting ??= this.begin().finally(() => { this.starting = null })
    return this.starting
  }

  private async begin(): Promise<void> {
    const at = performance.now()
    this.options.onStarting()
    let hands: Hands | null = null
    try {
      hands = await this.hands()
      const { why = '', width = 0, height = 0 } = await hands.ask('why')
      const reason = whyNoScreen(why, this.options.system)
      this.says(reason)
      if (reason) throw new Error(why)
      this.options.onSize({ width, height })
      const driver = new OwnDriver(this.options.system, hands)
      const picture = new OwnPicture(hands, (size) => this.options.onSize(size))
      await picture.fresh()
      const running = { hands, driver, picture }
      this.running = running
      void hands.ended.then((how) => this.over(running, how))
      this.windowLooks = setInterval(() => driver.look(), WINDOWS_MS * this.scale)
      this.windowLooks.unref()
      logEvent('screen.started', { ms: Math.round(performance.now() - at), width, height, of: this.options.system })
      this.options.onRunning(running)
    } catch (error) {
      hands?.end()
      logEvent('screen.ended', { result: 'not_started', reason: error instanceof Error ? error.message.slice(0, 300) : String(error) }, 'error')
      this.options.onEnded('failed')
      throw error
    }
  }

  private over(running: NonNullable<OwnScreen['running']>, how: string): void {
    if (this.running !== running) return
    this.running = null
    if (this.windowLooks) clearInterval(this.windowLooks)
    running.picture.close()
    if (!this.stopping) logEvent('screen.ended', { result: 'failed', how: how.slice(0, 300) }, 'error')
    this.options.onEnded(this.stopping ? 'stopped' : 'failed')
  }

  async stop(): Promise<void> {
    await this.starting?.catch(() => {})
    const running = this.running
    if (!running) return
    this.stopping = true
    try {
      running.driver.releaseAll()
      await running.driver.sync().catch(() => {})
      running.hands.end()
      await running.hands.ended
      this.over(running, 'stopped')
    } finally {
      this.stopping = false
    }
  }

  memoryBytes = (): number => 0
}
