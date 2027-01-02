/**
 * Which organisations this browser has known a person in, so that it notices when they do not belong to one any longer (END-5). Their
 * session goes on for the others, and no sign-out takes away what the browser kept of this one: `left-organisation.ts` does.
 *
 * `localStorage`, `nexgile.web.places.<user>`: ids only. It stays after a sign-out, because the chats of Cowork do. An organisation stands
 * in it from the first visit on, as a member or as a guest, until what was kept of it is gone. One that is suspended for a time stays.
 *
 * The page asks no more than before: every answer of `GET /api/v1/me` is compared, and only when it lacks an organisation that the
 * browser knows are the guest stays asked for, because whoever was a member may be a guest now.
 */
import { guestOrgs, type GuestOrgsStore } from '../guest/orgs'
import { sessionStore, type SessionStore } from '../shell/session'
import { steadyStorage, type WordStorage } from '../shell/steady-storage'

export const PLACES_PREFIX = 'nexgile.web.places.'

export interface PlacesDeps {
  session: Pick<SessionStore, 'snapshot' | 'subscribe'>
  guests: Pick<GuestOrgsStore, 'snapshot' | 'subscribe' | 'refresh'>
  storage: WordStorage
  /** Resolves to whether all of it is gone. */
  forget: (userId: string, orgId: string) => Promise<boolean>
}

export class Places {
  private looking: Promise<void> = Promise.resolve()
  /** One answer of the service is looked at once, also when the guest stays could not be read: the next answer tries it again. */
  private seen: { session: unknown; guests: string } | null = null

  constructor(private readonly deps: PlacesDeps) {}

  /** Returns what ends it. */
  watch(): () => void {
    const look = () => { void this.look() }
    const ends = [this.deps.session.subscribe(look), this.deps.guests.subscribe(look)]
    look()
    return () => ends.forEach((end) => end())
  }

  /** One look after the other. Never rejects. */
  look(): Promise<void> {
    return (this.looking = this.looking.then(() => this.compare()).catch(() => undefined))
  }

  private async compare(): Promise<void> {
    const { session, state } = this.deps.session.snapshot()
    if (state !== 'signed-in' || !session) return
    const userId = session.user.id
    const members = session.memberships.map(({ orgId }) => orgId)
    const guests = this.deps.guests.snapshot()
    const stays = guests.items.map(({ orgId }) => orgId)
    if (this.seen?.session === session && this.seen.guests === stays.join()) return
    this.seen = { session, guests: stays.join() }
    const known = this.read(userId)
    const here = new Set([...members, ...stays])
    const missing = known.filter((orgId) => !here.has(orgId))
    if (missing.length > 0) {
      // What the tab knows of the guest stays can be older than this answer
      const now = await this.deps.guests.refresh()
      if (now.status !== 'ready' || this.deps.session.snapshot().session?.user.id !== userId) return
      for (const { orgId } of now.items) here.add(orgId)
      for (const orgId of missing) {
        if (!here.has(orgId) && !(await this.deps.forget(userId, orgId))) here.add(orgId)
      }
    }
    if (here.size !== known.length || missing.some((orgId) => !here.has(orgId))) this.deps.storage.setItem(PLACES_PREFIX + userId, JSON.stringify([...here]))
  }

  private read(userId: string): string[] {
    try {
      const kept: unknown = JSON.parse(this.deps.storage.getItem(PLACES_PREFIX + userId) ?? '[]')
      return Array.isArray(kept) ? kept.filter((id): id is string => typeof id === 'string') : []
    } catch {
      return []
    }
  }
}

/** Starts with the page (`main.tsx`), when it is drawn. */
export const watchPlaces = (): (() => void) =>
  new Places({
    session: sessionStore,
    guests: guestOrgs,
    storage: steadyStorage('local'),
    forget: async (userId, orgId) => (await import('./left-organisation')).forgetOrganisation(userId, orgId),
  }).watch()
