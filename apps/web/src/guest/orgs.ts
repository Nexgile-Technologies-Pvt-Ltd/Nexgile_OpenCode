/**
 * The organisations that have the signed-in person as a guest (SGN-2): `GET /api/v1/me/guest-orgs`. They are no
 * memberships, so the session does not name them, and most people have none: the tab asks only where the answer
 * matters (a guest's page, `/` and `/welcome` for someone without an organisation, the switcher's open menu, an
 * address of an organisation the person does not belong to, a notification from one).
 *
 * One answer for each signed-in person and tab, read again by `refresh` (after an invitation, or when a page of an
 * organisation is asked for that the answer does not have). A sign-out forgets it.
 */
import { useEffect, useSyncExternalStore } from 'react'
import type { GuestOrgs, PlatformClient } from '@nexgile/platform-client'
import type { z } from 'zod'
import { platform } from '../shell/platform'
import { sessionStore, type SessionStore } from '../shell/session'

export interface GuestOrg {
  orgId: string
  slug: string
  name: string
  /** SGN-10: the projects they have a role on there, by name; absent without one. */
  projects?: readonly GuestOrgProject[]
}

export type GuestOrgProject = NonNullable<z.output<typeof GuestOrgs>['items'][number]['projects']>[number]

export type GuestOrgsState =
  | { status: 'unknown'; items: readonly GuestOrg[] }
  | { status: 'ready'; items: readonly GuestOrg[] }
  | { status: 'error'; items: readonly GuestOrg[]; error: unknown }

const UNKNOWN: GuestOrgsState = { status: 'unknown', items: [] }

export class GuestOrgsStore {
  private state: GuestOrgsState = UNKNOWN
  private userId: string | null = null
  private running: Promise<GuestOrgsState> | null = null
  private readonly listeners = new Set<() => void>()

  constructor(
    private readonly client: Pick<PlatformClient, 'call'>,
    private readonly session: Pick<SessionStore, 'snapshot' | 'subscribe'>,
  ) {
    session.subscribe(() => this.follow())
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  readonly snapshot = (): GuestOrgsState => this.state

  /** The answer the tab has, or the first one. A read that failed is tried again. */
  load(): Promise<GuestOrgsState> {
    this.follow()
    return this.state.status === 'ready' ? Promise.resolve(this.state) : this.refresh()
  }

  /** Reads them now (one request at a time); a failed read keeps what the tab knew. */
  refresh(): Promise<GuestOrgsState> {
    this.follow()
    if (this.running) return this.running
    const userId = this.userId
    if (userId === null) return Promise.resolve(UNKNOWN)
    let run: Promise<GuestOrgsState> | null = null
    run = (async () => {
      let next: GuestOrgsState
      try {
        next = { status: 'ready', items: (await this.client.call('guest.orgs', {})).items }
      } catch (error) {
        next = { status: 'error', items: this.state.items, error }
      }
      if (this.running === run) this.running = null
      // somebody else signed in meanwhile: the answer is not theirs
      if (this.userId !== userId) return this.state
      this.set(next)
      return next
    })()
    this.running = run
    return run
  }

  bySlug(slug: string): GuestOrg | undefined {
    return this.state.items.find(org => org.slug === slug)
  }

  byId(orgId: string): GuestOrg | undefined {
    return this.state.items.find(org => org.orgId === orgId)
  }

  private follow(): void {
    const userId = this.session.snapshot().session?.user.id ?? null
    if (userId === this.userId) return
    this.userId = userId
    this.running = null
    if (this.state !== UNKNOWN) this.set(UNKNOWN)
  }

  private set(next: GuestOrgsState): void {
    this.state = next
    for (const listener of [...this.listeners]) listener()
  }
}

/** The tab's. */
export const guestOrgs = new GuestOrgsStore(platform, sessionStore)

/** What the tab knows of them; `ask` reads them when it knows nothing yet. */
export function useGuestOrgs(ask: boolean, store: GuestOrgsStore = guestOrgs): GuestOrgsState {
  const state = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)
  useEffect(() => {
    if (ask && state.status === 'unknown') void store.load()
  }, [ask, state.status, store])
  return state
}
