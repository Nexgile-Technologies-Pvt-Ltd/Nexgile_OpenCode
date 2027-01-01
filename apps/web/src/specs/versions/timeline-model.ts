/** The project timeline's filters and links (SPC-06 step 6), apart from React so they are tested on their own. */
import {
  CHANGE_REQUEST_KEY_PATTERN,
  DOCUMENT_VERSION_KINDS,
  type DocumentVersionKind,
  type DocumentVersionSummary,
  OPEN_POINT_KEY_PATTERN,
  type ProjectVersionTimelineQuery,
  SPEC_ACTIVITY_AREAS,
  SPEC_ACTIVITY_PROGRAMS,
  type SpecActivityArea,
  type SpecActivityEntry,
  type SpecActivityQuery,
  TEST_BUG_KEY_PATTERN,
  TEST_CASE_KEY_PATTERN,
} from '@nexgile/platform-client'
import { apart } from '../../shell/display'
import { documentsApart } from '../by-name'
import { type ActivityPlace, type ActivityPlaceAt, thingOfEntry } from '../components/activity-place'
import { changePath, isDocumentKind, knowledgeNotePath, openPointPath, ownDocPath, SPEC_DOCUMENT_KINDS, specContractPath, specPath, testBugPath, testCasePath, workItemPath } from '../paths'
import { withValueChange } from '../value-changes/model'

export interface TimelineFilters {
  specId: string
  documentId: string
  userId: string
  kind: DocumentVersionKind | ''
  /** `YYYY-MM-DD` (a day in the person's time zone) or ''. */
  since: string
  until: string
}

export const NO_FILTERS: TimelineFilters = { specId: '', documentId: '', userId: '', kind: '', since: '', until: '' }

const ID = /^[0-9a-f-]{36}$/i
const DAY = /^\d{4}-\d{2}-\d{2}$/

/** The filters in the address, so that a reload, a link and Back keep them (`?documentId=` comes from a document's History panel). */
export function filtersOfSearch(search: string): TimelineFilters {
  const params = new URLSearchParams(search)
  const read = (name: keyof TimelineFilters, holds: RegExp) => {
    const value = params.get(name) ?? ''
    return holds.test(value) ? value : ''
  }
  const kind = DOCUMENT_VERSION_KINDS.find((k) => k === params.get('kind')) ?? ''
  return { specId: read('specId', ID), documentId: read('documentId', ID), userId: read('userId', ID), kind, since: read('since', DAY), until: read('until', DAY) }
}

/** The address of the filters: `''` without any, else `?…` with those that are set. */
export function searchOfFilters(filters: TimelineFilters): string {
  const params = new URLSearchParams(Object.entries(filters).filter(([, value]) => value !== ''))
  return params.size > 0 ? `?${params}` : ''
}

/** The page **What happened** begins with everything that was done in the project; the versions of its documents are beside it. */
export type HistoryShows = 'all' | 'versions'

/** A filter that only versions have leads to them, as in the link of a document's History tab. */
export function showsOfSearch(search: string): HistoryShows {
  const { specId, documentId, kind } = filtersOfSearch(search)
  return new URLSearchParams(search).get('show') === 'versions' || specId || documentId || kind ? 'versions' : 'all'
}

/** The address of the versions with these filters. */
export function searchOfVersions(filters: TimelineFilters): string {
  return `?show=versions${searchOfFilters(filters).replace('?', '&')}`
}

export interface ActivityFilters extends Pick<TimelineFilters, 'userId' | 'since' | 'until'> {
  /** What an agent, or an automation, did; '' for everyone. */
  by: (typeof SPEC_ACTIVITY_PROGRAMS)[number] | ''
  /** What it is about, by the places of the menu; '' for everything. */
  about: SpecActivityArea | ''
}

/** The words of the areas: those of the menu, so that people find what they changed where they changed it. */
export const AREA_KEYS: Readonly<Record<SpecActivityArea, string>> = {
  requirements: 'specs.menu.place.requirements',
  designs: 'specs.menu.place.designs',
  work: 'specs.menu.place.work',
  tests: 'specs.project.tabs.tests',
  feedback: 'specs.project.tabs.feedback',
  knowledge: 'specs.project.tabs.knowledge',
  agents: 'specs.menu.group.agents',
  quality: 'specs.menu.group.quality',
  planning: 'specs.menu.group.planning',
  old_systems: 'specs.menu.group.oldSystems',
  settings: 'specs.project.tabs.settings',
}

export function activityFiltersOfSearch(search: string): ActivityFilters {
  const { userId, since, until } = filtersOfSearch(search)
  const params = new URLSearchParams(search)
  const by = SPEC_ACTIVITY_PROGRAMS.find((one) => one === params.get('by')) ?? ''
  const about = SPEC_ACTIVITY_AREAS.find((one) => one === params.get('about')) ?? ''
  return { userId: by ? '' : userId, by, about, since, until }
}

export function searchOfActivity(filters: Partial<ActivityFilters>): string {
  const params = new URLSearchParams(Object.entries(filters).filter(([, value]) => value !== ''))
  return params.size > 0 ? `?${params}` : ''
}

/** The entries of the first page that came after the newest one shown (`shown`, the newest first); not `isAll` when there may be more than the page holds. */
export function newerThan<Entry extends { id: string }>({ items, nextCursor }: { items: readonly Entry[]; nextCursor: string | null }, shown: readonly Pick<Entry, 'id'>[]): { entries: readonly Entry[]; isAll: boolean } {
  const known = new Set(shown.map((entry) => entry.id))
  const first = items.findIndex((entry) => known.has(entry.id))
  return first < 0 ? { entries: items, isAll: nextCursor === null } : { entries: items.slice(0, first), isAll: true }
}

export function activityQuery(filters: ActivityFilters, limit: number, cursor?: string | null): SpecActivityQuery {
  const since = filters.since ? dayBoundary(filters.since, false) : null
  const until = filters.until ? dayBoundary(filters.until, true) : null
  return {
    limit,
    ...(cursor ? { cursor } : {}),
    ...(filters.userId ? { userId: filters.userId } : {}),
    ...(filters.by ? { source: filters.by } : {}),
    ...(filters.about ? { area: filters.about } : {}),
    ...(since ? { since } : {}),
    ...(until ? { until } : {}),
  }
}

/** The start of a local day, or the start of the day after it (`until` takes the whole day), as an instant. */
export function dayBoundary(ymd: string, end: boolean): string | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd)
  if (!m) return null
  const at = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + (end ? 1 : 0))
  return Number.isFinite(at.getTime()) ? at.toISOString() : null
}

/** The timeline query of the filters (empty ones left out). */
export function timelineQuery(filters: TimelineFilters, limit: number, cursor?: string | null): ProjectVersionTimelineQuery {
  const since = filters.since ? dayBoundary(filters.since, false) : null
  const until = filters.until ? dayBoundary(filters.until, true) : null
  return {
    limit,
    ...(cursor ? { cursor } : {}),
    ...(filters.specId ? { specId: filters.specId } : {}),
    ...(filters.documentId ? { documentId: filters.documentId } : {}),
    ...(filters.userId ? { userId: filters.userId } : {}),
    ...(filters.kind ? { kind: filters.kind } : {}),
    ...(since ? { since } : {}),
    ...(until ? { until } : {}),
  }
}

export interface TimelineDocument {
  id: string
  /** "Checkout — Requirements" or the project document's title. */
  label: string
  href: string
  specId: string | null
  /** A skill of the project: the filter lists these apart, because a project starts with about fifty. */
  skill?: true
}

/** What the page asks for to name the documents that belong to no spec: the list without a kind leaves the last three out. */
export const PROJECT_DOC_QUERIES = [{}, { kind: 'system_design' }, { kind: 'feature', retired: 'include' }, { kind: 'skill' }] as const

/** The knowledge notes among the versions that `known` does not name: their names are read one by one, since the lists above leave notes out. */
export function notesToName(versions: readonly Pick<DocumentVersionSummary, 'documentId' | 'documentKind'>[], known: ReadonlyMap<string, unknown>): string[] {
  return [...new Set(versions.filter((v) => v.documentKind === 'knowledge' && !known.has(v.documentId)).map((v) => v.documentId))]
}

/** Every document of the project the timeline can name and link, by id. */
export function timelineDocuments(
  orgSlug: string,
  projectKey: string,
  specs: ReadonlyArray<{ id: string; slug: string; title: string; documents: ReadonlyArray<{ id: string; kind: string; title: string }> }>,
  projectDocs: ReadonlyArray<{ id: string; kind: string; name: string; title: string }>,
  contracts: ReadonlyArray<{ id: string; specId: string; specSlug: string; specTitle: string; name: string }> = [],
  notes: ReadonlyArray<{ id: string; name: string }> = [],
): Map<string, TimelineDocument> {
  const out = new Map<string, TimelineDocument>()
  for (const spec of specs)
    for (const doc of spec.documents) {
      const kind = SPEC_DOCUMENT_KINDS.find((k) => k === doc.kind) ?? null
      out.set(doc.id, { id: doc.id, label: `${apart(spec.title)} — ${apart(doc.title)}`, href: specPath(orgSlug, projectKey, spec.slug, kind), specId: spec.id })
    }
  // DSI-1: the API contracts of the specs, by their file names
  for (const one of contracts) out.set(one.id, { id: one.id, label: `${apart(one.specTitle)} — ${apart(one.name)}`, href: specContractPath(orgSlug, projectKey, one.specSlug, one.id), specId: one.specId })
  const titles = documentsApart(projectDocs)
  for (const doc of projectDocs) out.set(doc.id, { id: doc.id, label: titles.get(doc.id)!, href: ownDocPath(orgSlug, projectKey, doc), specId: null, ...(doc.kind === 'skill' ? { skill: true } : {}) })
  // KB-3: the knowledge notes, in the editor
  for (const note of notes) out.set(note.id, { id: note.id, label: note.name, href: knowledgeNotePath(orgSlug, note.id), specId: null })
  return out
}

const numberOf = (key: string) => Number(key.slice(key.lastIndexOf('-') + 1))
/** Where an entry names something by its key, the page of that key, and what an entry about the thing itself is of. */
const KEYED: ReadonlyArray<[field: string, pattern: RegExp, path: (orgSlug: string, projectKey: string, key: string) => string, objectType: string]> = [
  ['item', /^[A-Z][A-Z0-9]{1,5}-[1-9][0-9]{0,8}$/, workItemPath, 'work_item'],
  ['bug', TEST_BUG_KEY_PATTERN, (org, project, key) => testBugPath(org, project, numberOf(key)), 'test_bug'],
  ['case', TEST_CASE_KEY_PATTERN, (org, project, key) => testCasePath(org, project, numberOf(key)), 'test_case'],
  ['request', CHANGE_REQUEST_KEY_PATTERN, (org, project, key) => changePath(org, project, numberOf(key)), 'change_request'],
  ['point', OPEN_POINT_KEY_PATTERN, (org, project, key) => openPointPath(org, project, numberOf(key)), 'open_point'],
]

/**
 * What a line of **What happened** is about, and its page: the document or the spec that the page knows, else what the platform names (a release, a
 * file, a test run, also one that is deleted: it has its name and no page), else a work item, a bug, a test case, a change or a point by its key.
 */
export function placeOfEntry(
  entry: SpecActivityEntry,
  at: ActivityPlaceAt & { specs: ReadonlyArray<{ id: string; slug: string; title: string }>; documents: ReadonlyMap<string, TimelineDocument> },
): ActivityPlace | null {
  const { orgSlug, projectKey } = at
  // its sentence has the name already
  if (entry.verb === 'specs.spec.deleted') return null
  const isText = entry.objectType === 'spec' || entry.objectType === 'spec_document'
  // a ticket made of a work item is of a tracker, and people look for the work item
  const isOfItem = entry.objectType === 'tracker_project' && typeof entry.data.item === 'string'
  if (entry.about && (entry.about.isGone || !isText) && !isOfItem) return thingOfEntry(entry, at)
  // what was deleted has no page any more
  if (entry.verb.endsWith('.deleted')) return null
  for (const [field, pattern, path, objectType] of KEYED) {
    const key = entry.data[field]
    if (typeof key !== 'string' || !pattern.test(key)) continue
    if (entry.objectType !== objectType) return { label: key, href: path(orgSlug, projectKey, key) }
    // the platform names what is there: a thing without its name was deleted before the lines kept names, and its page is gone. The sentence
    // about a work item says its key already
    return objectType === 'work_item' ? null : { label: key, href: null }
  }
  const document = entry.documentId === undefined ? undefined : at.documents.get(entry.documentId)
  // the page with the list of the places: for 90 days it can be taken back there
  if (document) return { label: document.label, href: entry.objectType === 'value_change' ? `${document.href}${withValueChange('', entry.objectId)}` : document.href }
  const specId = entry.specId ?? (entry.objectType === 'spec' ? entry.objectId : null)
  const spec = at.specs.find((one) => one.id === specId)
  const phase = typeof entry.data.phase === 'string' && isDocumentKind(entry.data.phase) ? entry.data.phase : null
  return spec ? { label: spec.title, href: specPath(orgSlug, projectKey, spec.slug, phase) } : thingOfEntry(entry, at)
}
