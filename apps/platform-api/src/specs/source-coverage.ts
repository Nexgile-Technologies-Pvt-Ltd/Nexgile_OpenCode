/**
 * TRC-7: the requirements that nobody named a source for, and how many of a project's requirements have one.
 *
 * What is counted is said by `@nexgile/spec-model/source-coverage`: every requirement of the live specs' requirements
 * documents, and a source on the requirement itself or on any place inside it. The project's home, the list, the checks,
 * the approval and the agent read it here, so their numbers are the same; the web app's Checks tab asks the same function
 * with the text on the screen.
 *
 * Nothing is stored. A document's requirements are read from its Markdown once per revision and process (`PLACES`), and
 * only the places that have a source are asked of the database each time.
 *
 * A project that wants a source for every requirement says so in its writing standard (`sourceRequired`, templates.ts).
 * Until it does, only the number and the list are there: no check, no approval and no agent names a requirement.
 * The kill switch is `specs.source_coverage`, with `specs.requirement_sources`.
 */
import type { OrgTx } from '@nexgile/db'
import { type RequirementsWithoutSource, type SourceCounts, type SPECS_SOURCES_ROUTES } from '@nexgile/platform-client'
import { SPECS_MCP_LIMITS, type WithoutSourceNote } from '@nexgile/platform-client/mcp-tools'
import { requirementPlacesOf, withoutSource, type RequirementPlaces } from '@nexgile/spec-model/source-coverage'
import { orgScope } from '../authz/authorize.ts'
import type { Handlers } from '../http/bind-routes.ts'
import type { AppDeps } from '../http/deps.ts'
import { ApiError } from '../http/errors.ts'
import { actorOf, projectResource, READS, traceProject } from './http.ts'
import { projectWritingStandard } from './templates.ts'

export const SOURCE_COVERAGE_FLAG = 'specs.source_coverage'

export const coverageOn = (flags: AppDeps['flags'], orgId: string, userId?: string): boolean => {
  const at = { orgId, ...(userId ? { userId } : {}) }
  return flags.isEnabled(SOURCE_COVERAGE_FLAG, at) && flags.isEnabled('specs.requirement_sources', at)
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
function uuidArray(ids: readonly string[]): string {
  for (const id of ids) if (!UUID.test(id)) throw new TypeError('source_coverage: not an id')
  return `{${ids.join(',')}}`
}

// ── the requirements of a document ──────────────────────────────────────────

/** The requirements of the documents read last, by document, for the revision they were read at. */
const PLACES = new Map<string, { revision: number; requirements: readonly RequirementPlaces[] }>()
/** Requirements kept at most: about 40 MB of titles and ids at their longest, a tenth of it as people write them. */
const KEPT_REQUIREMENTS = 50_000
let kept = 0
/** Documents read in one statement, and the time after which others get their turn between two texts. */
const TEXTS_AT_ONCE = 50
const TURN_MS = 10

function keep(documentId: string, revision: number, requirements: readonly RequirementPlaces[]): void {
  forget(documentId)
  PLACES.set(documentId, { revision, requirements })
  kept += requirements.length + 1
  for (const id of PLACES.keys()) {
    if (kept <= KEPT_REQUIREMENTS) break
    forget(id)
  }
}

function forget(documentId: string): void {
  const had = PLACES.get(documentId)
  if (!had) return
  PLACES.delete(documentId)
  kept -= had.requirements.length + 1
}

/** Forgets what was read (tests). */
export function forgetRequirementPlaces(): void {
  PLACES.clear()
  kept = 0
}

/** The requirements of these requirements documents, by document; one that was deleted meanwhile has none. */
export async function requirementsOf(tx: OrgTx, documents: ReadonlyArray<{ id: string; revision: number }>): Promise<Map<string, readonly RequirementPlaces[]>> {
  const out = new Map<string, readonly RequirementPlaces[]>()
  const unread: string[] = []
  for (const { id, revision } of documents) {
    const known = PLACES.get(id)
    if (known?.revision !== revision) unread.push(id)
    else {
      // the one asked for last is forgotten last
      PLACES.delete(id)
      PLACES.set(id, known)
      out.set(id, known.requirements)
    }
  }
  for (let at = 0; at < unread.length; at += TEXTS_AT_ONCE) {
    const texts = await tx.named('specs.source_coverage.texts')<{ id: string; revision: number; markdown: string }>`
      select id, revision::float8 as revision, markdown from spec_documents where org_id = ${tx.orgId} and id = any(${uuidArray(unread.slice(at, at + TEXTS_AT_ONCE))}::uuid[]) and deleted_at is null`
    let since = performance.now()
    for (const { id, revision, markdown } of texts) {
      if (performance.now() - since > TURN_MS) {
        await Bun.sleep(0)
        since = performance.now()
      }
      const requirements = requirementPlacesOf(markdown)
      keep(id, revision, requirements)
      out.set(id, requirements)
    }
  }
  return out
}

// ── the places that have a source ───────────────────────────────────────────

/** The places of these documents that have a source that counts, as the Sources tab counts them (`isSource`). */
export async function sourcedPlaces(tx: OrgTx, documentIds: readonly string[]): Promise<Map<string, ReadonlySet<string>>> {
  if (documentIds.length === 0) return new Map()
  const rows = await tx.named('specs.source_coverage.places')<{ documentId: string; places: string[] }>`
    select document_id as "documentId", array_agg(distinct anchor) as places from requirement_sources
    where org_id = ${tx.orgId} and document_id = any(${uuidArray(documentIds)}::uuid[]) and activated_at is not null and removed_at is null and anchor_gone_at is null and kind <> 'conclusion'
    group by document_id`
  return new Map(rows.map((r) => [r.documentId, new Set(r.places)]))
}

// ── the numbers ─────────────────────────────────────────────────────────────

export interface CoveredDocument {
  id: string
  revision: number
  specId: string
  specSlug: string
  specTitle: string
  approved: boolean
}

export interface DocumentCoverage {
  document: CoveredDocument
  counts: SourceCounts
  missing: RequirementPlaces[]
}

/** The requirements documents of the project's live specs (of one spec, or one document), the newest spec first, each with what it lacks. */
export async function sourceCoverage(tx: OrgTx, of: { projectId: string; documentId?: string | null; specId?: string | null }): Promise<DocumentCoverage[]> {
  const documents = await tx.named('specs.source_coverage.documents')<CoveredDocument>`
    select d.id, d.revision::float8 as revision, s.id as "specId", s.slug as "specSlug", left(s.title, 500) as "specTitle", d.lock = 'approved' as approved
    from spec_documents d join specs s on s.org_id = d.org_id and s.id = d.spec_id and s.deleted_at is null
    where d.org_id = ${tx.orgId} and d.project_id = ${of.projectId} and d.kind = 'requirements' and d.deleted_at is null
      and (${of.documentId ?? null}::uuid is null or d.id = ${of.documentId ?? null}::uuid) and (${of.specId ?? null}::uuid is null or s.id = ${of.specId ?? null}::uuid)
    order by s.created_at desc, s.id desc`
  const requirements = await requirementsOf(tx, documents)
  const sourced = await sourcedPlaces(tx, documents.map((d) => d.id))
  const none: ReadonlySet<string> = new Set()
  return documents.map((document) => {
    const all = requirements.get(document.id) ?? []
    const missing = withoutSource(all, sourced.get(document.id) ?? none)
    return { document, counts: { requirements: all.length, withSource: all.length - missing.length }, missing }
  })
}

const sum = (list: readonly DocumentCoverage[]): SourceCounts => list.reduce((n, { counts }) => ({ requirements: n.requirements + counts.requirements, withSource: n.withSource + counts.withSource }), { requirements: 0, withSource: 0 })

/** "184 of 210 requirements have a source", for the project's home; null while the project has no requirement. */
export async function sourceCounts(tx: OrgTx, projectId: string): Promise<SourceCounts | null> {
  const counts = sum(await sourceCoverage(tx, { projectId }))
  return counts.requirements > 0 ? counts : null
}

/** How many requirements of a spec have no source, where its project wants one for each; 0 where it does not ask. */
export async function missingInSpec(tx: OrgTx, spec: { id: string; projectId: string }): Promise<number> {
  if (!(await projectWritingStandard(tx, spec.projectId)).sourceRequired) return 0
  return (await sourceCoverage(tx, { projectId: spec.projectId, specId: spec.id })).reduce((n, c) => n + c.missing.length, 0)
}

// ── what the agent is told ──────────────────────────────────────────────────

/** For `read_spec_document`: the requirements of a requirements document without a source, where the project wants one for each. */
export async function withoutSourceNote(tx: OrgTx, document: { id: string; kind: string; projectId: string }): Promise<WithoutSourceNote | null> {
  if (document.kind !== 'requirements' || !(await projectWritingStandard(tx, document.projectId)).sourceRequired) return null
  const [coverage] = await sourceCoverage(tx, { projectId: document.projectId, documentId: document.id })
  if (!coverage || coverage.missing.length === 0) return null
  return { requirements: coverage.missing.slice(0, SPECS_MCP_LIMITS.withoutSource).map((r) => r.id), total: coverage.missing.length, of: coverage.counts.requirements }
}

/** The note in words, after the document's text. */
export function withoutSourceText({ requirements, total, of }: WithoutSourceNote): string {
  const more = total > requirements.length ? ` and ${total - requirements.length} more` : ''
  return `_Without a source, not part of the document: this project wants a source for every requirement, and nobody has said where ${total} of these ${of} come from: ${requirements.join(', ')}${more}. A review names them; do not make up a source._`
}

// ── the list ────────────────────────────────────────────────────────────────

/** Where a page ends: the spec's place in the order of the list, and the line of its last requirement. */
interface After {
  documentId: string
  line: number
}
const encode = (after: After) => Buffer.from(JSON.stringify([after.documentId, after.line]), 'utf8').toString('base64url')
function decode(cursor: string | undefined): After | null {
  if (cursor === undefined) return null
  try {
    const [documentId, line] = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as unknown[]
    if (typeof documentId === 'string' && UUID.test(documentId) && typeof line === 'number' && Number.isInteger(line) && line >= 0) return { documentId, line }
  } catch {
    // answered below
  }
  throw new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is not a cursor of this list' }] })
}

export async function requirementsWithoutSource(tx: OrgTx, input: { projectId: string; document?: string | undefined; limit: number; cursor?: string | undefined }): Promise<RequirementsWithoutSource> {
  const after = decode(input.cursor)
  const all = await sourceCoverage(tx, { projectId: input.projectId, documentId: input.document ?? null })
  const start = after ? all.findIndex((c) => c.document.id === after.documentId) : 0
  // the spec the last page ended in was deleted meanwhile: the list begins again
  const from = Math.max(0, start)
  const left = all.slice(from).flatMap((c, i) => c.missing.filter((r) => i > 0 || !after || start < 0 || r.line > after.line).map((r) => ({ coverage: c, requirement: r })))
  const page = left.slice(0, input.limit)
  const last = page.at(-1)
  return {
    counts: sum(all),
    required: (await projectWritingStandard(tx, input.projectId)).sourceRequired === true,
    documents: [...new Set(page.map((p) => p.coverage))].map(({ document: { revision: _revision, ...document }, counts }) => ({ ...document, counts })),
    items: page.map(({ coverage, requirement }) => ({ documentId: coverage.document.id, anchor: requirement.id, title: requirement.title })),
    nextCursor: last && left.length > page.length ? encode({ documentId: last.coverage.document.id, line: last.requirement.line }) : null,
  }
}

export function sourceCoverageHandlers(deps: AppDeps): Handlers<Pick<typeof SPECS_SOURCES_ROUTES, 'specs.sources.without'>> {
  return {
    'specs.sources.without': {
      authz: { action: 'specs.project.view', orgFrom: 'params.orgId', resource: projectResource },
      rateLimit: READS,
      audit: null,
      async handle(ctx, { params, query }) {
        traceProject(ctx, params.projectId)
        if (!coverageOn(deps.flags, params.orgId, actorOf(ctx).userId)) throw new ApiError('feature_disabled', undefined, { details: { flag: SOURCE_COVERAGE_FLAG } })
        return requirementsWithoutSource(orgScope(ctx).tx, { projectId: params.projectId, document: query.document, limit: query.limit, cursor: query.cursor })
      },
    },
  }
}

