/**
 * The notification preferences tab's state (WEB-15 step 8), apart from React so it can be tested alone.
 *
 * - What a switch shows follows PLT-12's lookup order: the organisation's own row, then the person's row for every
 *   organisation (`orgId: null`), then the catalogue's default. The email of a mandatory type is always on and
 *   cannot change; an email-only type (no in-app default) has no in-app switch. A type has a switch for phones and computers
 *   (`push`, EVR-1) when it is one of the four kinds of messages there; its default is that of the kind.
 * - What an organisation has switched on for everybody in it (EVA-8, `fixed`) is on in its scope and cannot change there.
 * - Each change shows at once and is sent at once. PLT-12's `PUT` writes the rows it is given and leaves the others,
 *   so a change sends its own rows only (one, or those of a whole kind): the same result as the whole list for that scope, without undoing a change
 *   another tab made meanwhile. Changes go one at a time, in order; the answer (every row of the person) becomes
 *   the confirmed state. A failed change is taken back and `failed` is called (the tab shows a toast). When nobody
 *   answered, what the platform has is read again first: the change may have arrived, and then nothing failed.
 * - "Reset to my default" removes the organisation's own rows (`me.notificationPreferences.reset`).
 */
import { PUSH_KIND_DEFAULTS, type NotificationPreference, type NotificationPreferences, type PlatformClient } from '@nexgile/platform-client'
import { wasMaybeDone } from '../shell/errors'
import { isEmailOnly, NOTIFICATION_CATEGORIES, type NotificationCategory, type NotificationTypeInfo } from '../notifications/catalogue'

export type PreferenceRow = NotificationPreference
export type PreferenceChannel = PreferenceRow['channel']
export type FixedRow = NonNullable<NotificationPreferences['fixed']>[number]

export interface SwitchValue {
  enabled: boolean
  /** Where the value comes from: this scope's own row, the row for every organisation, or the default. */
  source: 'own' | 'everywhere' | 'default'
  /** The email of a mandatory type, or what the organisation has switched on for everybody: on, and cannot be turned off. */
  locked: boolean
}

/** The organisations that have switched this on for everybody in them: of one scope, or of all. */
export function fixedIn(fixed: readonly FixedRow[], orgId: string | null, type: string): string[] {
  return [...new Set(fixed.filter(row => row.type === type && (orgId === null || row.orgId === orgId)).map(row => row.orgId))]
}

function sameRow(a: Pick<PreferenceRow, 'orgId' | 'type' | 'channel'>, b: Pick<PreferenceRow, 'orgId' | 'type' | 'channel'>): boolean {
  return a.orgId === b.orgId && a.type === b.type && a.channel === b.channel
}

/** The switch of one type and channel in a scope (`orgId` null: every organisation). */
export function switchValue(rows: readonly PreferenceRow[], orgId: string | null, info: NotificationTypeInfo, channel: PreferenceChannel, fixed: readonly FixedRow[] = []): SwitchValue {
  if (channel === 'email' && info.mandatory) return { enabled: true, source: 'default', locked: true }
  if (fixed.some(row => sameRow(row, { orgId, type: info.type, channel }))) return { enabled: true, source: 'default', locked: true }
  const own = rows.find(row => sameRow(row, { orgId, type: info.type, channel }))
  if (own) return { enabled: own.enabled, source: 'own', locked: false }
  if (orgId !== null) {
    const everywhere = rows.find(row => sameRow(row, { orgId: null, type: info.type, channel }))
    if (everywhere) return { enabled: everywhere.enabled, source: 'everywhere', locked: false }
  }
  const isOn = channel === 'email' ? info.defaults.email : channel === 'push' ? !!info.push && PUSH_KIND_DEFAULTS[info.push] : info.defaults.inApp
  return { enabled: isOn, source: 'default', locked: false }
}

/** Whether a type has a switch for the channel (no in-app switch for an email-only type, none for phones and computers for what never goes there). */
export function hasSwitch(info: NotificationTypeInfo, channel: PreferenceChannel): boolean {
  return channel === 'email' || (channel === 'push' ? info.push !== undefined : !isEmailOnly(info))
}

/** Whether an organisation has rows of its own (else it follows the person's rows for every organisation). */
export function hasOwnRows(rows: readonly PreferenceRow[], orgId: string): boolean {
  return rows.some(row => row.orgId === orgId)
}

/** The rows with one row set (added or replaced). */
export function withRow(rows: readonly PreferenceRow[], change: PreferenceRow): PreferenceRow[] {
  return [...rows.filter(row => !sameRow(row, change)), change]
}

/** The types of each category, in the page's order; categories with no type are left out. */
export function typesByCategory(types: readonly NotificationTypeInfo[]): Array<{ category: NotificationCategory; types: NotificationTypeInfo[] }> {
  return NOTIFICATION_CATEGORIES.map(category => ({ category, types: types.filter(info => info.category === category) })).filter(group => group.types.length > 0)
}

/** What the platform takes in one request (`me.notificationPreferences.put`). */
const ROWS_AT_ONCE = 200

export interface PreferencesSnapshot {
  status: 'loading' | 'ready' | 'error'
  /** The confirmed rows with the changes still on their way. */
  rows: PreferenceRow[]
  /** What the person's organisations have switched on for everybody. */
  fixed: readonly FixedRow[]
  /** No email goes out of this installation at all. */
  emailIsOff: boolean
  /** The person's address, when nothing goes there any more because an email came back. */
  heldBackAddress: string | null
  /** The address to which emails go again, since the person has pressed for it here. */
  sendsAgain: string | null
  /** Changes sent or waiting. */
  saving: number
  /** Increases each time a change is saved (the tab shows "Saved" for 2 s). */
  savedRound: number
  resetting: boolean
}

export interface PreferencesStoreDeps {
  client: Pick<PlatformClient, 'call'>
  /** A change or a reset failed (already taken back). */
  failed(kind: 'save' | 'reset' | 'load' | 'emailAgain', error: unknown): void
  /** Every row of the person, as the platform has them now. */
  confirmed?(rows: readonly PreferenceRow[]): void
}

export class PreferencesStore {
  private confirmed: PreferenceRow[] = []
  private fixed: readonly FixedRow[] = []
  private emailIsOff = false
  private heldBackAddress: string | null = null
  private queue: Array<readonly PreferenceRow[]> = []
  private running = false
  private snap: PreferencesSnapshot = { status: 'loading', rows: [], fixed: [], emailIsOff: false, heldBackAddress: null, sendsAgain: null, saving: 0, savedRound: 0, resetting: false }
  private readonly listeners = new Set<() => void>()

  constructor(private readonly deps: PreferencesStoreDeps) {}

  readonly snapshot = (): PreferencesSnapshot => this.snap

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private publish(patch: Partial<PreferencesSnapshot> = {}): void {
    const rows = this.queue.flat().reduce<PreferenceRow[]>((acc, change) => withRow(acc, change), this.confirmed)
    this.snap = { ...this.snap, ...patch, rows, fixed: this.fixed, emailIsOff: this.emailIsOff, heldBackAddress: this.heldBackAddress, saving: this.queue.length }
    for (const listener of this.listeners) listener()
  }

  async load(): Promise<void> {
    this.publish({ status: 'loading' })
    try {
      const answer = await this.deps.client.call('me.notificationPreferences.get', {})
      this.confirm(answer)
      this.publish({ status: 'ready' })
    } catch (error) {
      this.publish({ status: 'error' })
      this.deps.failed('load', error)
    }
  }

  /** Sets one switch: shown at once, sent after the changes before it. A locked switch changes nothing. */
  set(change: PreferenceRow, info: NotificationTypeInfo): void {
    this.setAll([{ change, info }])
  }

  /** Several switches with one press: sent together, and taken back together. */
  setAll(wanted: ReadonlyArray<{ change: PreferenceRow; info: NotificationTypeInfo }>): void {
    if (this.snap.status !== 'ready') return
    const changes = wanted.filter(({ change, info }) => hasSwitch(info, change.channel) && !(change.channel === 'email' && info.mandatory && !change.enabled)).map(({ change }) => change)
    if (changes.length === 0) return
    for (let i = 0; i < changes.length; i += ROWS_AT_ONCE) this.queue.push(changes.slice(i, i + ROWS_AT_ONCE))
    this.publish()
    void this.drain()
  }

  private confirm({ items, fixed = [], emailIsOff, heldBackAddress }: NotificationPreferences): void {
    this.confirmed = items
    this.fixed = fixed
    this.emailIsOff = emailIsOff === true
    this.heldBackAddress = heldBackAddress ?? null
    this.deps.confirmed?.(items)
  }

  private async drain(): Promise<void> {
    if (this.running) return
    this.running = true
    while (this.queue.length > 0) {
      const changes = this.queue[0]!
      try {
        const answer = await this.deps.client.call('me.notificationPreferences.put', { body: { items: [...changes] } })
        this.confirm(answer)
        this.queue.shift()
        this.publish({ savedRound: this.snap.savedRound + 1 })
      } catch (error) {
        const isThere = await this.arrived(error, () => changes.every(change => this.confirmed.some(row => sameRow(row, change) && row.enabled === change.enabled)))
        this.queue.shift()
        this.publish(isThere ? { savedRound: this.snap.savedRound + 1 } : {})
        if (!isThere) this.deps.failed('save', error)
      }
    }
    this.running = false
  }

  /** Whether a change that nobody answered stands on the platform all the same. */
  private async arrived(error: unknown, isThere: () => boolean): Promise<boolean> {
    if (!wasMaybeDone(error)) return false
    try {
      this.confirm(await this.deps.client.call('me.notificationPreferences.get', {}))
    } catch {
      return false
    }
    return isThere()
  }

  /** Emails go to the person's address again. */
  async emailAgain(): Promise<void> {
    if (this.snap.resetting) return
    const sendsAgain = this.heldBackAddress
    this.publish({ resetting: true })
    try {
      this.confirm(await this.deps.client.call('me.notificationPreferences.emailAgain', {}))
      this.publish({ resetting: false, sendsAgain })
    } catch (error) {
      const isThere = await this.arrived(error, () => this.heldBackAddress === null)
      this.publish({ resetting: false, ...(isThere ? { sendsAgain } : {}) })
      if (!isThere) this.deps.failed('emailAgain', error)
    }
  }

  /** "Reset to my default" for one organisation. */
  async reset(orgId: string): Promise<void> {
    if (this.snap.resetting || this.queue.length > 0) return
    this.publish({ resetting: true })
    try {
      const answer = await this.deps.client.call('me.notificationPreferences.reset', { query: { orgId } })
      this.confirm(answer)
      this.publish({ resetting: false, savedRound: this.snap.savedRound + 1 })
    } catch (error) {
      const isThere = await this.arrived(error, () => !hasOwnRows(this.confirmed, orgId))
      this.publish({ resetting: false, ...(isThere ? { savedRound: this.snap.savedRound + 1 } : {}) })
      if (!isThere) this.deps.failed('reset', error)
    }
  }
}
