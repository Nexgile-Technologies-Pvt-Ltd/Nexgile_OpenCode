/**
 * The places of a document system that a person looks through and chooses one of: a site with its libraries, folders, lists and pages, a
 * shared drive, a page or a database. What a reader needs to find a chosen place again is only its own to read (`settings`).
 */
import type { CallOptions } from './connector.ts'
import type { ConnectionReader } from './calls.ts'
import type { SystemPlace } from './session.ts'

export type ChosenKind = 'library' | 'folder' | 'list' | 'pages' | 'drive' | 'page' | 'database' | 'source'

/** Something a person can look into or choose. */
export interface FolderPlace {
  /** What `places` and `choose` take. It holds no secret; a person's browser sees it. */
  id: string
  /** `space`: of Confluence, which can be chosen as well. */
  kind: 'site' | 'space' | ChosenKind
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

/** What a source of a chosen place keeps. */
export interface ChosenPlace {
  /** What the reader needs to find it again. Only the reader reads it. */
  settings: Record<string, unknown>
  /** Only what is below this folder of the listing belongs to the source; null: all of it. */
  topFolder: string | null
  /** From the top, as a person knows it: site or shared drive, library, folders. */
  names: string[]
  url: string | null
}

/** How a kind writes such places down, for a choice that is shown, compared or gets filters. */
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

/** What a product does around the calls of one connection. */
export interface SystemHost {
  /** Signs in, and gives the calls. */
  open(): Promise<ConnectionReader>
  /** After a refusal: looks which places of the connection are open now, and notes it where an administrator sees it. Null: nobody could look. */
  look(): Promise<readonly SystemPlace[] | null>
  now(): number
}

/** The places of one connection. */
export interface PlacesOfSystem {
  /** What there is to choose: its sites or drives, or with `within` what is in one place. `words`: of a name, for a system that searches. */
  places(within: string | null, page: string | null, opts: CallOptions, words?: string): Promise<FolderPlaces>
  /** The chosen place, read once more: `not_found` when it is not one of the connection's, `unauthorized` when we may not read it. */
  choose(id: string, opts: CallOptions): Promise<ChosenPlace>
}
