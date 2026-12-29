/** The project timeline's filters and links (SPC-06 step 6), apart from React so they are tested on their own. */
import { DOCUMENT_VERSION_KINDS, type DocumentVersionKind, type DocumentVersionSummary, type ProjectVersionTimelineQuery } from '@nexgile/platform-client'
import { apart } from '../../shell/display'
import { knowledgeNotePath, ownDocPath, SPEC_DOCUMENT_KINDS, specContractPath, specPath } from '../paths'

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
  for (const doc of projectDocs) out.set(doc.id, { id: doc.id, label: doc.title, href: ownDocPath(orgSlug, projectKey, doc), specId: null, ...(doc.kind === 'skill' ? { skill: true } : {}) })
  // KB-3: the knowledge notes, in the editor
  for (const note of notes) out.set(note.id, { id: note.id, label: note.name, href: knowledgeNotePath(orgSlug, note.id), specId: null })
  return out
}
