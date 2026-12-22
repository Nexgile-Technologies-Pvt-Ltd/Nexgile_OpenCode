/**
 * Compare and restore (SPC-06 steps 3 and 4).
 *
 * Compare: the two texts (a version, or `current`: the document's Markdown copy) through `compare.ts`; 422
 * `different_documents` for a version of another document, 60 a minute per person, `specs_versions_compare_seconds`.
 *
 * Restore of a document to a version (`version.restore`, 10 a minute per person):
 * 1. In one transaction with the document's row locked: 409 `document_locked` for an approved document, 409
 *    `stale_revision` when the revision the person saw is not the document's; then the "Before restore" version of
 *    the text as it is (an `auto` version with that name; restoring it undoes the restore). Committed.
 * 2. SPC-02's `applyServerChange` with source `restore` replaces the live text through SPC-15's `applyMarkdown`; its
 *    precondition, under the document's server-change lock, checks the revision again, so of two restores over the
 *    same revision one is applied and the other gets 409 `stale_revision`. Open editors receive it like any change.
 * 3. A `restore` version of the result, whose hash must be the version's. If not, that version is not kept, the
 *    "Before restore" text is applied back the same way, `specs.version.restore_failed` is audited and logged (ids and
 *    hashes, never text), and the answer is 500 `restore_mismatch`.
 * 4. Activity `specs.version.restored` with event type `document.restored` (the project event stream).
 *
 * Restore of a spec to a point in time: each document whose latest version at or before `at` differs from its text
 * takes that version, all or none. The checks of step 1 run for every document first, in one transaction (an approved
 * document or a stale revision refuses the whole request with 409, `details.documents` listing them); a change that
 * fails, or a result that is not its version, applies every "Before restore" text back. The spec's workflow is not
 * touched. `specs.spec.restored_to` sums it up.
 *
 * `specs_version_restores_total{result}`: `ok`, `stale`, `locked`, `mismatch`.
 */
import type { OrgTx } from '@nexgile/db'
import type { DocumentVersionSummary, RestoreVersionResult, SpecRestoreDocument, SpecRestorePreview, SpecRestoreResult, VersionCompare, VersionRef } from '@nexgile/platform-client'
import type { SpecDocumentKind } from '@nexgile/spec-editor'
import { ApiError } from '../../http/errors.ts'
import { recordSpecsEvent } from '../activity.ts'
import { applyServerChange, ServerChangeStoredError } from '../collab/index.ts'
import { runMaterializedHandlers, type DocumentMaterialized } from '../collab/materialize.ts'
import { writeDocumentVersion } from '../collab/versions.ts'
import type { SpecsChangeActor } from '../store.ts'
import { compareMarkdown } from './compare.ts'
import { checkVersionRate, readVersion, type VersionsEnv } from './store.ts'

/** The name of the version a restore writes of the text before it. */
export const BEFORE_RESTORE_NAME = 'Before restore'

type RestoreOutcome = 'ok' | 'stale' | 'locked' | 'mismatch'

const count = (env: VersionsEnv, result: RestoreOutcome, n = 1) => env.metrics.restores?.inc({ result }, n)

interface DocumentRow {
  id: string
  projectId: string
  specId: string | null
  kind: SpecDocumentKind
  /** An API contract's file name. */
  name: string | null
  revision: number
  lock: string
  markdown: string
  sha: string
}

async function readDocument(tx: OrgTx, documentId: string, lock = false): Promise<DocumentRow | null> {
  const rows = await tx.named(lock ? 'specs.versions.restore.document_lock' : 'specs.versions.document')<Omit<DocumentRow, 'revision'> & { revision: string }>`
    select d.id, d.project_id as "projectId", d.spec_id as "specId", d.kind, d.name, d.revision::text as revision, d.lock, d.markdown, d.markdown_sha256 as sha
    from spec_documents d left join specs s on s.id = d.spec_id and s.org_id = d.org_id
    where d.id = ${documentId} and d.org_id = ${tx.orgId} and d.deleted_at is null and s.deleted_at is null
    ${lock ? tx.fragment`for update of d` : tx.fragment``}`
  const row = rows[0]
  return row ? { ...row, revision: Number(row.revision) } : null
}

interface VersionText {
  id: string
  documentId: string
  kind: DocumentVersionSummary['kind']
  name: string | null
  revision: number | null
  createdAt: Date
  markdown: string
  sha: string
}

async function readVersionRow(tx: OrgTx, versionId: string): Promise<VersionText | null> {
  const rows = await tx.named('specs.versions.restore.version')<Omit<VersionText, 'revision'> & { revision: string | null }>`
    select id, document_id as "documentId", kind, name, revision::text as revision, created_at as "createdAt", markdown, markdown_sha256 as sha
    from spec_document_versions where id = ${versionId} and org_id = ${tx.orgId}`
  const row = rows[0]
  return row ? { ...row, revision: row.revision === null ? null : Number(row.revision) } : null
}

// ── compare ──────────────────────────────────────────────────────────────────

/** `from` → `to` of one document; each a version of it or `current`. */
export async function compareVersions(env: Pick<VersionsEnv, 'rateLimits' | 'now' | 'metrics'>, userId: string, tx: OrgTx, documentId: string, from: VersionRef, to: VersionRef): Promise<VersionCompare> {
  await checkVersionRate(env, userId, 'compare')
  const started = performance.now()
  const doc = await readDocument(tx, documentId)
  if (!doc) throw new ApiError('not_found')
  const side = async (ref: VersionRef) => {
    if (ref === 'current') return { meta: { versionId: null, kind: null, name: null, revision: doc.revision, createdAt: null }, markdown: doc.markdown }
    const v = await readVersionRow(tx, ref)
    if (!v) throw new ApiError('not_found')
    if (v.documentId !== documentId) throw new ApiError('different_documents')
    return { meta: { versionId: v.id, kind: v.kind, name: v.name, revision: v.revision, createdAt: v.createdAt.toISOString() }, markdown: v.markdown }
  }
  const a = await side(from)
  const b = await side(to)
  const out = compareMarkdown(a.markdown, b.markdown, doc.kind)
  env.metrics.compareSeconds?.observe({}, (performance.now() - started) / 1000)
  return { documentId, from: { ...a.meta, lineCount: out.fromLines }, to: { ...b.meta, lineCount: out.toLines }, hunks: out.hunks, stats: out.stats }
}

// ── restore ──────────────────────────────────────────────────────────────────

interface Prepared {
  doc: DocumentRow
  target: VersionText
  beforeVersionId: string
  /** The revision after "Before restore" (its materialization may have moved it): the server change's precondition. */
  revision: number
}

class Refused extends Error {
  constructor(readonly outcome: 'stale' | 'locked') {
    super(outcome)
  }
}

/** Step 1 for one document, in the caller's transaction (the row is locked). */
async function prepare(env: VersionsEnv, tx: OrgTx, actor: SpecsChangeActor, documentId: string, target: VersionText, seen: number | undefined, after: DocumentMaterialized[]): Promise<Prepared> {
  const doc = await readDocument(tx, documentId, true)
  if (!doc) throw new ApiError('not_found')
  if (doc.lock === 'approved') throw new Refused('locked')
  if (seen === undefined || doc.revision !== seen) throw new Refused('stale')
  const before = await writeDocumentVersion(tx, documentId, { kind: 'auto', name: BEFORE_RESTORE_NAME, createdBy: actor.userId }, versionCtx(env))
  if (before.materialized) after.push(before.materialized)
  return { doc, target, beforeVersionId: before.versionId, revision: before.revision }
}

const versionCtx = (env: VersionsEnv) => ({ ...env.events, maxDocumentBytes: env.maxDocumentBytes, onVersionWritten: (kind: string) => env.metrics.written.inc({ kind }) })

/** Applies `markdown` to the live document (step 2); with `revision`, only while the document is still at it. */
async function applyText(orgId: string, documentId: string, markdown: string, actor: SpecsChangeActor, ref: string, revision: number | null): Promise<void> {
  try {
    await applyServerChange(
      orgId,
      documentId,
      { kind: 'restore', actorUserId: actor.userId, ref },
      ({ doc, adapter, kind }) => adapter.applyMarkdown(doc, markdown, kind, 'restore'),
      revision === null
        ? {}
        : {
            precondition: async (tx) => {
              const rows = await tx.named('specs.versions.restore.precondition')<{ revision: string; lock: string }>`
                select revision::text as revision, lock from spec_documents where id = ${documentId} and org_id = ${tx.orgId}`
              const row = rows[0]
              if (!row) throw new ApiError('not_found')
              if (row.lock === 'approved') throw new Refused('locked')
              if (Number(row.revision) !== revision) throw new Refused('stale')
            },
          },
    )
  } catch (err) {
    // stored and broadcast, its Markdown copy follows from the instance that is ahead: the restore version below reads the stored state
    if (!(err instanceof ServerChangeStoredError)) throw err
  }
}

/** Applies every "Before restore" text back (a change that failed, or a result that was not its version). */
async function undo(env: VersionsEnv, orgId: string, actor: SpecsChangeActor, applied: Prepared[]): Promise<void> {
  for (const p of applied) {
    try {
      const before = await env.db.withOrg(orgId, (tx) => readVersionRow(tx, p.beforeVersionId), { userId: actor.userId, name: 'specs.versions.restore.undo_read' })
      if (before) await applyText(orgId, p.doc.id, before.markdown, actor, p.beforeVersionId, null)
    } catch (err) {
      env.logger.error('A restore could not be undone', { event: 'specs.version.restore_undo_failed', document_id: p.doc.id, version_id: p.target.id, before_version_id: p.beforeVersionId, err })
    }
  }
}

class Mismatch extends Error {
  constructor(
    readonly prepared: Prepared,
    readonly actual: string,
  ) {
    super('restore mismatch')
  }
}

/**
 * Steps 3 and 4 for every applied document, in one transaction: the `restore` versions, each checked against its
 * version's hash, and the activity. Throws `Mismatch` (nothing of it kept) for the first that differs.
 */
async function finish(env: VersionsEnv, orgId: string, actor: SpecsChangeActor, applied: Prepared[], specRestore: boolean, after: DocumentMaterialized[]): Promise<RestoreVersionResult[]> {
  return env.db.withOrg(
    orgId,
    async (tx) => {
      const out: RestoreVersionResult[] = []
      for (const p of applied) {
        const written = await writeDocumentVersion(tx, p.doc.id, { kind: 'restore', createdBy: actor.userId, restoredFromVersionId: p.target.id }, versionCtx(env))
        const rows = await tx.named('specs.versions.restore.check')<{ sha: string; bytes: number }>`
          select markdown_sha256 as sha, size_bytes as bytes from spec_document_versions where id = ${written.versionId} and org_id = ${tx.orgId}`
        const sha = rows[0]?.sha ?? ''
        if (sha !== p.target.sha) throw new Mismatch(p, sha)
        if (written.materialized) after.push(written.materialized)
        await recordSpecsEvent(tx, env.events, {
          projectId: p.doc.projectId,
          verb: 'specs.version.restored',
          objectType: 'spec_document_version',
          objectId: p.target.id,
          ...(p.doc.specId ? { specId: p.doc.specId } : {}),
          documentId: p.doc.id,
          eventType: 'document.restored',
          source: actor.source,
          actorUserId: actor.userId,
          ...(actor.meta ? { meta: actor.meta } : {}),
          data: {
            project_id: p.doc.projectId,
            document_id: p.doc.id,
            revision: written.revision,
            before_version_id: p.beforeVersionId,
            restore_version_id: written.versionId,
            size_bytes: Number(rows[0]?.bytes ?? 0),
            spec_restore: specRestore,
          },
        })
        out.push({ documentId: p.doc.id, revision: written.revision, beforeVersionId: p.beforeVersionId, restoreVersionId: written.versionId })
      }
      return out
    },
    { userId: actor.userId, name: 'specs.versions.restore.finish' },
  )
}

/** Steps 2 to 4 for prepared documents, all or none; the counters and the refusal of a race lost. */
async function applyAll(env: VersionsEnv, orgId: string, actor: SpecsChangeActor, prepared: Prepared[], specRestore: boolean, after: DocumentMaterialized[]): Promise<RestoreVersionResult[]> {
  const applied: Prepared[] = []
  try {
    for (const p of prepared) {
      // the step's own list first: a change that throws after it was stored is undone too
      applied.push(p)
      await applyText(orgId, p.doc.id, p.target.markdown, actor, p.target.id, p.revision)
    }
  } catch (err) {
    const refused = err instanceof Refused ? err : null
    // the one that threw was refused before it changed anything
    if (refused) applied.pop()
    await undo(env, orgId, actor, applied)
    if (!refused) throw err
    count(env, refused.outcome)
    throw refusal(refused.outcome, [{ documentId: prepared[applied.length]!.doc.id, reason: refused.outcome }])
  }
  try {
    const out = await finish(env, orgId, actor, applied, specRestore, after)
    count(env, 'ok', out.length)
    return out
  } catch (err) {
    if (!(err instanceof Mismatch)) {
      await undo(env, orgId, actor, applied)
      throw err
    }
    await undo(env, orgId, actor, applied)
    const p = err.prepared
    count(env, 'mismatch')
    env.logger.error('A restore did not give the version text; it was undone', {
      event: 'specs.version.restore_failed',
      version_id: p.target.id,
      document_id: p.doc.id,
      before_version_id: p.beforeVersionId,
      expected_sha256: p.target.sha,
      actual_sha256: err.actual,
    })
    await env.events.audit.record({
      action: 'specs.version.restore_failed',
      orgId,
      actor: { type: 'user', id: actor.userId },
      target: { type: 'spec_document_version', id: p.target.id },
      outcome: 'failure',
      details: { project_id: p.doc.projectId, document_id: p.doc.id, before_version_id: p.beforeVersionId, expected_sha256: p.target.sha, actual_sha256: err.actual },
    })
    throw new ApiError('restore_mismatch')
  }
}

function refusal(outcome: 'stale' | 'locked', documents: Array<{ documentId: string; reason: string; revision?: number }>): ApiError {
  return outcome === 'locked'
    ? new ApiError('document_locked', 'The document is approved: reopen it before restoring a version.', { details: { documents } })
    : new ApiError('stale_revision', 'The document changed since you opened it. Look at it again, then restore.', { details: { documents } })
}

/** Restores the version's document to it (steps 1 to 4). */
export async function restoreVersion(env: VersionsEnv, actor: SpecsChangeActor, orgId: string, versionId: string, revision: number): Promise<RestoreVersionResult> {
  await checkVersionRate(env, actor.userId, 'restore')
  const after: DocumentMaterialized[] = []
  let prepared: Prepared
  try {
    prepared = await env.db.withOrg(
      orgId,
      async (tx) => {
        const target = await readVersionRow(tx, versionId)
        if (!target) throw new ApiError('not_found')
        return prepare(env, tx, actor, target.documentId, target, revision, after)
      },
      { userId: actor.userId, name: 'specs.versions.restore.prepare' },
    )
  } catch (err) {
    if (!(err instanceof Refused)) throw err
    count(env, err.outcome)
    const current = await env.db.withOrg(orgId, async (tx) => (await readVersionRow(tx, versionId))?.documentId ?? null, { userId: actor.userId, name: 'specs.versions.restore.refused' })
    throw refusal(err.outcome, current ? [{ documentId: current, reason: err.outcome }] : [])
  }
  for (const m of after.splice(0)) await runMaterializedHandlers(m, env.logger)
  const [out] = await applyAll(env, orgId, actor, [prepared], false, after)
  for (const m of after) await runMaterializedHandlers(m, env.logger)
  return out!
}

// ── restore a spec to a point in time ────────────────────────────────────────

interface PlanItem {
  doc: DocumentRow
  version: VersionText | null
  summary: DocumentVersionSummary | null
}

/** Each live document of the spec with its latest version at or before `at`. */
async function plan(tx: OrgTx, specId: string, at: Date, viewer: string | null = null): Promise<PlanItem[]> {
  const rows = await tx.named('specs.versions.restore_to.plan')<{ documentId: string; versionId: string | null }>`
    select d.id as "documentId", (
      select v.id from spec_document_versions v where v.org_id = d.org_id and v.document_id = d.id and v.created_at <= ${at}
      order by v.created_at desc, v.id desc limit 1
    ) as "versionId"
    from spec_documents d join specs s on s.id = d.spec_id and s.org_id = d.org_id
    where d.spec_id = ${specId} and d.org_id = ${tx.orgId} and d.deleted_at is null and s.deleted_at is null
    order by d.created_at, d.id`
  const out: PlanItem[] = []
  for (const r of rows) {
    const doc = await readDocument(tx, r.documentId)
    if (!doc) continue
    const version = r.versionId ? await readVersionRow(tx, r.versionId) : null
    out.push({ doc, version, summary: r.versionId ? await readVersion(tx, r.versionId, viewer) : null })
  }
  return out
}

const previewOf = (p: PlanItem): SpecRestoreDocument => ({
  documentId: p.doc.id,
  documentKind: p.doc.kind,
  ...(p.doc.kind === 'contract' && p.doc.name !== null ? { documentName: p.doc.name } : {}),
  revision: p.doc.revision,
  action: p.version && p.version.sha !== p.doc.sha ? 'restore' : 'unchanged',
  reason: !p.version ? 'no_version' : p.version.sha === p.doc.sha ? 'same_text' : null,
  version: p.summary,
})

export async function previewSpecRestore(tx: OrgTx, specId: string, at: string, viewer: string | null = null): Promise<SpecRestorePreview> {
  const items = await plan(tx, specId, new Date(at), viewer)
  if (items.length === 0) {
    const [spec] = await tx.named('specs.versions.restore_to.spec')<{ id: string }>`select id from specs where id = ${specId} and org_id = ${tx.orgId} and deleted_at is null`
    if (!spec) throw new ApiError('not_found')
  }
  return { specId, at: new Date(at).toISOString(), documents: items.map(previewOf) }
}

/** Restores every document of the spec that differs from its version at `at`, over the revisions of the preview. */
export async function restoreSpecTo(env: VersionsEnv, actor: SpecsChangeActor, orgId: string, specId: string, at: string, revisions: Record<string, number>): Promise<SpecRestoreResult> {
  await checkVersionRate(env, actor.userId, 'restore')
  const when = new Date(at)
  const after: DocumentMaterialized[] = []
  const prepared = await env.db.withOrg(
    orgId,
    async (tx) => {
      const items = await plan(tx, specId, when)
      const changing = items.filter((p) => previewOf(p).action === 'restore')
      // every check first: an approved document or a stale revision refuses the whole request
      const problems: Array<{ documentId: string; reason: 'locked' | 'stale'; revision: number }> = []
      for (const p of [...changing].sort((x, y) => (x.doc.id < y.doc.id ? -1 : 1))) {
        const doc = await readDocument(tx, p.doc.id, true)
        if (!doc) throw new ApiError('not_found')
        if (doc.lock === 'approved') problems.push({ documentId: doc.id, reason: 'locked', revision: doc.revision })
        else if (revisions[doc.id] !== doc.revision) problems.push({ documentId: doc.id, reason: 'stale', revision: doc.revision })
      }
      if (problems.length > 0) return { problems, prepared: [] as Prepared[], unchanged: items.length - changing.length, projectId: items[0]?.doc.projectId ?? null }
      const out: Prepared[] = []
      for (const p of changing) out.push(await prepare(env, tx, actor, p.doc.id, p.version!, revisions[p.doc.id], after))
      if (items.length === 0) {
        const [spec] = await tx.named('specs.versions.restore_to.spec')<{ id: string }>`select id from specs where id = ${specId} and org_id = ${tx.orgId} and deleted_at is null`
        if (!spec) throw new ApiError('not_found')
      }
      return { problems, prepared: out, unchanged: items.length - changing.length, projectId: items[0]?.doc.projectId ?? null }
    },
    { userId: actor.userId, name: 'specs.versions.restore_to.prepare' },
  )
  if (prepared.problems.length > 0) {
    const locked = prepared.problems.some((p) => p.reason === 'locked')
    count(env, locked ? 'locked' : 'stale')
    throw refusal(locked ? 'locked' : 'stale', prepared.problems)
  }
  for (const m of after.splice(0)) await runMaterializedHandlers(m, env.logger)
  const documents = prepared.prepared.length > 0 ? await applyAll(env, orgId, actor, prepared.prepared, true, after) : []
  for (const m of after) await runMaterializedHandlers(m, env.logger)
  if (prepared.projectId) {
    const projectId = prepared.projectId
    await env.db.withOrg(
      orgId,
      (tx) =>
        recordSpecsEvent(tx, env.events, {
          projectId,
          verb: 'specs.spec.restored_to',
          objectType: 'spec',
          objectId: specId,
          specId,
          source: actor.source,
          actorUserId: actor.userId,
          ...(actor.meta ? { meta: actor.meta } : {}),
          data: { project_id: projectId, at: when.toISOString(), documents: documents.length, unchanged: prepared.unchanged },
        }),
      { userId: actor.userId, name: 'specs.versions.restore_to.activity' },
    )
  }
  return { specId, at: when.toISOString(), documents }
}
