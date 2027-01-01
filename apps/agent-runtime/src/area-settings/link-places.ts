/**
 * The places from which people, programs and events hand in a link to a file (STP-7, #2175), as settings `linkPlaces.<name>`. Whoever may start a workflow can
 * let it read what the account of the connection sees below the place. So where an existing place leads changes only with a second administrator, as with a
 * connection, also over "take away" and "make anew", and so does whatever lets in files in which nobody here looks for viruses.
 * docs/agents/files.md#a-link-to-a-larger-file
 */
import { type KeyedKind, keyedKind, type SettingProblem } from '@nexgile/agent-runtime/area-settings'
import { hasLinkedFiles, linkedSystemOf } from '@nexgile/agent-runtime/connectors'
import type { Json } from '@nexgile/agent-runtime/contracts'
import { LINK_PLACE_KEY, type LinkPlace, type LinkPlaces, linkPlaceSchema, MOST_LINK_PLACES } from '@nexgile/agent-runtime/files'
import type { ConnectionSettings } from '../connectors-part.ts'
import { readValue, type Settings } from '../settings.ts'

const NONE: LinkPlaces = {}

/** Whether files can be read in parts over it. */
export const givesParts = ({ kind, settings }: Pick<ConnectionSettings, 'kind' | 'settings'>): boolean => hasLinkedFiles({ kind, system: linkedSystemOf({ kind, settings }) })

function allowsMore(from: LinkPlace, to: LinkPlace): SettingProblem[] {
  return [
    ...(from.connection !== to.connection ? [{ path: ['connection'], message: `reads with the account of "${to.connection}", and not of "${from.connection}" any more` }] : []),
    ...(from.below !== to.below ? [{ path: ['below'], message: 'leads to another folder' }] : []),
    ...(to.looksItself === true && from.looksItself !== true ? [{ path: ['looksItself'], message: 'lets in files in which nobody here has looked for viruses' }] : []),
  ]
}

export function linkPlacesKind({ areas }: Pick<Settings, 'areas'>): KeyedKind<LinkPlace> {
  const byId = new Map(areas.map((area) => [area.id, area]))
  return keyedKind<LinkPlace>({
    key: LINK_PLACE_KEY,
    isThere: (id) => byId.get(id)?.features.includes('files') ?? false,
    console: { how: 'free' },
    second: 'looser',
    looser: allowsMore,
    remembers: true,
    users: async () => ({ hold: async () => {}, problems: async () => [], asksTwo: ({ before, after }) => before === undefined && after?.looksItself === true }),
    // a file that nobody may read any more is one that is not to be had, also for a run that has begun with it
    forRuns: 'at_once',
    ofFile: (id) => byId.get(id)?.linkPlaces ?? NONE,
    read: (_id, value) => readValue<LinkPlace>(linkPlaceSchema, value),
    write: (value) => value as unknown as Json,
    needs(_id, would, now, key) {
      const own = Object.hasOwn(would, key) ? would[key] : undefined
      if (!own) return []
      if (Object.keys(would).length > MOST_LINK_PLACES) return [{ path: [], message: `would be place ${MOST_LINK_PLACES + 1} of this area, and it can have ${MOST_LINK_PLACES}` }]
      const there = now('connections') as Readonly<Record<string, ConnectionSettings>>
      const connection = Object.hasOwn(there, own.connection) ? there[own.connection]! : undefined
      if (!connection) return [{ path: ['connection'], message: 'is no connection of this area. Set it up first' }]
      if (!givesParts(connection)) return [{ path: ['connection'], message: 'leads to a system of which nobody can read files in parts. These can: SharePoint and OneDrive, Google Drive, Box, and a store that speaks HTTP, such as Amazon S3' }]
      // the address of such a connection is a folder itself
      if (own.below === undefined && connection.kind !== 'http') return [{ path: ['below'], message: 'is missing: the address of the folder, as the browser shows it' }]
      return []
    },
  })
}

/** Why a connection cannot go, or become one whose files nobody reads in parts: the places that lead to it. */
export const placesThatNeed = (all: LinkPlaces, name: string): string[] => Object.values(all).flatMap(({ title, connection }) => (connection === name ? [`"${title}"`] : []))
