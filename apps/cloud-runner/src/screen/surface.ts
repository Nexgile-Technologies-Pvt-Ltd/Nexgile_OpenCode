/**
 * What the workspace's screen (MCH-7, `screen.ts`) and its phones (MCH-8, `../phone/phone.ts`) have in common: a picture that people watch, that one person
 * at a time drives, and that the agents use one after the other.
 *
 * - Its live picture and a person's input follow the Browser panel's rules (`BrowserLiveView`, `checkInput`).
 * - A person who drives it holds the agents' actions up (`forAgent`), and so does the agent of another chat.
 */
import { setTimeout as pause } from 'node:timers/promises'
import { BrowserLiveView, checkInput, InputQueue, InputRate, jpegSize, SILENT_LOG, type BrowserHostLog, type FrameShape, type LiveViewSource } from '@nexgile/browser-host'
import type { BrowserPanelCaller } from '@nexgile/server-core/handlers'
import {
  BROWSER_LIVE_VIEW_LIMITS, BROWSER_TAKEOVER_MAX_MINUTES,
  type BrowserPanelFrame, type BrowserPanelInput, type BrowserPanelInputResult, type BrowserPanelWatchOptions, type BrowserPanelWatchResult, type ScreenHolder, type ScreenSize,
} from '@nexgile/shared/protocol'
import { logEvent } from '../log.ts'
import { ScreenFilms, type ScreenFilmsOptions } from './film.ts'
import { jpegOf, type ScreenPixels } from './picture.ts'
import { ScreenTakeover, type HandBack } from './takeover.ts'

const FILM_TAP = 'film'
/** How often the picture is looked at while somebody watches, and right after an input. */
const LOOK_EVERY_MS = 100
const LOOK_AFTER_INPUT_MS = 16
const EAGER_FOR_MS = 500
/** An agent that did nothing for this long does not drive any more. */
const AGENT_STALE_MS = 2 * 60_000
/** How often a waiting agent looks whether it may go on. */
const WAIT_STEP_MS = 250

/** What runs and is shown: the display of the workspace, or a phone. */
export interface SurfaceDriver {
  /** The picture now; with `onlyChanged`, null when it is what the last call with it returned. */
  take(onlyChanged: boolean): ScreenPixels | null
  /** The next `take` with `onlyChanged` returns the picture even when nothing changed. */
  forget(): void
  /** Somebody watches from now on, or nobody does any more. */
  watched?(isWatched: boolean): void
  /** One event of a person, at a place in its own pixels. */
  person(event: BrowserPanelInput): Promise<void>
  /** What was sent has arrived. */
  sync(): Promise<unknown>
  /** Keys and buttons that are held go up. */
  releaseAll(): void
}

export interface SurfaceOptions<T extends SurfaceDriver> {
  /** Its name in the live view. */
  id: string
  /** Its word in a sentence, and the panel that shows it. */
  what: 'screen' | 'phone'
  now: () => number
  /** The test time scale shortens the waits (1 in production). */
  scale: number
  log?: BrowserHostLog
  film?: Pick<ScreenFilmsOptions, 'dir' | 'openPage'>
  running: () => T | null
  size: () => ScreenSize
  /** Somebody looked at it or did something with it. */
  used: () => void
  /** Its state is another one. */
  changed: () => void
}

export class LiveSurface<T extends SurfaceDriver> {
  readonly live: BrowserLiveView
  readonly takeovers: ScreenTakeover
  readonly films: ScreenFilms | null
  private readonly inputs = new InputQueue()
  private readonly rate: InputRate
  private readonly frameListeners = new Set<(clientId: string, frame: BrowserPanelFrame) => void>()
  private agent: { sessionId: string; at: number } | null = null
  private readonly waiting = new Set<string>()
  /** How often a person took it or gave it back, and how often they had when each chat's agent used it last. */
  private hands = 0
  private readonly handsSeen = new Map<string, number>()
  private eagerUntil = 0
  private look: { stop(): void; soon(): void } | null = null

  constructor(private readonly o: SurfaceOptions<T>) {
    this.rate = new InputRate(BROWSER_LIVE_VIEW_LIMITS.eventsPerSecond, o.now)
    this.takeovers = new ScreenTakeover({
      what: o.what,
      now: o.now,
      idleMs: BROWSER_LIVE_VIEW_LIMITS.holderIdleMs * o.scale,
      changed: how => this.handsChanged(how),
    })
    this.live = new BrowserLiveView({
      source: this.source(),
      push: (clientId, _id, frame) => { for (const listener of this.frameListeners) listener(clientId, frame) },
      ...(o.log ? { log: o.log } : {}),
    })
    this.films = o.film ? new ScreenFilms({
      ...o.film,
      what: o.what,
      now: o.now,
      screen: o.id,
      tap: (_screen, onFrame, box) => this.live.tap(o.id, FILM_TAP, onFrame, box),
      untap: () => this.live.untap(o.id, FILM_TAP),
      picture: async (box) => {
        const pixels = o.running()?.take(false)
        if (!pixels) return null
        const data = (await jpegOf(pixels, { ...box, quality: BROWSER_LIVE_VIEW_LIMITS.quality })).toString('base64')
        return { data, ...jpegSize(data)!, pageWidth: pixels.width }
      },
      isHidden: () => o.running() === null || this.takeovers.holder !== null,
      log: o.log ?? SILENT_LOG,
    }) : null
  }

  get holder(): ScreenHolder | null {
    return this.takeovers.holder
  }

  /** The chat whose agent uses it now. */
  get agentSessionId(): string | null {
    return this.agent?.sessionId ?? null
  }

  private handsChanged(how: HandBack | null): void {
    this.o.running()?.releaseAll()
    this.o.used()
    this.hands++
    if (how) this.films?.handedBack()
    logEvent(this.o.what === 'phone' ? 'phone.takeover' : 'screen.takeover', { result: how ?? 'taken', holderSub: this.takeovers.holder?.sub ?? null })
    this.o.changed()
  }

  /** It ended: who watched it is told, and nobody drives it any more. Call it when `running` is null. */
  gone(): void {
    this.films?.screenGone()
    this.agent = null
    this.live.instanceGone(this.o.id)
  }

  /** From time to time: an agent and a person that did nothing for long give it back. True while somebody looks at it. */
  sweep(): boolean {
    this.takeovers.sweep()
    // Its message in the chat gives it back while a person has it (`messageFrom`)
    if (this.agent && !this.takeovers.holder && this.o.now() - this.agent.at >= AGENT_STALE_MS) {
      this.agent = null
      this.o.changed()
    }
    return this.live.isWatched(this.o.id) || this.live.isTapped(this.o.id) || this.takeovers.holder !== null
  }

  // -- The live picture ----------------------------------------------------------------

  private source(): LiveViewSource {
    return {
      exists: () => this.o.running() !== null,
      pageSize: () => ({ ...this.o.size() }),
      start: async (_id, onFrame, box) => {
        this.look?.stop()
        this.o.running()?.forget()
        this.o.running()?.watched?.(true)
        let timer: ReturnType<typeof setTimeout> | null = null
        let over = false
        let busy = false
        const step = async () => {
          timer = null
          const running = this.o.running()
          if (over || busy || !running) return
          busy = true
          try {
            const pixels = running.take(true)
            if (pixels) {
              const at = this.o.now()
              const jpeg = await jpegOf(pixels, box)
              if (!over) onFrame({ data: jpeg.toString('base64'), width: pixels.width, height: pixels.height, at })
            }
          } catch (error) {
            // It is going away: its end says so
            logEvent('screen.picture', { result: 'failed', of: this.o.what, reason: error instanceof Error ? error.message.slice(0, 200) : String(error) }, 'warn')
          } finally {
            busy = false
          }
          if (!over && this.o.running()) next()
        }
        const next = () => {
          if (timer) clearTimeout(timer)
          timer = setTimeout(() => void step(), this.o.now() < this.eagerUntil ? LOOK_AFTER_INPUT_MS : LOOK_EVERY_MS)
        }
        this.look = { stop: () => { over = true; if (timer) clearTimeout(timer) }, soon: () => { if (timer) next() } }
        void step()
      },
      stop: async () => {
        this.look?.stop()
        this.look = null
        this.o.running()?.watched?.(false)
      },
    }
  }

  /** What was just done shows at once. */
  eager(): void {
    this.eagerUntil = this.o.now() + EAGER_FOR_MS
    this.look?.soon()
  }

  watch(options: BrowserPanelWatchOptions | undefined, caller: BrowserPanelCaller): Promise<BrowserPanelWatchResult> {
    this.o.used()
    return this.live.watch(caller.clientId, this.o.id, options)
  }

  unwatch(caller: BrowserPanelCaller): void {
    this.live.unwatch(caller.clientId, this.o.id)
  }

  frameAck(seq: unknown, caller: BrowserPanelCaller): void {
    this.live.ack(caller.clientId, this.o.id, seq)
  }

  onFrame(listener: (clientId: string, frame: BrowserPanelFrame) => void): void {
    this.frameListeners.add(listener)
  }

  // -- A person's input ------------------------------------------------------------------

  async input(input: unknown, caller: BrowserPanelCaller): Promise<BrowserPanelInputResult> {
    const running = this.o.running()
    if (!running) return { accepted: false, applied: 0, reason: 'unknown-instance' }
    const checked = checkInput(input)
    if (!this.takeovers.takesInput(caller)) return { accepted: false, applied: 0, reason: 'not-holder' }
    if ('refusal' in checked) return { accepted: false, applied: 0, reason: checked.refusal }
    const allowed = this.rate.take(caller.clientId, checked.events.length)
    this.o.used()
    // On the picture this person has now; the queue may take a while
    const seen = this.live.frameGeometry(this.o.id, caller.clientId)
    let applied = 0
    const stopped = await this.inputs.run(async (): Promise<BrowserPanelInputResult['reason'] | null> => {
      for (const event of checked.events.slice(0, allowed)) {
        if (this.o.running() !== running) return 'unknown-instance'
        // Given back while the events before this one were typed
        if (this.takeovers.holder?.sub !== caller.sub) return 'not-holder'
        await running.person(this.inPixels(event, seen))
        applied++
      }
      await running.sync()
      return null
    }).catch(() => (this.o.running() === running ? 'invalid' : 'unknown-instance') as BrowserPanelInputResult['reason'])
    this.eager()
    if (stopped) return { accepted: false, applied, reason: stopped }
    return allowed < checked.events.length ? { accepted: false, applied, reason: 'rate' } : { accepted: true, applied }
  }

  /** From the pixels of the frame somebody saw to its own. */
  private inPixels(event: BrowserPanelInput, frame: FrameShape | null): BrowserPanelInput {
    if (event.kind !== 'mouse' && event.kind !== 'wheel') return event
    const [across, down] = frame ? [frame.pageWidth / frame.width, frame.pageHeight / frame.height] : [1, 1]
    const { width, height } = this.o.size()
    const inside = (at: number, end: number) => Math.min(end - 1, Math.max(0, Math.round(at)))
    return { ...event, x: inside(event.x * across, width), y: inside(event.y * down, height) }
  }

  // -- The agents ----------------------------------------------------------------------------

  /** The member wrote to a chat: it is the agent's again, when they had taken it from that agent. */
  messageFrom(sessionId: string, from: string | undefined): void {
    if (this.agent?.sessionId === sessionId || this.waiting.has(sessionId)) this.takeovers.message(from)
  }

  /**
   * Waits until the agent of `sessionId` may use it: not while a person or the agent of another chat has it; who waits longest is next. `goOn` false (the
   * turn was stopped) ends the wait. `ready` makes it run.
   */
  async forAgent(sessionId: string, goOn: () => boolean, ready: () => Promise<void>): Promise<{ handedBack: boolean }> {
    const { what } = this.o
    const until = this.o.now() + BROWSER_TAKEOVER_MAX_MINUTES * 60_000 * this.o.scale
    this.waiting.add(sessionId)
    try {
      while (this.takeovers.holder || this.isOthers(sessionId)) {
        const who = this.takeovers.holder ? 'A person' : 'Another chat'
        if (!goOn()) throw new Error(`The turn was stopped while ${who.toLowerCase()} had the ${what}, so nothing was done.`)
        if (this.o.now() >= until) {
          const panel = what === 'phone' ? 'Phone' : 'Screen'
          throw new Error(`${who} has had the ${what} for ${BROWSER_TAKEOVER_MAX_MINUTES} minutes, so nothing was done. ${this.takeovers.holder ? `Ask them in the chat to press Give back in the ${panel} panel, or go` : 'Go'} on without the ${what}.`)
        }
        await pause(WAIT_STEP_MS)
      }
      this.agent = { sessionId, at: this.o.now() }
    } finally {
      this.waiting.delete(sessionId)
    }
    await ready()
    this.o.used()
    this.agent = { sessionId, at: this.o.now() }
    this.o.changed()
    const seen = this.handsSeen.get(sessionId)
    this.handsSeen.set(sessionId, this.hands)
    return { handedBack: seen !== undefined && seen !== this.hands }
  }

  /** Whether the agent of another chat has it, or waits for it longer. */
  private isOthers(sessionId: string): boolean {
    if (this.agent) return this.agent.sessionId !== sessionId
    const [first] = this.waiting
    return first !== undefined && first !== sessionId
  }

  /** The chat's turn is over: its agent does not drive any more. */
  agentLeft(sessionId: string): void {
    this.films?.discard(sessionId)
    if (this.agent?.sessionId !== sessionId) return
    this.agent = null
    this.o.changed()
  }
}
