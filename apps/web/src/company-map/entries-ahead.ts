/**
 * What the tab Entries asks first, asked while its code is still on the way (#2516): the list, and the entry of the address with what its cards say. The code of
 * the tab is large, and all of it is read before the page can ask anything: on a slow machine that is most of what somebody with a link waits for. What a page of
 * Specs needs is asked ahead in `shell/read-ahead.ts`.
 *
 * - It waits for the session and for the switch of the map: nobody asks for a map that they do not have.
 * - Each answer is for the first who reads the same through `companyMap` (`map.ts`), and only for some seconds. A failure is forgotten, and the page asks by itself.
 * - The map's stream of changes is opened with the questions. When something changes before the page is there, the answers are forgotten.
 */
import { memberAllows } from '@nexgile/platform-client'
import { stepOf } from '../studio/ontology/map-store'
import { flagsStore } from '../shell/flags'
import { keptCount } from '../shell/kept-place'
import { addRouteParts, platform } from '../shell/platform'
import { ownMembership } from '../shell/read-ahead'
import { sessionStore } from '../shell/session'
import { forgetFields, readAhead, type LeadsClient } from './leads/use-leading'
import { hearMap, type EventsClient } from './live'
import { AHEAD_MS, askAhead, forgetAhead, type MapClient } from './map'
import { forgetNumberAhead, readNumberAhead, type NumbersClient } from './number-ahead'
import { placeOf } from './place'
import { MAP_ROUTE_PARTS } from './route-parts'
import type { WatchClient } from './watched/tasks'

// before the first call of one
addRouteParts(MAP_ROUTE_PARTS)
// what the cards of an entry ask: these schemas would come behind all of the page's code
for (const part of [
  import('@nexgile/platform-client/schemas/company-map-numbers'), import('@nexgile/platform-client/schemas/company-map-watched-numbers'),
  import('@nexgile/platform-client/schemas/company-map-versions'), import('@nexgile/platform-client/schemas/company-map-notes'),
]) part.catch(() => undefined)

type Client = MapClient & EventsClient & LeadsClient & NumbersClient & WatchClient
export interface EntriesAheadDeps {
  client: Client
  session: Pick<typeof sessionStore, 'subscribe' | 'snapshot'>
  flags: Pick<typeof flagsStore, 'subscribe' | 'isSetOn'>
  /** Where the person is now: they may have gone on before the session answered. */
  address(): { pathname: string; search: string }
}
const ENTRIES = /^\/o\/([^/]+)\/map\/entries\/?$/

/** Asks as soon as it is known who is there and that they have a map. Gives back the way to stop waiting. */
export function askEntriesAhead({ client, session, flags, address }: EntriesAheadDeps): () => void {
  let ends: (() => void)[] = []
  const end = () => { for (const one of ends) one(); ends = [] }
  const look = () => {
    const { pathname, search } = address()
    const slug = ENTRIES.exec(pathname)?.[1]
    const { state } = session.snapshot()
    if (slug === undefined || state === 'signed-out') return end()
    const org = ownMembership(slug, session.snapshot())
    if (!org || !flags.isSetOn(org.orgId, 'cloud.company_map')) return
    end()
    const { filters, entry } = placeOf(search)
    const stop = hearMap(client, org.orgId, () => { forgetAhead(client); forgetFields(); forgetNumberAhead(client, client) })
    setTimeout(stop, AHEAD_MS)
    askAhead(client, org.orgId, { filters, limit: stepOf(keptCount('company-map')), entry })
    if (entry?.kind === 'thing') readAhead(client, org.orgId, entry.id)
    if (entry?.kind === 'number' && memberAllows(org, 'data.ask')) readNumberAhead(client, client, org.orgId, entry.id)
  }
  ends = [session.subscribe(look), flags.subscribe(look)]
  look()
  return end
}

export const startEntriesAhead = (): void => void askEntriesAhead({ client: platform as typeof platform & Client, session: sessionStore, flags: flagsStore, address: () => window.location })
