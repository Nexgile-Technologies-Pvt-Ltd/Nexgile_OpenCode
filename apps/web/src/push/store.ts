/**
 * This browser as one of the person's devices, and the list of all of them (EVR-1, docs/cloud/on-the-phone.md), apart from React and from
 * the browser's own objects so that it can be tested alone (`runtime.ts` joins them).
 *
 * - **Allowed** is what the person said here: the browser's permission, its push subscription, the device at the platform. The browser
 *   keeps who said it (`Kept`), because a sign-out ends all of it: when the same person signs in here again, their messages come back
 *   without a question. Somebody else who signs in gets nothing of it, and a subscription that was left is given up.
 * - **At a start** (`start`) nothing is asked of the platform unless there is a reason: a worker is there, the person allowed it here, the
 *   app is installed, or the browser may show notifications. Then the device is put right: another session, another key, a pause.
 * - **With the switch off** the worker goes away again.
 */
import { PlatformApiError, type NotificationPreference, type PlatformClient, type PushDevice, type PushSettings, type PushState } from '@nexgile/platform-client'
import type { DeviceIs } from './device'
import { isWithKey, keyBytes, subscriptionOf, type PushManagerLike, type SubscriptionLike } from './subscription'
import { serverNow } from '../server-clock'
import { wasMaybeDone } from '../shell/errors'

/** What can be done in this browser. `install_first`: Safari on an iPhone has messages only for an app on the Home Screen. */
export type Here = 'unsupported' | 'install_first' | 'blocked' | 'off' | 'on'

/** Why allowing did not work. `closed`: the person closed the browser's question. `no_service`: the browser has no push service, or blocks it. */
export type AllowProblem = 'closed' | 'no_service' | 'unknown_service' | 'failed'

export type TryState = 'sending' | 'arrived' | 'sent' | 'gone' | 'later' | 'failed'

export interface RegistrationLike {
  pushManager?: PushManagerLike
  unregister(): Promise<boolean>
  getNotifications?(): Promise<Array<{ data: unknown; close(): void }>>
}

export interface WorkersLike {
  /** The registration of our worker, or undefined. */
  current(): Promise<RegistrationLike | undefined>
  /** Registers it, and waits until it runs. */
  register(): Promise<RegistrationLike>
}

/** Who allowed messages here, and a mark of the address that the platform was told last. */
export interface Kept {
  user: string
  mark: string
}

export interface PushBrowser {
  /** Null where the browser has no service workers or no push messages. */
  workers: WorkersLike | null
  hasPush: boolean
  device: DeviceIs
  isInstalled(): boolean
  permission(): NotificationPermission | 'unsupported'
  askPermission(): Promise<NotificationPermission>
  timeZone(): string
  readKept(): Kept | null
  writeKept(kept: Kept | null): void
  /** A short mark of an address: the address itself is not kept. */
  markOf(endpoint: string): Promise<string>
  /** Until when the notifications are paused here (epoch ms), or null. */
  pausedUntil(user: string): number | null
  sleep(ms: number): Promise<void>
}

export interface PushSnapshot {
  status: 'idle' | 'loading' | 'ready' | 'error'
  state: PushState | null
  here: Here
  allowing: boolean
  problem: AllowProblem | null
  /** What became of "Try", for each device. */
  tries: Readonly<Record<string, TryState>>
  ending: readonly string[]
  /** Increases each time the settings were saved. */
  savedRound: number
}

export interface PushStoreDeps {
  client: Pick<PlatformClient, 'call'>
  browser: PushBrowser
  /** A change was taken back. */
  failed(kind: 'save' | 'end', error: unknown): void
}

const TRY_ASKS = 20
const TRY_EVERY_MS = 1_000

const isCode = (error: unknown, code: string) => error instanceof PlatformApiError && error.code === code

export class PushStore {
  private snap: PushSnapshot = { status: 'idle', state: null, here: 'off', allowing: false, problem: null, tries: {}, ending: [], savedRound: 0 }
  private readonly listeners = new Set<() => void>()
  private user: string | null = null
  /** The person's switches, for `rowsNow`. */
  private rows: readonly NotificationPreference[] = []
  private saving: Promise<void> = Promise.resolve()
  /** Goes up with each change of the settings: an answer that was asked for before one does not take it back. */
  private changes = 0
  /** Goes up at a sign-out: what was on its way then changes nothing. */
  private round = 0

  constructor(private readonly deps: PushStoreDeps) {}

  readonly snapshot = (): PushSnapshot => this.snap
  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private set(patch: Partial<PushSnapshot>): void {
    this.snap = { ...this.snap, ...patch }
    for (const listener of [...this.listeners]) listener()
  }

  /** The person's device that this browser is, while it gets messages. */
  thisDevice(): PushDevice | null {
    return this.snap.state?.devices.find((d) => d.isThis && !d.ended) ?? null
  }

  private hereNow(state: PushState | null): Here {
    const { browser } = this.deps
    if (!browser.workers || !browser.hasPush || browser.permission() === 'unsupported') return browser.device.system === 'ios' && !browser.isInstalled() ? 'install_first' : 'unsupported'
    if (browser.permission() === 'denied') return 'blocked'
    return browser.permission() === 'granted' && state?.devices.some((d) => d.isThis && !d.ended) ? 'on' : 'off'
  }

  /** Reads the list, and says whether that worked. `quietly`: what is shown stays meanwhile. */
  async load(quietly = false): Promise<boolean> {
    const { round, changes } = this
    if (!quietly) this.set({ status: 'loading' })
    try {
      const read = await this.deps.client.call('me.push.get', {})
      if (round !== this.round) return false
      const state = changes === this.changes || !this.snap.state ? read : { ...read, settings: this.snap.state.settings }
      this.set({ status: 'ready', state, here: this.hereNow(state) })
      return true
    } catch {
      if (round === this.round && !(quietly && this.snap.state)) this.set({ status: 'error' })
      return false
    }
  }

  /** Who is signed in: known at once, so that a press on the page need not wait for `start`. */
  signedInAs(user: string): void {
    this.user = user
  }

  /** After the app started for `user` (see the file comment). Never throws. */
  async start(user: string): Promise<void> {
    this.user = user
    const round = this.round
    const { browser, client } = this.deps
    try {
      const registration = await browser.workers?.current()
      if (round !== this.round) return
      const isMine = browser.readKept()?.user === user
      if (!registration && !isMine && !browser.isInstalled() && browser.permission() !== 'granted') return
      await this.load()
      const state = this.snap.state
      if (round !== this.round || !state) return
      if (!state.isOn) {
        await registration?.unregister()
        return
      }
      if (browser.workers && browser.hasPush && isMine && browser.permission() === 'granted') await this.putRight(user, round)
      else {
        // whoever had this browser before did not sign out; their messages do not go on in front of somebody else
        await (await registration?.pushManager?.getSubscription())?.unsubscribe()
        if (!registration && browser.isInstalled()) await browser.workers?.register()
      }
      if (round !== this.round) return
      this.rows = (await client.call('me.notificationPreferences.get', {})).items
    } catch {
      // The next start tries again; the page of the notifications says what is wrong
    }
  }

  /** The person signed out, or the session ended: nothing of theirs stays here. */
  stop(): void {
    this.round += 1
    this.user = null
    this.rows = []
    this.set({ status: 'idle', state: null, here: 'off', allowing: false, problem: null, tries: {}, ending: [] })
  }

  /** The person's switches changed on the page of the notifications. */
  noteRows(rows: readonly NotificationPreference[]): void {
    this.rows = rows
  }
  rowsNow(): readonly NotificationPreference[] {
    return this.rows
  }

  /** The platform knows this browser as it is now: with this session, this address, this key and this pause. Tells it when it does not. */
  private async putRight(user: string, round: number): Promise<void> {
    const { browser } = this.deps
    const device = this.thisDevice()
    const subscription = await (await browser.workers!.current())?.pushManager?.getSubscription()
    const isKnown = device && subscription && isWithKey(subscription, this.snap.state!.publicKey ?? '') === true && (await browser.markOf(subscription.endpoint)) === browser.readKept()?.mark
    const paused = browser.pausedUntil(user)
    const isPausedAsTold = Math.abs((device?.pausedUntil ? Date.parse(device.pausedUntil) : 0) - (paused ?? 0)) < 1_000 || (paused === null && !!device?.pausedUntil && Date.parse(device.pausedUntil) <= serverNow())
    if (isKnown && isPausedAsTold) return
    await this.subscribeHere(user)
    if (round === this.round) await this.load(true)
  }

  /** The person pressed "Allow on this device": the browser's question comes from that press. */
  async allow(): Promise<void> {
    const { browser } = this.deps
    const user = this.user
    if (this.snap.allowing || !user || !browser.workers) return
    const round = this.round
    this.set({ allowing: true, problem: null })
    let problem: AllowProblem | null = null
    try {
      const permission = browser.permission() === 'granted' ? 'granted' : await browser.askPermission()
      if (permission === 'granted') await this.subscribeHere(user)
      else if (permission === 'default') problem = 'closed'
    } catch (error) {
      // the browser says it with an error of its own when its push service is off or cannot be reached
      problem = isCode(error, 'validation_failed') ? 'unknown_service' : error instanceof PlatformApiError ? 'failed' : (error as { name?: string } | null)?.name === 'NotAllowedError' && browser.permission() === 'denied' ? null : 'no_service'
    }
    if (round !== this.round) return
    await this.load(true)
    this.set({ allowing: false, problem, here: this.hereNow(this.snap.state) })
  }

  private async subscribeHere(user: string): Promise<void> {
    const { browser, client } = this.deps
    const registration = await browser.workers!.register()
    const manager = registration.pushManager!
    for (let again = false; ; again = true) {
      const publicKey = this.snap.state?.publicKey
      if (!publicKey) throw new Error('no key to subscribe with')
      let subscription: SubscriptionLike | null = await manager.getSubscription()
      if (subscription && isWithKey(subscription, publicKey) !== true) {
        await subscription.unsubscribe()
        subscription = null
      }
      subscription ??= await manager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(publicKey) })
      const keys = subscriptionOf(subscription)
      if (!keys) throw new Error('a subscription without keys')
      const paused = browser.pausedUntil(user)
      const mark = await browser.markOf(subscription.endpoint)
      const kept = browser.readKept()
      const before = kept?.user === user && kept.mark !== mark ? { before: kept.mark } : {}
      try {
        await client.call('me.push.devices.add', { body: { publicKey, subscription: keys, ...browser.device, timeZone: browser.timeZone(), pausedUntil: paused === null ? null : new Date(paused).toISOString(), ...before } })
      } catch (error) {
        // the platform has another key since the page read it
        if (!isCode(error, 'conflict') || again) throw error
        await this.load(true)
        continue
      }
      browser.writeKept({ user, mark })
      return
    }
  }

  /** The notifications were paused here, or go on again. */
  async pauseChanged(): Promise<void> {
    const user = this.user
    if (!user || this.snap.here !== 'on') return
    await this.putRight(user, this.round).catch(() => undefined)
  }

  async end(id: string): Promise<void> {
    if (this.snap.ending.includes(id)) return
    const isThis = this.snap.state?.devices.find((d) => d.id === id)?.isThis === true
    this.set({ ending: [...this.snap.ending, id] })
    let wrong: unknown
    try {
      await this.deps.client.call('me.push.devices.end', { params: { deviceId: id } })
    } catch (error) {
      wrong = error
    }
    const isRead = await this.load(true)
    // it was off the list already, or came off it although nobody answered
    const isOff = !wrong || isCode(wrong, 'not_found') || (wasMaybeDone(wrong) && isRead && !this.snap.state?.devices.some((d) => d.id === id && !d.ended))
    if (!isOff) this.deps.failed('end', wrong)
    else if (isThis) {
      this.deps.browser.writeKept(null)
      await giveUp(await this.deps.browser.workers?.current())
    }
    this.set({ ending: this.snap.ending.filter((one) => one !== id) })
  }

  /** Sends one message to the device, and waits some seconds for it to say that it arrived. */
  async try(id: string): Promise<void> {
    if (this.snap.tries[id] === 'sending') return
    const round = this.round
    const say = (state: TryState) => {
      if (round === this.round) this.set({ tries: { ...this.snap.tries, [id]: state } })
    }
    say('sending')
    try {
      const { result, at } = await this.deps.client.call('me.push.devices.try', { params: { deviceId: id } })
      if (result !== 'sent') {
        await this.load(true)
        return say(result)
      }
      for (let asked = 0; asked < TRY_ASKS && round === this.round; asked++) {
        await this.deps.browser.sleep(TRY_EVERY_MS)
        await this.load(true)
        const device = this.snap.state?.devices.find((d) => d.id === id)
        if (device?.lastArrivedAt && device.lastArrivedAt >= at) return say('arrived')
      }
      say('sent')
    } catch {
      say('failed')
    }
  }

  /** Shown at once, sent one after the other; taken back when the platform does not take it. */
  saveSettings(patch: Partial<PushSettings>): Promise<void> {
    const state = this.snap.state
    if (!state?.settings) return Promise.resolve()
    const { round } = this
    const next = { ...state.settings, ...patch }
    this.changes++
    this.set({ state: { ...state, settings: next } })
    this.saving = this.saving.then(async () => {
      if (round !== this.round) return
      try {
        await this.deps.client.call('me.push.settings.set', { body: next })
        if (round === this.round) this.set({ savedRound: this.snap.savedRound + 1 })
      } catch (error) {
        if (round !== this.round) return
        const changes = ++this.changes
        const isRead = await this.load(true)
        if (round !== this.round) return
        const now = this.snap.state
        const isThere = (Object.keys(next) as Array<keyof PushSettings>).every((one) => now?.settings?.[one] === next[one])
        if (wasMaybeDone(error) && isRead && changes === this.changes && isThere) {
          this.set({ savedRound: this.snap.savedRound + 1 })
          return
        }
        // nobody says what holds: what held before is shown, as the words say
        if (!isRead && changes === this.changes && now) this.set({ state: { ...now, settings: state.settings } })
        this.deps.failed('save', error)
      }
    })
    return this.saving
  }
}

/** The browser gives its address up, and its messages go off the screen. */
export async function giveUp(registration: RegistrationLike | undefined): Promise<void> {
  if (!registration) return
  for (const note of (await registration.getNotifications?.().catch(() => [])) ?? []) note.close()
  await (await registration.pushManager?.getSubscription())?.unsubscribe()
}
