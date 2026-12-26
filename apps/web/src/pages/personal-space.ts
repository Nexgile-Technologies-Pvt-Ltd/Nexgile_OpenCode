/**
 * Starting a personal space (ADR 0014), apart from the page so it is unit-tested:
 *
 * - `me.personalSpace.create` answers the person's personal space, making it when they have none, so a double click
 *   or a retry after a lost answer ends with one space; no second request goes out while one is in flight.
 * - On success the space becomes the session's current one, the session is read again and the tab goes to its
 *   Cowork entry (`/o/<slug>/agents/open`).
 * - A 429 shows its wait; anything else `web.common.unexpected` with the `requestId`. A 401 is the session's.
 */
import type { PlatformClient } from '@nexgile/platform-client'
import { codeOf, isHandledBySession, requestIdOf, retryAfterOf } from '../shell/errors'

export interface PersonalSpaceProblem {
  key: string
  values?: Record<string, string | number>
}

export type PersonalSpaceOutcome =
  | { kind: 'busy' }
  | { kind: 'opened'; slug: string; orgId: string }
  | { kind: 'failed'; problem: PersonalSpaceProblem }
  /** A 401: the session signs the tab out or in again; the page shows nothing. */
  | { kind: 'handled' }

export interface PersonalSpaceDeps {
  client: Pick<PlatformClient, 'call'>
  /** `sessionStore.setCurrentOrg`: makes the space current and reads the session again. */
  setCurrentOrg(orgId: string): Promise<void>
}

/** The message for a `me.personalSpace.create` error. */
export function personalSpaceProblem(error: unknown): PersonalSpaceProblem {
  if (codeOf(error) === 'rate_limited') return { key: 'web.common.rateLimited', values: { seconds: retryAfterOf(error) } }
  const requestId = requestIdOf(error)
  return requestId ? { key: 'web.common.unexpectedWithId', values: { requestId } } : { key: 'web.common.unexpected' }
}

/** Where a space's pages start. */
export function spaceHomePath(slug: string): string {
  return `/o/${encodeURIComponent(slug)}/agents/open`
}

/** Root sign-in only. A failed guest lookup must never provision a guest a space. */
export function needsPersonalSpace(memberships: readonly unknown[], guests: { status: string; items: readonly unknown[] }): boolean {
  return memberships.length === 0 && guests.status === 'ready' && guests.items.length === 0
}

export class PersonalSpaceStarter {
  private busy = false

  constructor(private readonly deps: PersonalSpaceDeps) {}

  get inFlight(): boolean {
    return this.busy
  }

  async start(): Promise<PersonalSpaceOutcome> {
    if (this.busy) return { kind: 'busy' }
    this.busy = true
    try {
      const { org } = await this.deps.client.call('me.personalSpace.create', {})
      try {
        await this.deps.setCurrentOrg(org.id)
      } catch {
        // Made all the same: its page switches to it (OrgRoute)
      }
      return { kind: 'opened', slug: org.slug, orgId: org.id }
    } catch (error) {
      if (isHandledBySession(error)) return { kind: 'handled' }
      return { kind: 'failed', problem: personalSpaceProblem(error) }
    } finally {
      this.busy = false
    }
  }
}
