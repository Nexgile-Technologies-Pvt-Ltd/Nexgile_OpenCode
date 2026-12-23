/**
 * Choosing where a person browses down through folders: a library or a folder in SharePoint (SRC-3.2, #899), with SRC-14 a
 * list or the pages of a site, and with SRC-12 (#915) a shared drive or a folder in Google Drive, or a page or a database
 * in Notion. The calls are the connector's (sharepoint.ts, google-drive.ts, notion.ts): what it finds closed is written on the connection's page.
 *
 * - `placeProblem` says what an error of the connector means for a person who waits: a door that is closed is about the
 *   place, and everything else about the connection.
 * - The filters of a source name folders by the ids of its listing; a person, by the ids of the places they saw.
 */
import { KNOWLEDGE_PLACE_LIMITS, KNOWLEDGE_SOURCE_NAME_MAX_CHARS, type KnowledgeChosen, type KnowledgeConnectionProblem, type KnowledgePlace, type KnowledgeSourceFilters, type KnowledgeStoredFilters } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import { ConnectionProblem } from '../connections/kinds.ts'
import { otherKind, PlaceRefused, type PickerCalls, type SourcePicker } from '../connections/picker.ts'
import { findConnection } from '../connections/store.ts'
import { cutTo, isKnowledgeContentType } from '../limits.ts'
import { cleanId, cleanUrl, oneLine, type SourceFilters } from '../sync-rules.ts'
import { ConnectorError, type CallOptions, type ConnectorConnection } from './connector.ts'

const NAME_CHARS = 255
const NAMES_MAX = 50

/** Something a person can look into or choose. */
export interface FolderPlace {
  /** What `places` and `choose` take. It holds no secret; a person's browser sees it. */
  id: string
  kind: 'site' | ChosenKind
  name: string
  url: string | null
  /** `none`: it is one of the connection's, but we may not read it (any more). */
  access: 'read' | 'none'
  /** The rows of a list, or the pages of a site; absent: not counted. */
  holds?: { count: number; more: boolean }
}

export interface FolderPlaces {
  places: FolderPlace[]
  /** Where the list goes on; null at its end. */
  next: string | null
  /** There may be others that the list cannot name; a person finds them by their name. */
  more?: boolean
}

/** What a source of a chosen place keeps (`knowledge_sources`). */
export interface ChosenPlace {
  /** What the connector needs to find it again. Only the connector reads it. */
  settings: Record<string, unknown>
  /** `top_folder`: only what is below this folder of the listing belongs to the source; null: all of it. */
  topFolder: string | null
  /** From the top, as a person knows it: site or shared drive, library, folders. */
  names: string[]
  url: string | null
}

/** A connector whose places are browsed. */
export interface FolderPlacesConnector {
  /** What there is to choose through a connection: its sites or drives, or with `within` what is in one place. */
  places(connection: ConnectorConnection, within: string | null, page: string | null, opts: CallOptions, words?: string): Promise<FolderPlaces>
  /** Whether `places` finds them by `words` of their name. */
  readonly searches?: boolean
  /** The chosen place, read once more: `not_found` when it is not one of the connection's, `unauthorized` when we may not read it. */
  choose(connection: ConnectorConnection, id: string, opts: CallOptions): Promise<ChosenPlace>
}

export type ChosenKind = Extract<KnowledgeChosen, { place: unknown }>['place']['kind']

/** How a kind writes such places down (`knowledge_sources.settings`, `place`), for a choice that is shown, compared or gets filters. */
export interface PlaceRules {
  /** What the id of a place says it is; null for one that is none, or that cannot be chosen. */
  kindOf(placeId: string): ChosenKind | null
  /** The same choice reads the same: the ids alone, since names change. */
  keyOf(settings: unknown, topFolder: string | null): string
  /** Whether a source with these settings has the folders, types and sizes that a person can leave out. */
  hasFiles(settings: unknown): boolean
  /** The id that a listing gives the folder of a place, when it is one of what `settings` name; and the other way round. */
  listedFolderOf(placeId: string, settings: unknown): string | null
  folderPlaceOf(listedId: string, settings: unknown): string | null
}

export const placeJson = (p: FolderPlace): KnowledgePlace => ({ kind: p.kind, id: p.id, name: oneLine(p.name, NAME_CHARS) || '-', url: cleanUrl(p.url), reason: p.access === 'read' ? null : 'no_access', ...(p.holds ? { holds: p.holds } : {}) })

/** The name a source gets until the person writes another: the site or the drive, and what was chosen of it. */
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

export function folderPicker(calls: PickerCalls, connector: FolderPlacesConnector): SourcePicker {
  const { at, signal } = calls
  return {
    async places({ kind, in: within, q, cursor }) {
      if (kind !== 'place') throw otherKind('query.kind')
      if (q && !connector.searches) throw otherKind('query.q')
      const { places, next, more } = await connector.places(at, within ?? null, cursor ?? null, { signal }, q).catch((err: unknown) => placeProblem(calls, err))
      if (next !== null && next.length > KNOWLEDGE_PLACE_LIMITS.cursorChars) throw new ConnectionProblem('unreachable', 'The document system gave no usable answer.')
      return { places: places.filter((p) => p.id.length <= KNOWLEDGE_PLACE_LIMITS.idChars).map(placeJson), nextCursor: next, ...(more ? { more } : {}) }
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
export function filtersOf(rules: PlaceRules, settings: unknown, given: KnowledgeSourceFilters): SourceFilters {
  const leaveOut = (given.leaveOut ?? []).map((id, i) => {
    const listed = rules.listedFolderOf(id, settings)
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

/** The same for the person; `names`: of the folders the last listing had. `rules`: none for a kind without folders. */
export function filtersJson(rules: PlaceRules | null, filters: SourceFilters | null, settings: unknown, names: ReadonlyMap<string, string>): KnowledgeStoredFilters {
  return {
    types: filters?.types?.filter(isKnowledgeContentType) ?? null,
    maxBytes: filters?.maxBytes ?? null,
    changedSince: filters?.changedSince ?? null,
    leaveOut: (filters?.leaveOut ?? []).flatMap((listed) => {
      const id = rules?.folderPlaceOf(listed, settings)
      return id ? [{ id, name: names.get(listed) ?? null }] : []
    }),
  }
}
