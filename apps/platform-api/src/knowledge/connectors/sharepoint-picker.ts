/**
 * SRC-3.2 (#899): choosing a library or a folder in SharePoint, and with SRC-14 a list or the pages of a site. A person
 * browses from the sites of the connection down; a site is only opened. The calls are the connector's (sharepoint.ts): what it finds closed is written on the connection's
 * page, with the right that is missing.
 *
 * - `placeProblem` says what an error of the connector means for a person who waits: a door that is closed is about the
 *   place, and everything else about the connection.
 * - The filters of a source name folders by the ids of its listing; a person, by the ids of the places they saw.
 */
import { KNOWLEDGE_PLACE_LIMITS, KNOWLEDGE_SOURCE_NAME_MAX_CHARS, type KnowledgeConnectionProblem, type KnowledgePlace, type KnowledgeSourceFilters, type KnowledgeStoredFilters } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { ConnectionProblem } from '../connections/kinds.ts'
import { otherKind, PlaceRefused, type PickerCalls, type SourcePicker } from '../connections/picker.ts'
import { findConnection } from '../connections/store.ts'
import { cutTo, isKnowledgeContentType } from '../limits.ts'
import { cleanId, cleanUrl, oneLine, type SourceFilters } from '../sync-rules.ts'
import { ConnectorError } from './connector.ts'
import { folderPlaceOf, listedFolderOf, SharePointConnector, type SharePointPlace } from './sharepoint.ts'

const NAME_CHARS = 255
const NAMES_MAX = 50

export const placeJson = (p: SharePointPlace): KnowledgePlace => ({ kind: p.kind, id: p.id, name: oneLine(p.name, NAME_CHARS) || '-', url: cleanUrl(p.url), reason: p.access === 'read' ? null : 'no_access', ...(p.holds ? { holds: p.holds } : {}) })

/** The name a source gets until the person writes another: the site and what was chosen of it. */
export function nameOfPlace(names: readonly string[]): string {
  const [first = '-', ...rest] = names
  return cutTo(rest.length === 0 ? first : `${first} - ${rest[rest.length - 1]}`, KNOWLEDGE_SOURCE_NAME_MAX_CHARS)
}

/** Throws what the person is told: the place cannot be chosen, or the connection does not work. */
async function placeProblem({ connections, at }: PickerCalls, err: unknown): Promise<never> {
  if (!(err instanceof ConnectorError)) throw err
  if (err.code === 'not_found' || err.code === 'place_gone' || err.code === 'blocked') throw new PlaceRefused('place', 'no_access')
  if (err.code === 'unauthorized') {
    // The connector looked at the connection once more, and wrote what is wrong with it. When nothing is, one door is closed
    const connection = await connections.db.withOrg(at.orgId, (tx) => findConnection(tx, at.connectionId), { name: 'knowledge.places.why' })
    if (!connection) throw new ApiError('not_found')
    if (!connection.lastErrorCode || connection.lastErrorCode === 'places_closed') throw new PlaceRefused('place', 'no_access')
    throw new ConnectionProblem(connection.lastErrorCode as KnowledgeConnectionProblem, 'The connection does not work.')
  }
  throw new ConnectionProblem('unreachable', 'The document system gave no usable answer.')
}

export function sharepointPicker(calls: PickerCalls): SourcePicker {
  const { connections, at, signal } = calls
  const connector = new SharePointConnector(connections)
  return {
    async places({ kind, in: within, cursor }) {
      if (kind !== 'place') throw otherKind('query.kind')
      const { places, next } = await connector.places(at, within ?? null, cursor ?? null, { signal }).catch((err: unknown) => placeProblem(calls, err))
      if (next !== null && next.length > KNOWLEDGE_PLACE_LIMITS.cursorChars) throw new ConnectionProblem('unreachable', 'The document system gave no usable answer.')
      return { places: places.filter((p) => p.id.length <= KNOWLEDGE_PLACE_LIMITS.idChars).map(placeJson), nextCursor: next }
    },

    async choose(choice) {
      if (!('place' in choice)) throw otherKind('choice')
      const chosen = await connector.choose(at, choice.place, { signal }).catch((err: unknown) => placeProblem(calls, err))
      const names = chosen.names.slice(0, NAMES_MAX).map((name) => oneLine(name, NAME_CHARS) || '-')
      return { settings: chosen.settings, topFolder: chosen.topFolder, name: nameOfPlace(names), place: { id: choice.place, names, url: cleanUrl(chosen.url) } }
    },
  }
}

// ── filters ──────────────────────────────────────────────────────────────────

/** What a person leaves out, as the sync reads it. */
export function filtersOf(settings: unknown, given: KnowledgeSourceFilters): SourceFilters {
  const leaveOut = (given.leaveOut ?? []).map((id, i) => {
    const listed = listedFolderOf(id, settings)
    if (!listed) throw new ApiError('validation_failed', undefined, { details: [{ path: `filters.leaveOut.${i}`, message: 'is not a folder of this place' }] })
    return cleanId(listed)
  })
  return {
    ...(given.types ? { types: [...new Set(given.types)] } : {}),
    ...(given.maxBytes === undefined ? {} : { maxBytes: given.maxBytes }),
    ...(given.changedSince === undefined ? {} : { changedSince: new Date(given.changedSince).toISOString() }),
    ...(leaveOut.length > 0 ? { leaveOut: [...new Set(leaveOut)] } : {}),
  }
}

/** The same for the person; `names`: of the folders the last listing had. */
export function filtersJson(filters: SourceFilters | null, settings: unknown, names: ReadonlyMap<string, string>): KnowledgeStoredFilters {
  return {
    types: filters?.types?.filter(isKnowledgeContentType) ?? null,
    maxBytes: filters?.maxBytes ?? null,
    changedSince: filters?.changedSince ?? null,
    leaveOut: (filters?.leaveOut ?? []).flatMap((listed) => {
      const id = folderPlaceOf(listed, settings)
      return id ? [{ id, name: names.get(listed) ?? null }] : []
    }),
  }
}
