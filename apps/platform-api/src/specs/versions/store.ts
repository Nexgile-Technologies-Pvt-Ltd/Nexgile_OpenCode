/**
 * Versions of spec documents (SPC-06): reading a document's history and a project's timeline, naming the current state
 * and naming or renaming a version. Every version row is written by SPC-02's `writeDocumentVersion`; this file never
 * inserts one itself.
 *
 * - A version resolves to its document's project (`spec_document_version`, the role check of SPC-01 step 3); one of a
 *   deleted document or spec is not found.
 * - Names: 1 to 100 characters, unique among the document's versions (409 `name_taken`), checked under the document's
 *   row lock so two requests cannot both take a name. The `Before restore` versions a restore writes (M2) may repeat.
 * - 30 names or renames a minute per person (429 `rate_limited` with `Retry-After`).
 * - Activity and audit: `specs.version.named|renamed|unnamed` with ids, kind and the name's length, never the name or
 *   the text.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { VERSION_LIMITS, type DocumentVersion, type DocumentVersionKind, type DocumentVersionSummary, type ListDocumentVersionsQuery, type ProjectVersionTimelineQuery } from '@nexgile/platform-client'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { fileTitle } from '@nexgile/spec-model/spec-names'
import { defaultResourceGrants, type ResourceGrantRegistry, type ResourceRef } from '../../authz/authorize.ts'
import { ApiError } from '../../http/errors.ts'
import { isMoment, momentOf } from '../../http/moments.ts'
import type { RateLimitStore } from '../../http/middleware/rate-limit.ts'
import type { Logger } from '../../observability/logger.ts'
import type { Counter, Histogram } from '../../observability/metrics.ts'
import { recordSpecsEvent, type SpecsEventContext } from '../activity.ts'
import { specsResolver } from '../authz.ts'
import { runMaterializedHandlers } from '../collab/materialize.ts'
import { writeDocumentVersion } from '../collab/versions.ts'
import { TAKEN_WITH } from '../page-takes/store.ts'
import { savedDocumentName, type NamedDocument } from '../saved-names.ts'
import type { SpecsChangeActor } from '../store.ts'
import { refuseOverwriting } from '../../http/meanwhile.ts'

/** As the schema counts them: an emoji is one. */
const charsOf = (name: string) => Array.from(name).length

/** What one person may do in a minute (step 7): name or rename, compare, restore. */
export const VERSION_RATES = {
  name: { limit: VERSION_LIMITS.namesPerMinute, windowSeconds: 60 },
  compare: { limit: VERSION_LIMITS.comparesPerMinute, windowSeconds: 60 },
  restore: { limit: VERSION_LIMITS.restoresPerMinute, windowSeconds: 60 },
} as const

/** What the version functions need: the database, the audit sink, the clock, the limits and the routes' rate-limit store. */
export interface VersionsEnv {
  db: Db
  events: SpecsEventContext
  now: () => number
  logger: Logger
  /** SPECS_MAX_DOCUMENT_BYTES (a version materializes the document first). */
  maxDocumentBytes: number
  metrics: { written: Pick<Counter, 'inc'>; restores?: Pick<Counter, 'inc'>; compareSeconds?: Pick<Histogram, 'observe'> }
  /** For `VERSION_RATES`; without one nobody is limited by them. */
  rateLimits?: Pick<RateLimitStore, 'hit'>
}

// ── resolver ────────────────────────────────────────────────────────────────

/** `spec_document_version` → its document's project; null for another organisation's or a deleted document's. A share of the document counts (EDT-7). */
export function registerVersionResolver(registry: ResourceGrantRegistry = defaultResourceGrants): void {
  if (registry.get('spec_document_version')) return
  registry.register(
    specsResolver('spec_document_version', async (tx, id) => {
      const rows = await tx.named('specs.authz.version')<{ projectId: string; documentId: string; deleted: boolean }>`
        select v.project_id as "projectId", v.document_id as "documentId", (d.deleted_at is not null or s.deleted_at is not null) as deleted
        from spec_document_versions v join spec_documents d on d.id = v.document_id and d.org_id = v.org_id left join specs s on s.id = d.spec_id
        where v.id = ${id} and v.org_id = ${tx.orgId}`
      const row = rows[0]
      return row && !row.deleted ? { projectId: row.projectId, sharedDocumentId: row.documentId } : null
    }),
  )
}

export const versionResource = (i: { params: { orgId: string; versionId: string } }): ResourceRef => ({ type: 'spec_document_version', id: i.params.versionId, orgId: i.params.orgId })

// ── rows ────────────────────────────────────────────────────────────────────

interface VersionRow {
  id: string
  projectId: string
  specId: string | null
  documentId: string
  documentKind: SpecDocumentKind
  kind: DocumentVersionKind
  name: string | null
  revision: string | null
  sizeBytes: number
  createdAt: Date
  createdBy: string | null
  createdByName: string | null
  namedBy: string | null
  namedAt: Date | null
  authors: Array<{ id: string; name: string | null }> | null
  sources: string[] | null
  agentChats: string[] | null
  restoredFromVersionId: string | null
  /** LRN-5: the proposal of **Improve our skills** that made this version of a skill, or that was taken back with it. */
  skillProposalId: string | null
  /** BIG-3: what the same press took over with this page. */
  takenWith: { others: number; names: string[] } | null
}

interface VersionTextRow extends VersionRow {
  markdown: string
  markdownSha256: string
}

/**
 * The columns of a version. `viewer`: the person reading, whose own agent chats among the version's are named
 * (`agentChats`, AGT-2.4: a chat is its person's alone, and a deleted chat is named to nobody); none without one.
 */
const COLUMNS = (tx: OrgTx, viewer: string | null = null) => tx.fragment`
  v.id, v.project_id as "projectId", d.spec_id as "specId", v.document_id as "documentId", d.kind as "documentKind", v.kind, v.name,
  v.revision::text as revision, coalesce(v.size_bytes, octet_length(v.markdown)) as "sizeBytes", v.created_at as "createdAt",
  v.created_by as "createdBy", uc.display_name as "createdByName", v.named_by as "namedBy", v.named_at as "namedAt",
  (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'name', ua.display_name) order by a.ord), '[]'::jsonb)
     from unnest(v.authors) with ordinality a(id, ord) left join users ua on ua.id = a.id) as authors,
  v.sources,
  case when ${viewer}::uuid is null or cardinality(v.agent_chats) = 0 then '{}'::uuid[] else array(
    select c.id from spec_agent_chats c
    where c.org_id = v.org_id and c.id = any(v.agent_chats) and c.user_id = ${viewer}::uuid and c.deleted_at is null order by c.id
  ) end as "agentChats",
  v.restored_from_version_id as "restoredFromVersionId",
  case when d.kind = 'skill' then (select p.id from skill_proposals p where p.org_id = v.org_id and (p.version_id in (v.id, v.restored_from_version_id) or p.before_version_id = v.restored_from_version_id) limit 1) end as "skillProposalId",
  ${TAKEN_WITH(tx)} as "takenWith"`

const FROM = (tx: OrgTx) => tx.fragment`
  spec_document_versions v join spec_documents d on d.id = v.document_id and d.org_id = v.org_id left join users uc on uc.id = v.created_by`

const iso = (d: Date | null) => (d ? d.toISOString() : null)

export function versionJson(r: VersionRow): DocumentVersionSummary {
  return {
    id: r.id,
    projectId: r.projectId,
    specId: r.specId,
    documentId: r.documentId,
    documentKind: r.documentKind,
    kind: r.kind,
    name: r.name,
    revision: r.revision === null ? null : Number(r.revision),
    sizeBytes: Number(r.sizeBytes),
    createdAt: r.createdAt.toISOString(),
    createdBy: r.createdBy,
    createdByName: r.createdByName,
    namedBy: r.namedBy,
    namedAt: iso(r.namedAt),
    authors: (r.authors ?? []).map((a) => ({ id: a.id, name: a.name ?? null })),
    sources: r.sources ?? [],
    agentChats: r.agentChats ?? [],
    restoredFromVersionId: r.restoredFromVersionId,
    ...(r.skillProposalId ? { skillProposalId: r.skillProposalId } : {}),
    ...(r.takenWith ? { takenWith: r.takenWith } : {}),
  }
}

function versionTextJson(r: VersionTextRow): DocumentVersion {
  return { ...versionJson(r), markdown: r.markdown, markdownSha256: r.markdownSha256 }
}

/** One version (no text), or null when the organisation has none of that id. */
export async function readVersion(tx: OrgTx, versionId: string, viewer: string | null = null): Promise<DocumentVersionSummary | null> {
  const rows = await tx.named('specs.versions.read')<VersionRow>`select ${COLUMNS(tx, viewer)} from ${FROM(tx)} where v.id = ${versionId} and v.org_id = ${tx.orgId}`
  return rows[0] ? versionJson(rows[0]) : null
}

/** One version with its Markdown, or null. */
export async function readVersionText(tx: OrgTx, versionId: string, viewer: string | null = null): Promise<DocumentVersion | null> {
  const rows = await tx.named('specs.versions.read_text')<VersionTextRow>`
    select ${COLUMNS(tx, viewer)}, v.markdown, v.markdown_sha256 as "markdownSha256" from ${FROM(tx)} where v.id = ${versionId} and v.org_id = ${tx.orgId}`
  return rows[0] ? versionTextJson(rows[0]) : null
}

// ── pages ───────────────────────────────────────────────────────────────────

const badCursor = () => new ApiError('validation_failed', undefined, { details: [{ path: 'query.cursor', message: 'is not a cursor of this list' }] })

export function encodeVersionCursor(v: { moment: string; id: string }): string {
  return Buffer.from(`v.${v.moment}.${v.id}`, 'utf8').toString('base64url')
}

export function decodeVersionCursor(cursor: string | undefined): { at: string; id: string } | null {
  if (cursor === undefined) return null
  const text = /^[A-Za-z0-9_-]{1,200}$/.test(cursor) ? Buffer.from(cursor, 'base64url').toString('utf8') : ''
  const m = /^v\.(.+Z)\.([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/.exec(text)
  if (!m || !isMoment(m[1])) throw badCursor()
  return { at: m[1], id: m[2] as string }
}

type ListQuery = Omit<ListDocumentVersionsQuery, 'limit'> & { limit: number }

function page(rows: Array<VersionRow & { moment: string }>, limit: number): { items: DocumentVersionSummary[]; nextCursor: string | null } {
  const shown = rows.slice(0, limit)
  const last = shown[shown.length - 1]
  return { items: shown.map(versionJson), nextCursor: rows.length > limit && last ? encodeVersionCursor(last) : null }
}

/** A document's versions, newest first. */
export async function listVersions(tx: OrgTx, documentId: string, query: ListQuery, viewer: string | null = null): Promise<{ items: DocumentVersionSummary[]; nextCursor: string | null }> {
  const after = decodeVersionCursor(query.cursor)
  const named = query.named === undefined ? null : query.named === 'true'
  const rows = await tx.named('specs.versions.list')<VersionRow & { moment: string }>`
    select ${COLUMNS(tx, viewer)}, ${momentOf(tx, tx.fragment`v.created_at`)} as moment from ${FROM(tx)}
    where v.org_id = ${tx.orgId} and v.document_id = ${documentId}
      and (${query.kind ?? null}::text is null or v.kind = ${query.kind ?? null})
      and (${named}::boolean is null or (v.name is not null) = ${named}::boolean)
      and (${after?.at ?? null}::timestamptz is null or (v.created_at, v.id) < (${after?.at ?? null}::timestamptz, ${after?.id ?? null}::uuid))
    order by v.created_at desc, v.id desc
    limit ${query.limit + 1}`
  return page(rows, query.limit)
}

type TimelineQuery = Omit<ProjectVersionTimelineQuery, 'limit'> & { limit: number }

/** A project's versions, newest first: documents that are not deleted, of specs that are not deleted. */
export async function projectTimeline(tx: OrgTx, projectId: string, query: TimelineQuery, viewer: string | null = null): Promise<{ items: DocumentVersionSummary[]; nextCursor: string | null }> {
  const after = decodeVersionCursor(query.cursor)
  const user = query.userId ?? null
  const rows = await tx.named('specs.versions.timeline')<VersionRow & { moment: string }>`
    select ${COLUMNS(tx, viewer)}, ${momentOf(tx, tx.fragment`v.created_at`)} as moment from ${FROM(tx)} left join specs s on s.id = d.spec_id
    where v.org_id = ${tx.orgId} and v.project_id = ${projectId}
      and d.deleted_at is null and s.deleted_at is null
      and (${query.specId ?? null}::uuid is null or d.spec_id = ${query.specId ?? null}::uuid)
      and (${query.documentId ?? null}::uuid is null or v.document_id = ${query.documentId ?? null}::uuid)
      and (${user}::uuid is null or v.created_by = ${user}::uuid or v.authors @> array[${user}::uuid])
      and (${query.kind ?? null}::text is null or v.kind = ${query.kind ?? null})
      and (${query.since ?? null}::timestamptz is null or v.created_at >= ${query.since ?? null}::timestamptz)
      and (${query.until ?? null}::timestamptz is null or v.created_at < ${query.until ?? null}::timestamptz)
      and (${after?.at ?? null}::timestamptz is null or (v.created_at, v.id) < (${after?.at ?? null}::timestamptz, ${after?.id ?? null}::uuid))
    order by v.created_at desc, v.id desc
    limit ${query.limit + 1}`
  return page(rows, query.limit)
}

// ── names ───────────────────────────────────────────────────────────────────

/** 429 `rate_limited` past the person's `VERSION_RATES[what]`. */
export async function checkVersionRate(env: Pick<VersionsEnv, 'rateLimits' | 'now'>, userId: string, what: keyof typeof VERSION_RATES): Promise<void> {
  if (!env.rateLimits) return
  const rate = VERSION_RATES[what]
  const hit = await env.rateLimits.hit(`specs.versions.${what}:user:${userId}`, rate.limit, rate.windowSeconds)
  if (hit.allowed) return
  const seconds = Math.max(1, Math.ceil((hit.resetAt - env.now()) / 1000))
  throw new ApiError('rate_limited', undefined, { headers: { 'Retry-After': String(seconds) }, details: { retryAfterSeconds: seconds } })
}

/** The document's row, locked (`for no key update`): names of one document are given one at a time. Null when it is gone. */
async function lockDocument(tx: OrgTx, documentId: string): Promise<{ projectId: string; specId: string | null } | null> {
  const rows = await tx.named('specs.versions.document_lock')<{ projectId: string; specId: string | null; deleted: boolean }>`
    select project_id as "projectId", spec_id as "specId", deleted_at is not null as deleted from spec_documents where id = ${documentId} and org_id = ${tx.orgId} for no key update`
  const row = rows[0]
  return row && !row.deleted ? { projectId: row.projectId, specId: row.specId } : null
}

/** 409 `name_taken` when another version of the document has this name. */
async function checkNameFree(tx: OrgTx, documentId: string, name: string, exceptVersionId: string | null): Promise<void> {
  const rows = await tx.named('specs.versions.name_taken')<{ id: string }>`
    select id from spec_document_versions
    where org_id = ${tx.orgId} and document_id = ${documentId} and name = ${name} and (${exceptVersionId}::uuid is null or id <> ${exceptVersionId}::uuid)
    limit 1`
  if (rows[0]) throw new ApiError('name_taken', 'Another version of this document has this name.', { details: { name } })
}

/**
 * Names the document's current state: a `named` version written by `writeDocumentVersion` (which materializes the
 * document first). Handlers of a new revision run after the commit.
 */
export async function nameCurrentVersion(env: VersionsEnv, actor: SpecsChangeActor, orgId: string, documentId: string, name: string): Promise<DocumentVersionSummary> {
  await checkVersionRate(env, actor.userId, 'name')
  const { version, materialized } = await env.db.withOrg(
    orgId,
    async (tx) => {
      const doc = await lockDocument(tx, documentId)
      if (!doc) throw new ApiError('not_found')
      await checkNameFree(tx, documentId, name, null)
      const written = await writeDocumentVersion(tx, documentId, { kind: 'named', name, createdBy: actor.userId }, {
        ...env.events,
        maxDocumentBytes: env.maxDocumentBytes,
        onVersionWritten: (kind) => env.metrics.written.inc({ kind }),
      })
      await recordSpecsEvent(tx, env.events, {
        projectId: doc.projectId,
        verb: 'specs.version.named',
        objectType: 'spec_document_version',
        objectId: written.versionId,
        ...(doc.specId ? { specId: doc.specId } : {}),
        documentId,
        source: actor.source,
        actorUserId: actor.userId,
        ...(actor.meta ? { meta: actor.meta } : {}),
        data: { project_id: doc.projectId, document_id: documentId, kind: 'named', revision: written.revision, name_chars: charsOf(name) },
      })
      const version = await readVersion(tx, written.versionId, actor.userId)
      if (!version) throw new Error('specs versions: the new version was not read back')
      return { version, materialized: written.materialized }
    },
    { userId: actor.userId, name: 'specs.versions.create' },
  )
  if (materialized) await runMaterializedHandlers(materialized, env.logger)
  return version
}

/** Names or renames a version, or removes its name (`null`); unchanged when the name is the one it has. */
export async function renameVersion(env: VersionsEnv, actor: SpecsChangeActor, orgId: string, versionId: string, name: string | null, was?: { name: string | null }): Promise<DocumentVersionSummary> {
  await checkVersionRate(env, actor.userId, 'name')
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const found = await readVersion(tx, versionId, actor.userId)
      if (!found) throw new ApiError('not_found')
      const doc = await lockDocument(tx, found.documentId)
      // read again: somebody may have named it since
      const before = doc && (await readVersion(tx, versionId, actor.userId))
      if (!before) throw new ApiError('not_found')
      if (before.name === name) return before
      refuseOverwriting({ name: before.name }, { name }, was)
      if (name !== null) await checkNameFree(tx, before.documentId, name, versionId)
      await tx.named('specs.versions.rename')`
        update spec_document_versions set name = ${name},
          named_by = ${name === null ? null : actor.userId}::uuid, named_at = ${name === null ? tx.fragment`null` : tx.fragment`now()`}
        where id = ${versionId} and org_id = ${tx.orgId}`
      const verb = name === null ? 'specs.version.unnamed' : before.name === null ? 'specs.version.named' : 'specs.version.renamed'
      await recordSpecsEvent(tx, env.events, {
        projectId: doc.projectId,
        verb,
        objectType: 'spec_document_version',
        objectId: versionId,
        ...(doc.specId ? { specId: doc.specId } : {}),
        documentId: before.documentId,
        source: actor.source,
        actorUserId: actor.userId,
        ...(actor.meta ? { meta: actor.meta } : {}),
        data: { project_id: doc.projectId, document_id: before.documentId, kind: before.kind, revision: before.revision, name_chars: charsOf(name ?? '') },
      })
      const after = await readVersion(tx, versionId, actor.userId)
      if (!after) throw new ApiError('not_found')
      return after
    },
    { userId: actor.userId, name: 'specs.versions.rename' },
  )
}

/** `<document>-<name of the version, else its kind>-<yyyy-mm-dd-hhmm>` (UTC) and the document's ending, for a download. */
export function versionFileName(v: Pick<DocumentVersionSummary, 'kind' | 'name' | 'createdAt'>, document: NamedDocument): string {
  const { stem, ending } = savedDocumentName(document)
  const t = v.createdAt
  return `${stem}-${fileTitle(v.name ?? '') || v.kind}-${t.slice(0, 10)}-${t.slice(11, 13)}${t.slice(14, 16)}${ending}`
}
