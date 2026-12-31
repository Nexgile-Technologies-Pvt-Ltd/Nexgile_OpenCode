/**
 * The words and rules of **Connect a place** (SRC-4.2, #902; SRC-3.2, #899), with no React so the tests read them directly:
 * which spaces match what a person types, why a place cannot be chosen, what a count says, and the sentence of a failed
 * call. What is left out of folders is in `filters-model.ts`, and the words of the numbers in `counted-model.ts`.
 *
 * The server decides everything: it looks up the choice once more when it counts, and refuses what is over a limit.
 */
import { KNOWLEDGE_CHOOSABLE_KINDS, KNOWLEDGE_CONNECTION_LIMITS, KNOWLEDGE_CONNECTION_PROBLEMS, KNOWLEDGE_EXTENSIONS, KNOWLEDGE_SOURCES_PER_PLACE, memberAllows, type ConfluenceChoice, type KnowledgeChosen, type KnowledgeConnection, type KnowledgeConnectionKind, type KnowledgeOriginals, type KnowledgePlace, type KnowledgePlaceReason, type KnowledgeSourcePreview, type MemberStanding, type PlaceChoice } from '@nexgile/platform-client'
import { problemKey } from '../../settings/pages/connection-model'
import { codeOf, detailString, retryAfterOf } from '../../shell/errors'
import type { SpecsProblem } from '../specs-errors'
import { sourceProblem } from './sources-model'

/** Places shown at once; the person types to see others. */
export const SHOWN_PLACES = 50
/** The server is asked about what a person typed once they stopped for this long. */
export const LOOK_AFTER_MS = 400
/** How often the numbers are read again while the files are counted. */
export const COUNT_POLL_MS = 2_000
/** Parts of a space's pages that one search reads by itself; the person can go on after that. */
export const PAGE_PARTS = 20

/** Who may choose what a connection copies: the organisation's Owners and Admins. */
export const canConnectPlaces = (who: MemberStanding): boolean => memberAllows(who, 'knowledge.connect')

/** The connections a place can be chosen from now, by name. `isOff`: whether folders of that system are off, which each system is by itself (SWI-2). */
export function choosable(connections: readonly KnowledgeConnection[], locale: string, isOff: (kind: string) => boolean = () => false): KnowledgeConnection[] {
  return connections.filter((c) => KNOWLEDGE_CHOOSABLE_KINDS.includes(c.kind) && !isOff(c.kind)).sort((a, b) => a.name.localeCompare(b.name, locale))
}

const plain = (text: string) => text.normalize('NFC').toLowerCase().trim()

/** The spaces by name, each once: the list came in parts, and a space can move from one to the next meanwhile. */
export function byName(places: readonly KnowledgePlace[], locale: string): KnowledgePlace[] {
  return [...new Map(places.map((p) => [p.id, p])).values()].sort((a, b) => a.name.localeCompare(b.name, locale) || a.id.localeCompare(b.id, locale))
}

/** The places whose name or key holds what was typed: a key or a name that is exactly this first, then the ones that begin so. */
export function matching(places: readonly KnowledgePlace[], typed: string): KnowledgePlace[] {
  const text = plain(typed)
  if (!text) return [...places]
  const ranks: [KnowledgePlace[], KnowledgePlace[], KnowledgePlace[]] = [[], [], []]
  for (const place of places) {
    const name = plain(place.name)
    const key = plain(place.id)
    if (name === text || key === text) ranks[0].push(place)
    else if (name.startsWith(text) || key.startsWith(text)) ranks[1].push(place)
    else if (name.includes(text) || key.includes(text)) ranks[2].push(place)
  }
  return ranks.flat()
}

export interface Words {
  key: string
  values?: Record<string, string | number>
}
type Reading = 'reading' | 'more' | 'done' | 'failed'

/**
 * The words above the list of spaces. `all`: the list of every space, `of` so far; `unknown`: none of them matches what was
 * typed, so the document system is asked (`looked`); `shown`: the ones that match, `refused`: one is there that cannot be
 * chosen. Null where that one, or a failed call, says it.
 */
export function spaceStatus(o: { all: Reading; of: number; unknown: boolean; looked: Reading | null; shown: number; refused: boolean }, number: (n: number) => string): Words | null {
  if (o.unknown && (o.looked === 'reading' || o.all === 'reading')) return { key: 'specs.knowledge.choose.space.looking' }
  if (o.refused && o.shown === 0) return null
  if (o.unknown && o.shown === 0) return o.looked === 'failed' ? null : { key: 'specs.knowledge.choose.space.none' }
  if (o.all === 'reading') return { key: 'specs.knowledge.choose.space.reading', values: { count: o.of, number: number(o.of) } }
  if (o.of === 0 && o.shown === 0) return o.all === 'failed' ? null : { key: 'specs.knowledge.choose.space.empty' }
  if (o.shown > SHOWN_PLACES) return { key: 'specs.knowledge.choose.space.tooMany', values: { shown: number(SHOWN_PLACES), number: number(o.shown) } }
  return { key: 'specs.knowledge.choose.space.count', values: { count: o.shown, number: number(o.shown) } }
}

/** The words above the list of pages: `typed` words, or the pages at the top of the space; `found` and `refused` as above. */
export function pageStatus(o: { state: Reading; found: number; typed: boolean; refused: boolean }, number: (n: number) => string): Words | null {
  const values = { count: o.found, number: number(o.found) }
  if (o.state === 'failed') return null
  if (o.refused && o.found === 0 && o.state === 'done') return null
  if (o.state === 'reading') return o.found === 0 ? { key: 'specs.knowledge.choose.page.looking' } : { key: 'specs.knowledge.choose.page.soFar', values }
  if (o.found === 0) return { key: o.state === 'more' ? 'specs.knowledge.choose.page.noneYet' : o.typed ? 'specs.knowledge.choose.page.none' : 'specs.knowledge.choose.page.empty' }
  const shown = Math.min(o.found, SHOWN_PLACES)
  if (o.found > SHOWN_PLACES || o.state === 'more') return { key: 'specs.knowledge.choose.page.more', values: { count: shown, number: number(shown) } }
  return { key: o.typed ? 'specs.knowledge.choose.page.count' : 'specs.knowledge.choose.page.top', values }
}

/** What is copied of the space. */
export type Part = 'all' | 'page' | 'label'

/** A label as Confluence takes it: one word. */
export function labelFault(label: string): string | null {
  const text = label.trim()
  if (!text) return 'specs.knowledge.choose.labelRequired'
  return /\s/.test(text) ? 'specs.knowledge.choose.labelSpaces' : null
}

export function choiceOf(space: KnowledgePlace, part: Part, page: KnowledgePlace | null, label: string): ConfluenceChoice {
  return { space: space.id, ...(part === 'page' && page ? { page: page.id } : {}), ...(part === 'label' ? { label: label.trim() } : {}) }
}

/** The same choice again, from what was counted. */
export const choiceAgain = (choice: KnowledgeChosen): ConfluenceChoice | PlaceChoice =>
  'place' in choice ? { place: choice.place.id } : { space: choice.space.key, ...(choice.page ? { page: choice.page.id } : {}), ...(choice.label ? { label: choice.label } : {}) }

interface BrowserWords {
  /** The heading of the first list. */
  top: string
  /** There is nothing in it; `{{account}}` is who the connection signs in as. */
  none: string
  /** Nothing was chosen yet. */
  required: string
  /** Its places are also found by their title. */
  search?: { label: string; hint: string; none: string; unlisted: string }
}
/** The kinds whose places are opened from the top down (`SiteBrowser`): the sites of SharePoint, the shared drives of Google, the pages of Notion, the sources of a relay. */
const BROWSED: Readonly<Partial<Record<KnowledgeConnectionKind, BrowserWords>>> = {
  sharepoint: { top: 'specs.knowledge.places.top', none: 'specs.knowledge.places.noSites', required: 'specs.knowledge.choose.place.required' },
  google_drive: { top: 'specs.knowledge.places.drives.top', none: 'specs.knowledge.places.drives.none', required: 'specs.knowledge.choose.place.requiredDrive' },
  relay: { top: 'specs.knowledge.places.relay.top', none: 'specs.knowledge.places.relay.none', required: 'specs.knowledge.choose.place.requiredSource' },
  notion: {
    top: 'specs.knowledge.places.notion.top',
    none: 'specs.knowledge.places.notion.none',
    required: 'specs.knowledge.choose.place.requiredPage',
    search: { label: 'specs.knowledge.places.notion.search', hint: 'specs.knowledge.places.notion.searchHint', none: 'specs.knowledge.places.notion.noneFound', unlisted: 'specs.knowledge.places.notion.unlisted' },
  },
}
export const isBrowsed = (kind: KnowledgeConnectionKind | undefined): boolean => kind !== undefined && BROWSED[kind] !== undefined
export const browserWords = (kind: KnowledgeConnectionKind | undefined): BrowserWords => (kind && BROWSED[kind]) ?? BROWSED.sharepoint!

/** What the person has opened, from the site or the shared drive down; empty at the list of them. */
export type Trail = readonly KnowledgePlace[]

const PLACE_KINDS: Readonly<Record<string, string>> = {
  site: 'specs.knowledge.places.kind.site',
  drive: 'specs.knowledge.places.kind.drive',
  library: 'specs.knowledge.places.kind.library',
  folder: 'specs.knowledge.places.kind.folder',
  list: 'specs.knowledge.places.kind.list',
  pages: 'specs.knowledge.places.kind.pages',
  page: 'specs.knowledge.places.kind.page',
  database: 'specs.knowledge.places.kind.database',
  source: 'specs.knowledge.places.kind.source',
}
/** What a place is, in one or two words. The list of kinds is open. */
export const placeKindKey = (kind: string): string => (Object.hasOwn(PLACE_KINDS, kind) ? PLACE_KINDS[kind]! : 'specs.knowledge.places.kind.other')

/** What is in a site or a page of Notion is opened to see what is in it; a list, a database, the pages of a site or a source of a relay is only chosen. */
export const canOpen = (place: KnowledgePlace): boolean => place.kind === 'site' || place.kind === 'page' || canLeaveOut(place.kind)
/** Folders, types and sizes to leave out are there where folders are, not in a list or among pages. */
export const canLeaveOut = (kind: string): boolean => kind === 'library' || kind === 'drive' || kind === 'folder'
/** The button that takes all of what is open. */
const CHOOSE_HERE: Readonly<Record<string, string>> = { library: 'specs.knowledge.places.chooseLibrary', drive: 'specs.knowledge.places.drives.choose', page: 'specs.knowledge.places.notion.choosePage' }
export const chooseHereKey = (kind: string): string => (Object.hasOwn(CHOOSE_HERE, kind) ? CHOOSE_HERE[kind]! : 'specs.knowledge.places.chooseFolder')

const NOTHING_IN: Readonly<Record<string, string>> = { site: 'specs.knowledge.places.noLibraries', page: 'specs.knowledge.places.notion.noPages' }
/** There is nothing to open or choose in a place of this kind. */
export const nothingInKey = (kind: string): string => (Object.hasOwn(NOTHING_IN, kind) ? NOTHING_IN[kind]! : 'specs.knowledge.places.noFolders')

/** What a place that is copied as a whole becomes. */
const BECOMES: Readonly<Record<string, string>> = {
  list: 'specs.knowledge.choose.place.listHelp',
  pages: 'specs.knowledge.choose.place.pagesHelp',
  page: 'specs.knowledge.choose.place.pageHelp',
  database: 'specs.knowledge.choose.place.databaseHelp',
  source: 'specs.knowledge.choose.place.sourceHelp',
}
export const becomesKey = (kind: string): string | null => (Object.hasOwn(BECOMES, kind) ? BECOMES[kind]! : null)

const HOLDS: Readonly<Record<string, { exact: string; more: string }>> = {
  list: { exact: 'specs.knowledge.places.holds.rows', more: 'specs.knowledge.places.holds.rowsMore' },
  pages: { exact: 'specs.knowledge.places.holds.pages', more: 'specs.knowledge.places.holds.pagesMore' },
}
/** What a place is, and how much is in it where that is known: "Library", "List, 300 rows", "42 pages". */
export function placeWords(place: KnowledgePlace, number: (n: number) => string): Words {
  const words = Object.hasOwn(HOLDS, place.kind) ? HOLDS[place.kind] : undefined
  if (!words || !place.holds) return { key: placeKindKey(place.kind) }
  const { count, more } = place.holds
  return { key: more ? words.more : words.exact, values: { count, number: number(count) } }
}

const SPACE_REASONS: Readonly<Record<KnowledgePlaceReason, string>> = {
  personal: 'specs.knowledge.choose.space.personal',
  archived: 'specs.knowledge.choose.space.archived',
  no_access: 'specs.knowledge.choose.space.noAccess',
  other_place: 'specs.knowledge.choose.space.otherPlace',
}
const PAGE_REASONS: Readonly<Record<KnowledgePlaceReason, string>> = {
  personal: 'specs.knowledge.choose.page.noAccess',
  archived: 'specs.knowledge.choose.page.archived',
  no_access: 'specs.knowledge.choose.page.noAccess',
  other_place: 'specs.knowledge.choose.page.otherPlace',
}

/** Why the place cannot be chosen; the list of reasons is open. */
export function reasonKey(kind: KnowledgePlace['kind'], reason: string): string {
  const words: Readonly<Record<string, string>> = kind === 'space' ? SPACE_REASONS : PAGE_REASONS
  return Object.hasOwn(words, reason) ? words[reason]! : kind === 'space' ? SPACE_REASONS.no_access : PAGE_REASONS.no_access
}

const EXTENSION_OF = new Map<string, string>()
for (const [extension, type] of Object.entries(KNOWLEDGE_EXTENSIONS)) if (!EXTENSION_OF.has(type)) EXTENSION_OF.set(type, extension.toUpperCase())

/** "PDF", "DOCX": what an attached file is, by the end of its name; its media type when Knowledge has no such end. */
export const typeWord = (contentType: string): string => EXTENSION_OF.get(contentType) ?? contentType

export interface Counted {
  /** What will be copied. */
  files: number
  pages: number
  attached: Array<{ type: string; files: number; bytes: number }>
  attachedFiles: number
  bytes: number
  leftOut: number
}

export function countedOf(preview: Pick<KnowledgeSourcePreview, 'files' | 'leftOut'>): Counted {
  const pages = preview.files.filter((f) => !f.attached).reduce((n, f) => n + f.files, 0)
  const attached = new Map<string, { type: string; files: number; bytes: number }>()
  for (const f of preview.files) {
    if (!f.attached) continue
    const type = typeWord(f.contentType)
    const row = attached.get(type) ?? { type, files: 0, bytes: 0 }
    attached.set(type, { type, files: row.files + f.files, bytes: row.bytes + f.bytes })
  }
  const attachedFiles = [...attached.values()].reduce((n, f) => n + f.files, 0)
  return {
    files: pages + attachedFiles,
    pages,
    attached: [...attached.values()].sort((a, b) => b.files - a.files || (a.type < b.type ? -1 : 1)),
    attachedFiles,
    bytes: preview.files.reduce((n, f) => n + f.bytes, 0),
    leftOut: preview.leftOut.reduce((n, f) => n + f.files, 0),
  }
}

/**
 * SRC-11: whether the files of a counted source are copied. A source that is copied already stays as it is; a new one that
 * has more bytes than fit is offered as text and links, until the person chooses.
 */
export function originalsOf(preview: Pick<KnowledgeSourcePreview, 'first' | 'originals' | 'textOnly' | 'limits'>, chosen: KnowledgeOriginals | null): KnowledgeOriginals {
  if (!preview.first || !preview.textOnly) return preview.originals
  return chosen ?? (preview.limits.over === 'bytes' || preview.limits.over === 'storage' ? 'at_source' : 'copied')
}

/** The limit it is over that way: the bytes of files that stay at their source count toward none here. */
export const overAs = (preview: Pick<KnowledgeSourcePreview, 'limits'>, originals: KnowledgeOriginals): KnowledgeSourcePreview['limits']['over'] =>
  originals === 'at_source' && preview.limits.over !== 'files' ? null : preview.limits.over

const OVER: Readonly<Record<NonNullable<KnowledgeSourcePreview['limits']['over']>, string>> = {
  files: 'specs.knowledge.choose.over.files',
  bytes: 'specs.knowledge.choose.over.bytes',
  storage: 'specs.knowledge.choose.over.storage',
}
/** Of a library or a shared drive a person can take a smaller folder, or leave more out. */
const OVER_IN_FOLDERS: typeof OVER = {
  files: 'specs.knowledge.choose.over.filesFolder',
  bytes: 'specs.knowledge.choose.over.bytesFolder',
  storage: 'specs.knowledge.choose.over.storage',
}
/** A list, or the pages of a site, is copied as a whole. */
const OVER_AS_A_WHOLE: typeof OVER = {
  files: 'specs.knowledge.choose.over.filesWhole',
  bytes: 'specs.knowledge.choose.over.bytesWhole',
  storage: 'specs.knowledge.choose.over.storage',
}
/** What a source of a relay has in it is said by the relay's own file. */
const OVER_AT_A_RELAY: typeof OVER = {
  files: 'specs.knowledge.choose.over.filesSource',
  bytes: 'specs.knowledge.choose.over.bytesSource',
  storage: 'specs.knowledge.choose.over.storage',
}
export function overKey(over: NonNullable<KnowledgeSourcePreview['limits']['over']>, choice?: KnowledgeChosen): string {
  if (!choice || !('place' in choice)) return OVER[over]
  return (canLeaveOut(choice.place.kind) ? OVER_IN_FOLDERS : choice.place.kind === 'source' ? OVER_AT_A_RELAY : OVER_AS_A_WHOLE)[over]
}

/** Why the count stopped: the words of a failed sync say what happened, but nothing "was copied before" here. */
const COUNT_ERRORS: Readonly<Record<string, string>> = {
  unauthorized: 'specs.knowledge.choose.failed.unauthorized',
  unavailable: 'specs.knowledge.choose.failed.unavailable',
  throttled: 'specs.knowledge.choose.failed.throttled',
  not_found: 'specs.knowledge.choose.failed.unauthorized',
  place_gone: 'specs.knowledge.choose.failed.unauthorized',
  source_paused: 'specs.knowledge.choose.failed.paused',
  too_many_files: 'specs.knowledge.choose.failed.tooMany',
}
export function countErrorKey(code: string | null, choice?: KnowledgeChosen): string {
  if (code === 'too_many_files' && choice && 'place' in choice) return canLeaveOut(choice.place.kind) ? 'specs.knowledge.choose.failed.tooManyFolder' : choice.place.kind === 'source' ? 'specs.knowledge.choose.failed.tooManySource' : 'specs.knowledge.choose.failed.tooManyWhole'
  return code !== null && Object.hasOwn(COUNT_ERRORS, code) ? COUNT_ERRORS[code]! : 'specs.knowledge.choose.failed.other'
}

/** A failed call of the dialog; `about` when it is about one of its fields. */
export interface ChooseProblem extends SpecsProblem {
  about?: 'space' | 'page' | 'place' | 'leaveOut' | 'address' | 'name'
  /** The count is not what the page shows any more: it is read again. */
  stale?: boolean
}

const isConnectionProblem = (reason: string): boolean => (KNOWLEDGE_CONNECTION_PROBLEMS as readonly string[]).includes(reason)

export function chooseProblem(error: unknown): ChooseProblem {
  const code = codeOf(error)
  const reason = detailString(error, 'reason')
  if (code === 'conflict') {
    if (reason === 'connection_failed') return { key: problemKey(detailString(error, 'problem')) }
    if (reason === 'connection_paused') return { key: 'specs.knowledge.choose.errors.paused' }
    if (reason === 'source_exists') return { key: 'specs.knowledge.choose.errors.exists', values: { source: detailString(error, 'name') ?? '' } }
    if (reason === 'kind_not_supported') return { key: 'specs.knowledge.choose.errors.kind' }
    if (reason === 'readers_not_told') return { key: 'specs.knowledge.readers.errors.notTold' }
    if (reason === 'sync_open') return { key: 'specs.knowledge.choose.errors.syncOpen' }
    if (reason === 'preview_not_ready' || reason === 'preview_failed' || reason === 'count_changed') return { key: 'specs.knowledge.choose.errors.countChanged', stale: true }
  }
  if (code === 'validation_failed') {
    const issues = (error as { details?: unknown }).details
    for (const issue of Array.isArray(issues) ? (issues as Array<{ path?: unknown; reason?: unknown }>) : []) {
      const path = typeof issue?.path === 'string' ? issue.path.replace(/^body\./, '') : ''
      if (/^projects\b/.test(path)) return { key: 'specs.knowledge.sharing.errors.projectGone' }
      if (path.startsWith('filters.leaveOut')) return { key: 'specs.knowledge.choose.errors.folderGone', about: 'leaveOut' }
      if (path === 'address' || path.startsWith('places')) {
        // an address that is one, but the connection does not work: its own words
        const own = typeof issue.reason === 'string' && isConnectionProblem(issue.reason) && issue.reason !== 'place_invalid' && !issue.reason.startsWith('address_')
        return { key: own ? problemKey(issue.reason as string) : 'specs.knowledge.places.form.addressInvalid', about: 'address' }
      }
      if (typeof issue?.reason !== 'string') continue
      if (issue.path === 'choice.place') return { key: 'specs.knowledge.choose.place.noAccess', about: 'place' }
      if (issue.path === 'choice.space') return { key: reasonKey('space', issue.reason), about: 'space' }
      if (issue.path === 'choice.page') return { key: reasonKey('page', issue.reason), about: 'page' }
    }
  }
  if (code === 'name_taken') return { key: 'specs.knowledge.choose.errors.nameTaken', about: 'name' }
  if (code === 'limit_reached') {
    const limit = detailString(error, 'limit')
    if (limit === 'knowledge_sources') return { key: 'specs.knowledge.choose.errors.tooManySources', values: { max: KNOWLEDGE_SOURCES_PER_PLACE } }
    if (limit === 'knowledge_connection_places') return { key: 'specs.knowledge.choose.errors.tooManySites', values: { max: KNOWLEDGE_CONNECTION_LIMITS.places } }
    if (limit === 'knowledge_source_files' || limit === 'knowledge_source_bytes') return { key: 'specs.knowledge.choose.errors.countChanged', stale: true }
  }
  if (code === 'quota_exceeded') return { key: 'specs.knowledge.choose.over.storage', stale: true }
  if (code === 'rate_limited') return { key: 'specs.knowledge.choose.errors.tooOften', values: { count: Math.max(1, Math.ceil(retryAfterOf(error) / 60)) } }
  if (code === 'feature_disabled') return { key: detailString(error, 'flag') === 'specs.knowledge_shared_sources' ? 'specs.knowledge.sharing.errors.disabled' : 'specs.knowledge.choose.errors.disabled' }
  if (code === 'not_found') return { key: 'specs.knowledge.choose.errors.gone', gone: true }
  return sourceProblem(error)
}
