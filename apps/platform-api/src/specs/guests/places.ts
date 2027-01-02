/**
 * Where the documents of a guest stand (QAL-2): under which feature, beside which documents of the same spec, whether somebody has
 * finished them, and which links in one of them lead to another. A guest who was given a part of a project (SGN-7) has dozens of
 * documents, and finds none of them in a flat list.
 *
 * It is asked for documents that the database says are theirs (`guestDocuments`), and says nothing of any other one: not that a feature
 * has a parent that they do not have, and not that a link leads to a document that they may not open. So it reads as the platform.
 */
import { asPlatform, type Db, type OrgTx } from '@nexgile/db'
import { GUEST_LIMITS, type GuestDocumentDetail, type GuestPlace } from '@nexgile/platform-client'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import type { SpecDocKind, SpecType } from '@nexgile/spec-model/types'
import { isStarterText } from '../starter-text.ts'
import { compareNames } from '../../text-search/name-order.ts'

export interface Placed {
  id: string
  title: string
  kind: SpecDocumentKind
  specId: string | null
  specTitle: string | null
  written: boolean
  /** The feature that it stands under, when that is theirs too. */
  underId: string | null
}

interface PlacedRow {
  id: string
  title: string
  kind: SpecDocumentKind
  name: string | null
  projectId: string
  specId: string | null
  specTitle: string | null
  specType: SpecType | null
  parentId: string | null
  position: string | null
  updatedAt: Date
  /** What is known of its text (`document-facts.ts`); null where nothing is, or not of this revision. */
  isWritten: boolean | null
  /** The first text of a list of tasks, which has no such fact. */
  firstText: string | null
}

/** The documents of a spec in the order they are read. */
const READING_ORDER: readonly string[] = ['requirements', 'bugfix', 'design', 'contract', 'tasks']
const readingOrder = (kind: string): number => (READING_ORDER.includes(kind) ? READING_ORDER.indexOf(kind) : READING_ORDER.length)

async function readRows(tx: OrgTx, ids: readonly string[]): Promise<{ rows: PlacedRow[]; changes: Map<string, string[]> }> {
  const wanted = `{${ids.join(',')}}`
  const rows = await tx.named('guests.places')<PlacedRow>`
    select d.id, left(d.title, 800) as title, d.kind, d.name, d.project_id as "projectId", d.spec_id as "specId", left(s.title, 800) as "specTitle", s.type as "specType",
      d.parent_id as "parentId", d.position, d.updated_at as "updatedAt",
      case when d.facts_revision = d.revision then d.is_written end as "isWritten",
      case when d.kind = 'tasks' and d.revision = 1 then left(d.markdown, 65536) end as "firstText"
    from spec_documents d left join specs s on s.org_id = d.org_id and s.id = d.spec_id
    where d.org_id = ${tx.orgId} and d.id = any(${wanted}::uuid[]) and d.deleted_at is null`
  const links = await tx.named('guests.places_features')<{ specId: string; featureId: string }>`
    select l.spec_id as "specId", l.document_id as "featureId" from spec_feature_links l
    where l.org_id = ${tx.orgId} and l.document_id = any(${wanted}::uuid[]) and l.spec_id in (select d.spec_id from spec_documents d where d.org_id = ${tx.orgId} and d.id = any(${wanted}::uuid[]))`
  const changes = new Map<string, string[]>()
  for (const { specId, featureId } of links) changes.set(specId, [...(changes.get(specId) ?? []), featureId])
  return { rows, changes }
}

async function isWritten(tx: OrgTx, row: PlacedRow): Promise<boolean> {
  if (row.isWritten !== null) return row.isWritten
  if (row.firstText === null || row.specTitle === null || row.specType === null) return true
  return !(await isStarterText(tx, row.kind as SpecDocKind, { projectId: row.projectId, title: row.specTitle, type: row.specType, markdown: row.firstText }))
}

/** Of rows with an order key, as the project's tree shows them; by name where two have the same. */
const byPosition = (a: PlacedRow, b: PlacedRow): number => (a.position ?? '') < (b.position ?? '') ? -1 : (a.position ?? '') > (b.position ?? '') ? 1 : compareNames(a.title, b.title) || a.id.localeCompare(b.id)

/**
 * The documents in the order of the project: each feature, the specs that change it, then the features under it; after them what stands
 * under no feature, the newest first. A spec that changes two of the features stands under the first of them, once.
 */
export function placed(rows: readonly PlacedRow[], changes: ReadonlyMap<string, readonly string[]>): Array<{ row: PlacedRow; underId: string | null }> {
  const features = new Map(rows.filter((r) => r.kind === 'feature').map((r) => [r.id, r]))
  const under = new Map<string | null, PlacedRow[]>()
  for (const f of features.values()) {
    const parent = f.parentId !== null && features.has(f.parentId) ? f.parentId : null
    under.set(parent, [...(under.get(parent) ?? []), f])
  }
  const specs = new Map<string, PlacedRow[]>()
  const alone: PlacedRow[] = []
  for (const r of rows) {
    if (r.kind === 'feature') continue
    if (r.specId === null) alone.push(r)
    else specs.set(r.specId, [...(specs.get(r.specId) ?? []), r])
  }
  const out: Array<{ row: PlacedRow; underId: string | null }> = []
  const newest = (group: readonly PlacedRow[]) => Math.max(...group.map((r) => new Date(r.updatedAt).getTime()))
  const specsIn = (order: ReadonlyArray<[string, PlacedRow[]]>, underId: string | null) => {
    for (const [specId, documents] of order) {
      specs.delete(specId)
      for (const row of documents.toSorted((a, b) => readingOrder(a.kind) - readingOrder(b.kind) || compareNames(a.title, b.title))) out.push({ row, underId })
    }
  }
  const walk = (parent: string | null) => {
    for (const row of (under.get(parent) ?? []).toSorted(byPosition)) {
      out.push({ row, underId: parent })
      specsIn([...specs].filter(([specId]) => changes.get(specId)?.includes(row.id)).toSorted(([, a], [, b]) => compareNames(a[0].specTitle, b[0].specTitle)), row.id)
      walk(row.id)
    }
  }
  walk(null)
  const rest: PlacedRow[][] = [...specs.values(), ...alone.map((r) => [r])]
  for (const group of rest.toSorted((a, b) => newest(b) - newest(a) || a[0]!.id.localeCompare(b[0]!.id))) {
    if (group[0]!.specId === null) out.push({ row: group[0]!, underId: null })
    else specsIn([[group[0]!.specId, group]], null)
  }
  return out
}

/** All of them, in the order of the project. */
export async function placesOf(db: Pick<Db, 'withOrg'>, orgId: string, ids: readonly string[]): Promise<Placed[]> {
  if (ids.length === 0) return []
  return asPlatform(() =>
    db.withOrg(
      orgId,
      async (tx) => {
        const { rows, changes } = await readRows(tx, ids)
        const out: Placed[] = []
        for (const { row, underId } of placed(rows, changes)) out.push({ id: row.id, title: row.title, kind: row.kind, specId: row.specId, specTitle: row.specTitle, written: await isWritten(tx, row), underId })
        return out
      },
      { name: 'guests.places' },
    ),
  )
}

const placeJson = (p: Placed): GuestPlace => ({ documentId: p.id, title: p.title, kind: p.kind, specTitle: p.specTitle, written: p.written })

/** What stands around one of them: the features above it, the documents of its spec, and what is right under a feature (a spec once, by its first document). */
export function aroundOf(places: readonly Placed[], documentId: string): GuestDocumentDetail['around'] {
  const of = new Map(places.map((p) => [p.id, p]))
  const own = of.get(documentId)
  if (!own) return { above: [], beside: [], below: [] }
  const above: GuestPlace[] = []
  for (let p = own.underId === null ? undefined : of.get(own.underId); p; p = p.underId === null ? undefined : of.get(p.underId)) above.unshift(placeJson(p))
  const seen = new Set<string>()
  const below = places.filter((p) => p.underId === documentId && !seen.has(p.specId ?? p.id) && seen.add(p.specId ?? p.id))
  return {
    above: above.slice(-GUEST_LIMITS.placesListed),
    beside: own.specId === null ? [] : places.filter((p) => p.specId === own.specId).slice(0, GUEST_LIMITS.placesListed).map(placeJson),
    below: below.slice(0, GUEST_LIMITS.placesListed).map(placeJson),
  }
}

interface AppAddress {
  projectKey: string
  /** A document of a spec, or null for one of the project itself. */
  specSlug: string | null
  /** What it may be; null where the address does not say. */
  kinds: readonly string[] | null
  name: string | null
  /** The document itself, where the address has its id (an API contract of a spec). */
  id: string | null
}

/** The pages of the project's own documents (`apps/web/src/specs/paths.ts`, `ownDocPath`). */
const OWN_PAGES: Readonly<Record<string, readonly string[]>> = { features: ['feature'], design: ['system_design'], product: ['product', 'steering'], skills: ['skill'] }

const CONTRACT_PAGE = 'contract'

/** What the address of a page of the organisation names, wherever the app was served from; null for any page that is no document. */
export function documentOfAddress(href: string, orgSlug: string): AppAddress | null {
  let url: URL
  try {
    url = new URL(href, 'https://app.invalid')
  } catch {
    return null
  }
  let parts: string[]
  try {
    parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent)
  } catch {
    return null
  }
  const [o, slug, specs, projectKey, area, name, kind, id, ...more] = parts
  if (o !== 'o' || slug !== orgSlug || specs !== 'specs' || !projectKey || !area || !name || more.length > 0) return null
  if (area === 's') return kind === CONTRACT_PAGE ? (id ? { projectKey, specSlug: name, kinds: null, name: null, id } : null) : id ? null : { projectKey, specSlug: name, kinds: kind ? [kind] : null, name: null, id: null }
  const own = Object.hasOwn(OWN_PAGES, area) ? OWN_PAGES[area] : undefined
  return own && kind === undefined ? { projectKey, specSlug: null, kinds: own, name, id: null } : null
}

/** Whether a document that is theirs is a one-page summary (PGE-7). What is kept of a summary names pages that a guest may not know of, so only this is said. */
export async function isOnePage(db: Pick<Db, 'withOrg'>, orgId: string, documentId: string): Promise<boolean> {
  const rows = await asPlatform(() =>
    db.withOrg(orgId, (tx) => tx.named('guests.one_page')`select 1 from document_summaries where org_id = ${tx.orgId} and document_id = ${documentId}`, { name: 'guests.one_page' }),
  )
  return rows.length > 0
}

/**
 * The links of a document that lead to another document of the same guest: the ones to a file of the project, which the text's own index
 * knows (`spec_document_links`), and addresses of the app's pages, which somebody copied from the browser. `origins`: where the app is.
 */
export async function linksToOwn(db: Pick<Db, 'withOrg'>, orgId: string, documentId: string, ids: readonly string[], origins: readonly string[]): Promise<GuestDocumentDetail['links']> {
  const theirs = new Set(ids)
  if (theirs.size < 2) return []
  return asPlatform(() =>
    db.withOrg(
      orgId,
      async (tx) => {
        const rows = await tx.named('guests.links')<{ href: string; targetId: string | null; slug: string }>`
          select l.href, l.target_document_id as "targetId", o.slug::text as slug from spec_document_links l join organizations o on o.id = l.org_id
          where l.org_id = ${tx.orgId} and l.document_id = ${documentId} and (l.target_document_id is not null or l.href like '%/o/' || o.slug || '/specs/%') order by l.position limit ${GUEST_LIMITS.linksListed}`
        const out: GuestDocumentDetail['links'] = []
        const pages: Array<{ href: string; address: AppAddress }> = []
        for (const { href, targetId, slug } of rows) {
          if (targetId !== null) {
            if (theirs.has(targetId)) out.push({ href, documentId: targetId })
            continue
          }
          if (/^[a-z][a-z0-9+.-]*:|^\/\//i.test(href) && !origins.some((origin) => href.startsWith(`${origin}/`))) continue
          const address = documentOfAddress(href, slug)
          if (address) pages.push({ href, address })
        }
        if (pages.length === 0) return out
        const documents = await tx.named('guests.links_pages')<{ id: string; key: string; slug: string | null; kind: string; name: string | null }>`
          select d.id, p.key, s.slug, d.kind, d.name from spec_documents d
          join spec_projects p on p.org_id = d.org_id and p.id = d.project_id left join specs s on s.org_id = d.org_id and s.id = d.spec_id
          where d.org_id = ${tx.orgId} and d.id = any(${`{${ids.join(',')}}`}::uuid[])`
        documents.sort((a, b) => readingOrder(a.kind) - readingOrder(b.kind))
        for (const { href, address: a } of pages) {
          const found = documents.find((d) => d.key === a.projectKey && d.slug === a.specSlug && (a.id === null || d.id === a.id) && (a.kinds === null || a.kinds.includes(d.kind)) && (a.name === null || d.name === a.name))
          if (found) out.push({ href, documentId: found.id })
        }
        return out
      },
      { name: 'guests.links' },
    ),
  )
}
