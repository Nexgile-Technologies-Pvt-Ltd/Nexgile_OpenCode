/**
 * The organisations that have the signed-in person as a guest (SGN-2): `GET /api/v1/me/guest-orgs`. They are no
 * memberships, so the session does not name them, and most people have none: the tab asks only where the answer
 * matters (a guest's page, `/` and `/welcome` for someone without an organisation, the switcher's open menu, an
 * address of an organisation the person does not belong to, a notification from one).
 *
 * One answer for each signed-in person and tab (`person-list.ts`), read again by `refresh` after an invitation, or when a
 * page of an organisation is asked for that the answer does not have.
 */
import type { GuestOrgs, PlatformClient } from '@nexgile/platform-client'
import type { z } from 'zod'
import { PersonList, usePersonList, type PersonListState } from '../shell/person-list'
import { platform } from '../shell/platform'
import { sessionStore, type SessionStore } from '../shell/session'
import { bySlug } from '../shell/slug-of-today'

export interface GuestOrg {
  orgId: string
  slug: string
  name: string
  /** The URL names that it had before. */
  formerSlugs?: readonly string[]
  /** SGN-10: the projects they have a role on there, by name; absent without one. */
  projects?: readonly GuestOrgProject[]
}

export type GuestOrgProject = NonNullable<z.output<typeof GuestOrgs>['items'][number]['projects']>[number]

export type GuestOrgsState = PersonListState<GuestOrg>

export class GuestOrgsStore extends PersonList<GuestOrg> {
  constructor(client: Pick<PlatformClient, 'call'>, session: Pick<SessionStore, 'snapshot' | 'subscribe'>) {
    super(async () => (await client.call('guest.orgs', {})).items, session)
  }

  bySlug(slug: string): GuestOrg | undefined {
    return bySlug(this.snapshot().items, slug)
  }

  byId(orgId: string): GuestOrg | undefined {
    return this.snapshot().items.find(org => org.orgId === orgId)
  }
}

/** The tab's. */
export const guestOrgs = new GuestOrgsStore(platform, sessionStore)

/** What the tab knows of them; `ask` reads them when it knows nothing yet. */
export function useGuestOrgs(ask: boolean, store: GuestOrgsStore = guestOrgs): GuestOrgsState {
  return usePersonList(ask, store)
}
