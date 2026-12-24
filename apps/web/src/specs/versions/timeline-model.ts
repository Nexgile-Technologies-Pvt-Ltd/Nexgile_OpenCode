/** The project timeline's filters and links (SPC-06 step 6), apart from React so they are tested on their own. */
import type { DocumentVersionKind, ProjectVersionTimelineQuery } from '@nexgile/platform-client'
import { designDocPath, featurePath, projectDocPath, skillPath, specContractPath, specPath, SPEC_DOCUMENT_KINDS } from '../paths'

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

/** The filters an address starts with: `?documentId=` from a document's History panel. */
export function filtersOfSearch(search: string): TimelineFilters {
  const documentId = new URLSearchParams(search).get('documentId') ?? ''
  return { ...NO_FILTERS, documentId: /^[0-9a-f-]{36}$/i.test(documentId) ? documentId : '' }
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

/** Where a document of the project itself opens: each kind has a page of its own. */
function projectDocHref(orgSlug: string, projectKey: string, doc: { kind: string; name: string }): string {
  if (doc.kind === 'system_design') return designDocPath(orgSlug, projectKey, doc.name)
  if (doc.kind === 'feature') return featurePath(orgSlug, projectKey, doc.name)
  if (doc.kind === 'skill') return skillPath(orgSlug, projectKey, doc.name)
  return projectDocPath(orgSlug, projectKey, doc.name)
}

/** Every document of the project the timeline can name and link, by id. */
export function timelineDocuments(
  orgSlug: string,
  projectKey: string,
  specs: ReadonlyArray<{ id: string; slug: string; title: string; documents: ReadonlyArray<{ id: string; kind: string; title: string }> }>,
  projectDocs: ReadonlyArray<{ id: string; kind: string; name: string; title: string }>,
  contracts: ReadonlyArray<{ id: string; specId: string; specSlug: string; specTitle: string; name: string }> = [],
): Map<string, TimelineDocument> {
  const out = new Map<string, TimelineDocument>()
  for (const spec of specs)
    for (const doc of spec.documents) {
      const kind = SPEC_DOCUMENT_KINDS.find((k) => k === doc.kind) ?? null
      out.set(doc.id, { id: doc.id, label: `${spec.title} — ${doc.title}`, href: specPath(orgSlug, projectKey, spec.slug, kind), specId: spec.id })
    }
  // DSI-1: the API contracts of the specs, by their file names
  for (const one of contracts) out.set(one.id, { id: one.id, label: `${one.specTitle} — ${one.name}`, href: specContractPath(orgSlug, projectKey, one.specSlug, one.id), specId: one.specId })
  for (const doc of projectDocs) out.set(doc.id, { id: doc.id, label: doc.title, href: projectDocHref(orgSlug, projectKey, doc), specId: null, ...(doc.kind === 'skill' ? { skill: true } : {}) })
  return out
}
