/**
 * The notification preferences tab's state (WEB-15 step 8), apart from React so it can be tested alone.
 *
 * - What a switch shows follows PLT-12's lookup order: the organisation's own row, then the person's row for every
 *   organisation (`orgId: null`), then the catalogue's default. The email of a mandatory type is always on and
 *   cannot change; an email-only type (no in-app default) has no in-app switch.
 * - Each change shows at once and is sent at once. PLT-12's `PUT` writes the rows it is given and leaves the others,
 *   so a change sends its own row only: the same result as the whole list for that scope, without undoing a change
 *   another tab made meanwhile. Changes go one at a time, in order; the answer (every row of the person) becomes
 *   the confirmed state. A failed change is taken back and `failed` is called (the tab shows a toast).
 * - "Reset to my default" removes the organisation's own rows (`me.notificationPreferences.reset`).
 */
import type { NotificationPreference, PlatformClient } from '@nexgile/platform-client'
import { isEmailOnly, NOTIFICATION_CATEGORIES, type NotificationCategory, type NotificationTypeInfo } from '../notifications/catalogue'

export type PreferenceRow = NotificationPreference
export type PreferenceChannel = PreferenceRow['channel']

export interface SwitchValue {
  enabled: boolean
  /** Where the value comes from: this scope's own row, the row for every organisation, or the default. */
  source: 'own' | 'everywhere' | 'default'
  /** The email of a mandatory type: on, and cannot be turned off. */
  locked: boolean
}

function sameRow(a: Pick<PreferenceRow, 'orgId' | 'type' | 'channel'>, b: Pick<PreferenceRow, 'orgId' | 'type' | 'channel'>): boolean {
  return a.orgId === b.orgId && a.type === b.type && a.channel === b.channel
}

/** The switch of one type and channel in a scope (`orgId` null: every organisation). */
export function switchValue(rows: readonly PreferenceRow[], orgId: string | null, info: NotificationTypeInfo, channel: PreferenceChannel): SwitchValue {
  if (channel === 'email' && info.mandatory) return { enabled: true, source: 'default', locked: true }
  const own = rows.find(row => sameRow(row, { orgId, type: info.type, channel }))
  if (own) return { enabled: own.enabled, source: 'own', locked: false }
  if (orgId !== null) {
    const everywhere = rows.find(row => sameRow(row, { orgId: null, type: info.type, channel }))
    if (everywhere) return { enabled: everywhere.enabled, source: 'everywhere', locked: false }
  }
  return { enabled: channel === 'email' ? info.defaults.email : info.defaults.inApp, source: 'default', locked: false }
}

/** Whether a type has a switch for the channel (no in-app switch for an email-only type). */
export function hasSwitch(info: NotificationTypeInfo, channel: PreferenceChannel): boolean {
  return channel === 'email' || !isEmailOnly(info)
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

export interface PreferencesSnapshot {
  status: 'loading' | 'ready' | 'error'
  /** The confirmed rows with the changes still on their way. */
  rows: PreferenceRow[]
  /** Changes sent or waiting. */
  saving: number
  /** Increases each time a change is saved (the tab shows "Saved" for 2 s). */
  savedRound: number
  resetting: boolean
}

export interface PreferencesStoreDeps {
  client: Pick<PlatformClient, 'call'>
  /** A change or a reset failed (already taken back). */
  failed(kind: 'save' | 'reset' | 'load', error: unknown): void
}

export class PreferencesStore {
  private confirmed: PreferenceRow[] = []
  private queue: PreferenceRow[] = []
  private running = false
  private snap: PreferencesSnapshot = { status: 'loading', rows: [], saving: 0, savedRound: 0, resetting: false }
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
    const rows = this.queue.reduce<PreferenceRow[]>((acc, change) => withRow(acc, change), this.confirmed)
    this.snap = { ...this.snap, ...patch, rows, saving: this.queue.length }
    for (const listener of this.listeners) listener()
  }

  async load(): Promise<void> {
    this.publish({ status: 'loading' })
    try {
      const { items } = await this.deps.client.call('me.notificationPreferences.get', {})
      this.confirmed = items
      this.publish({ status: 'ready' })
    } catch (error) {
      this.publish({ status: 'error' })
      this.deps.failed('load', error)
    }
  }

  /** Sets one switch: shown at once, sent after the changes before it. A locked switch changes nothing. */
  set(change: PreferenceRow, info: NotificationTypeInfo): void {
    if (this.snap.status !== 'ready' || !hasSwitch(info, change.channel)) return
    if (change.channel === 'email' && info.mandatory && !change.enabled) return
    this.queue.push(change)
    this.publish()
    void this.drain()
  }

  private async drain(): Promise<void> {
    if (this.running) return
    this.running = true
    while (this.queue.length > 0) {
      const change = this.queue[0]!
      try {
        const { items } = await this.deps.client.call('me.notificationPreferences.put', { body: { items: [change] } })
        this.confirmed = items
        this.queue.shift()
        this.publish({ savedRound: this.snap.savedRound + 1 })
      } catch (error) {
        this.queue.shift()
        this.publish()
        this.deps.failed('save', error)
      }
    }
    this.running = false
  }

  /** "Reset to my default" for one organisation. */
  async reset(orgId: string): Promise<void> {
    if (this.snap.resetting || this.queue.length > 0) return
    this.publish({ resetting: true })
    try {
      const { items } = await this.deps.client.call('me.notificationPreferences.reset', { query: { orgId } })
      this.confirmed = items
      this.publish({ resetting: false, savedRound: this.snap.savedRound + 1 })
    } catch (error) {
      this.publish({ resetting: false })
      this.deps.failed('reset', error)
    }
  }
}
