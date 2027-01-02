/**
 * The Markdown copy of a live document (SPC-02 step 7): `spec_documents.markdown`, `markdown_sha256`, `size_bytes`
 * and `revision`, kept current for agents, export and every reader that does not speak the CRDT.
 *
 * A room materializes 2 s after the last update, and at most every 10 s while people keep typing, from the
 * updates it has stored (never from text that is not stored yet). A changed Markdown gets `revision + 1`, the
 * activity row `specs.document.changed` (ids and byte counts only) and, after the transaction commits, a call of
 * every `onDocumentMaterialized` handler: SPC-10 syncs `tasks.md`, SPC-14 re-indexes. A handler registered with
 * `{ unchanged: true }` also runs when stored updates left the Markdown as it was (suggestion marks only: SPC-04 marks
 * vanished suggestions outdated and fills a writer's suggestion from its marks). A failing handler is logged and never
 * undoes the revision. Markdown over
 * SPECS_MAX_DOCUMENT_BYTES, or over 256 KB for a product or steering document (`documentMaxBytes`, SPC-08), is not
 * written: the room refuses growing updates until the document is small again. A product or steering document whose
 * front matter changed also gets `specs.steering.front_matter_changed`, naming the fields, never their values.
 * The sources of its requirements follow their places in the same transaction (TRC-1, `source-rows.ts`), and so do the
 * links of its criteria to the rules of a feature (IMP-3, `rule-change-rows.ts`) and the demands its requirements answer
 * (SCP-1, `demands/link-rows.ts`) and the goals they serve; the goals themselves are read from a product document (SCP-14,
 * `goals/follow.ts`).
 * A room passes the last stored id it holds: when another instance stored a later update (or compacted past it),
 * nothing is written (`behind`) and the room reads what it misses first, so an older state never overwrites a newer
 * copy when two instances hold the document.
 */
import { asPlatform, type OrgTx } from '@nexgile/db'
import { documentMaxBytes, type SpecDocumentKind } from '@nexgile/spec-editor'
import { frontMatterChanges, frontMatterOfMarkdown } from '@nexgile/spec-editor/front-matter'
import { mayHaveGoals } from '@nexgile/spec-model/goals'
import type { Logger } from '../../observability/logger.ts'
import { followDifferencesInTx } from '../../drift/differences/follow-text.ts'
import { recordSpecsEvent, type SpecsEventContext } from '../activity.ts'
import { followDemandLinksInTx } from '../demands/link-rows.ts'
import { behindSinceInTx } from '../design-behind.ts'
import { followGoalLinksInTx, followGoalsInTx, hasGoalDocumentKind, writerOf } from '../goals/follow.ts'
import { followCaseStatesInTx } from '../requirement-cases/rows.ts'
import { followScopeInTx } from '../scope/rows.ts'
import { followSharedInTx } from '../shared-requirements/follow.ts'
import { followRuleChangesInTx, hasLinkedCriteria } from '../rule-change-rows.ts'
import { followSourcesInTx } from '../source-rows.ts'
import { noticeChangeInTx } from '../value-changes/notice.ts'
import { followWordsInTx, hasKeptWords } from '../work-items/begun-with.ts'

/** A new revision of a document's Markdown, as handlers receive it. */
export interface DocumentMaterialized {
  orgId: string
  projectId: string
  specId: string | null
  documentId: string
  kind: SpecDocumentKind
  revision: number
  /** `false` when stored updates left the Markdown as it was (the revision is the current one); absent or `true` for a new revision. */
  markdownChanged?: boolean
}

export type DocumentMaterializedHandler = (e: DocumentMaterialized) => Promise<void>

const HANDLERS = new Map<string, { handle: DocumentMaterializedHandler; unchanged: boolean }>()

/**
 * Registers a handler of new revisions, run after each one commits; a name is registered once. With
 * `{ unchanged: true }` it also runs after stored updates that left the Markdown as it was (`markdownChanged: false`).
 */
export function onDocumentMaterialized(name: string, handle: DocumentMaterializedHandler, options: { unchanged?: boolean } = {}): void {
  if (!/^[a-z0-9][a-z0-9_.-]{0,63}$/.test(name)) throw new Error(`onDocumentMaterialized: "${name.slice(0, 80)}" is not a handler name`)
  if (HANDLERS.has(name)) throw new Error(`onDocumentMaterialized: "${name}" is registered twice`)
  HANDLERS.set(name, { handle, unchanged: options.unchanged === true })
}

/** Removes a handler (tests). */
export function offDocumentMaterialized(name: string): void {
  HANDLERS.delete(name)
}

/**
 * Runs every handler for a new revision; a failure is logged (`specs.collab.materialize_handler_failed`) and the others still run.
 * They keep things of the document for everybody (its links, its search index), so they read the whole project, also after a
 * change by somebody who sees a part of it (SGN-7). A page of a private area (KNW-3) has its links and marks too: they are its project's,
 * so nobody else is shown them.
 * False: one of them failed, and the log says which.
 */
export async function runMaterializedHandlers(e: DocumentMaterialized, log: Logger): Promise<boolean> {
  let isDone = true
  for (const [name, { handle, unchanged }] of HANDLERS) {
    if (e.markdownChanged === false && !unchanged) continue
    try {
      await asPlatform(() => handle(e), { privateAreas: 'platform' })
    } catch (err) {
      isDone = false
      log.warn('A materialized-document handler failed', { event: 'specs.collab.materialize_handler_failed', handler: name, document_id: e.documentId, revision: e.revision, err })
    }
  }
  return isDone
}

export type MaterializeOutcome =
  | { status: 'changed'; revision: number; sizeBytes: number; event: DocumentMaterialized }
  | { status: 'unchanged'; revision: number; event?: DocumentMaterialized }
  | { status: 'too_large'; revision: number; sizeBytes: number; maxBytes: number }
  | { status: 'gone' }
  | { status: 'behind'; revision: number }

export interface MaterializeInput {
  documentId: string
  markdown: string
  /** The person whose edits these are: the last writer, or who made the server change; null when nobody is known. */
  actorUserId: string | null
  /** What made the server change these come from, when that was a program; a person or Nexgile itself without it. */
  program?: 'agent' | 'automation' | 'mcp' | 'api' | undefined
  /** SOU-3: a change that was made in one go (a suggestion was accepted), and no typing that may go on. */
  atOnce?: boolean | undefined
  /** SOU-3: the suggestions whose words these are; their rows say a moment later that they were accepted. */
  suggestionIds?: readonly string[] | undefined
  /** SPECS_MAX_DOCUMENT_BYTES. */
  maxBytes: number
  /** The last stored update the Markdown holds (a room's); absent when it was read from the database in this transaction. */
  uptoUpdateId?: bigint
}

const sha256Hex = (text: string) => new Bun.CryptoHasher('sha256').update(text).digest('hex')

/**
 * Moves the spec's `updated_at` to now: a spec changed when its text did, and the lists show the one last worked on
 * first. It never waits for the spec's row, as `touchProject` never does: the caller holds a document's row by now, and
 * somebody who holds the spec's (an approval, a rename) may be waiting for that very row, and writes the time too.
 */
async function touchSpecInTx(tx: OrgTx, specId: string): Promise<void> {
  await tx.named('specs.collab.materialize.touch_spec')`
    update specs set updated_at = greatest(updated_at, now())
    where org_id = ${tx.orgId} and id = (select id from specs where org_id = ${tx.orgId} and id = ${specId} for no key update skip locked)`
}

/**
 * Writes the Markdown of a document when it changed, in the caller's transaction, with one row lock. It is `for no key update`, as a group commit's:
 * with `for update` everybody waits who only names the document (a comment, a picture, a link of a work item), and what they hold may be what this needs.
 */
export async function materializeInTx(tx: OrgTx, ctx: SpecsEventContext, input: MaterializeInput): Promise<MaterializeOutcome> {
  const [row] = await tx.named('specs.collab.materialize.read')<{ projectId: string; specId: string | null; kind: SpecDocumentKind; sha: string; revision: string; size: number; deleted: boolean; previous: string | null; sourced: string | null; linked: string | null; demanded: string | null; scoped: string | null; goaled: string | null; cased: string | null; shared: string | null; differs: string | null; built: boolean }>`
    select project_id as "projectId", spec_id as "specId", kind, markdown_sha256 as sha, revision::text as revision, size_bytes as size, deleted_at is not null as deleted,
           case when kind in ('product', 'steering') then markdown end as previous,
           (select d.markdown where exists (select 1 from requirement_sources r where r.org_id = d.org_id and r.document_id = d.id and r.removed_at is null)) as sourced,
           (select d.markdown where d.kind in ('requirements', 'bugfix') and exists (select 1 from spec_rule_changes c where c.org_id = d.org_id and c.spec_id = d.spec_id)) as linked,
           (select d.markdown where exists (select 1 from demand_requirements r where r.org_id = d.org_id and r.document_id = d.id and r.status <> 'declined')) as demanded,
           (select d.markdown where d.kind = 'requirements' and exists (select 1 from requirement_scope r where r.org_id = d.org_id and r.document_id = d.id)) as scoped,
           (select d.markdown where d.kind = 'requirements' and exists (select 1 from requirement_goals r where r.org_id = d.org_id and r.document_id = d.id)) as goaled,
           (select d.markdown where d.kind in ('requirements', 'feature') and (exists (select 1 from requirement_case_states r where r.org_id = d.org_id and r.document_id = d.id)
             or exists (select 1 from requirement_case_states r where r.org_id = d.org_id and r.project_id = d.project_id and r.gone_sha is not null))) as cased,
           (select d.markdown where d.kind = 'requirements' and exists (select 1 from shared_requirements r where r.org_id = d.org_id and r.document_id = d.id)) as shared,
           (select d.markdown where exists (select 1 from drift_difference_places x where x.org_id = d.org_id and x.document_id = d.id)) as differs,
           ${hasKeptWords(tx)} as built
    from spec_documents d where id = ${input.documentId} and org_id = ${tx.orgId} for no key update`
  if (!row || row.deleted) return { status: 'gone' }
  const current = Number(row.revision)
  if (input.uptoUpdateId !== undefined) {
    const upto = input.uptoUpdateId.toString()
    const [later] = await tx.named('specs.collab.materialize.behind')<{ behind: boolean }>`
      select exists (select 1 from spec_document_updates where org_id = ${tx.orgId} and document_id = ${input.documentId} and id > ${upto}::bigint)
          or exists (select 1 from spec_document_snapshots where org_id = ${tx.orgId} and document_id = ${input.documentId} and upto_update_id > ${upto}::bigint) as behind`
    if (later?.behind) return { status: 'behind', revision: current }
  }
  const sha = sha256Hex(input.markdown)
  if (sha === row.sha) {
    return { status: 'unchanged', revision: current, event: { orgId: tx.orgId, projectId: row.projectId, specId: row.specId, documentId: input.documentId, kind: row.kind, revision: current, markdownChanged: false } }
  }
  const size = Buffer.byteLength(input.markdown)
  const maxBytes = documentMaxBytes(row.kind, input.maxBytes)
  if (size > maxBytes) return { status: 'too_large', revision: current, sizeBytes: size, maxBytes }
  await noticeChangeInTx(tx, { documentId: input.documentId, projectId: row.projectId, kind: row.kind, actorUserId: input.actorUserId, atOnce: input.atOnce === true, suggestionIds: input.suggestionIds ?? [] })
  const behindSince = await behindSinceInTx(tx, { documentId: input.documentId, kind: row.kind, isFromProgram: input.program === 'api', suggestionIds: input.suggestionIds ?? [] })
  const [updated] = await tx.named('specs.collab.materialize.write')<{ revision: string }>`
    update spec_documents set markdown = ${input.markdown}, markdown_sha256 = ${sha}, size_bytes = ${size}, revision = revision + 1, updated_at = now(), text_changed_at = now(),
      behind_since = ${behindSince}
    where id = ${input.documentId} and org_id = ${tx.orgId}
    returning revision::text as revision`
  const revision = Number(updated?.revision ?? current + 1)
  if (row.specId) await touchSpecInTx(tx, row.specId)
  if (row.sourced !== null) await followSourcesInTx(tx, { documentId: input.documentId, kind: row.kind, previous: row.sourced, markdown: input.markdown })
  if (row.linked !== null && row.specId && hasLinkedCriteria(row.kind)) await followRuleChangesInTx(tx, { specId: row.specId, kind: row.kind, previous: row.linked, markdown: input.markdown })
  const who = { source: input.program ?? (input.actorUserId ? ('person' as const) : ('system' as const)), actorUserId: input.actorUserId }
  if (row.scoped !== null) await followScopeInTx(tx, { documentId: input.documentId, kind: row.kind, previous: row.scoped, markdown: input.markdown })
  if (row.goaled !== null) await followGoalLinksInTx(tx, { documentId: input.documentId, kind: row.kind, previous: row.goaled, markdown: input.markdown })
  if (row.cased !== null) await followCaseStatesInTx(tx, { documentId: input.documentId, kind: row.kind, previous: row.cased, markdown: input.markdown })
  if (hasGoalDocumentKind(row.kind) && (mayHaveGoals(row.previous ?? '') || mayHaveGoals(input.markdown))) await followGoalsInTx(tx, ctx, await writerOf(tx, input.documentId, who), row.projectId)
  if (row.shared !== null) await followSharedInTx(tx, { documentId: input.documentId, kind: row.kind, previous: row.shared, markdown: input.markdown })
  if (row.differs !== null) await followDifferencesInTx(tx, ctx, who, { documentId: input.documentId, kind: row.kind, previous: row.differs, markdown: input.markdown, revision, actorUserId: input.actorUserId ?? null, at: new Date() })
  if (row.built && row.specId) await followWordsInTx(tx, { specId: row.specId, kind: row.kind, markdown: input.markdown })
  if (row.demanded !== null) await followDemandLinksInTx(tx, ctx, who, { documentId: input.documentId, kind: row.kind, previous: row.demanded, markdown: input.markdown })
  await recordSpecsEvent(tx, ctx, {
    projectId: row.projectId,
    verb: 'specs.document.changed',
    objectType: 'spec_document',
    objectId: input.documentId,
    ...(row.specId ? { specId: row.specId } : {}),
    documentId: input.documentId,
    ...who,
    // after every change that this revision holds, and before every one that it does not: both are written under the document's row lock
    atThisMoment: true,
    data: { project_id: row.projectId, revision, size_bytes: size, previous_size_bytes: row.size },
  })
  if (row.previous !== null && (row.kind === 'product' || row.kind === 'steering')) {
    const fields = frontMatterChanges(frontMatterOfMarkdown(row.previous), frontMatterOfMarkdown(input.markdown))
    if (fields.length > 0) {
      await recordSpecsEvent(tx, ctx, {
        projectId: row.projectId,
        verb: 'specs.steering.front_matter_changed',
        objectType: 'spec_document',
        objectId: input.documentId,
        documentId: input.documentId,
        ...who,
        data: { project_id: row.projectId, kind: row.kind, revision, fields },
      })
    }
  }
  return {
    status: 'changed',
    revision,
    sizeBytes: size,
    event: { orgId: tx.orgId, projectId: row.projectId, specId: row.specId, documentId: input.documentId, kind: row.kind, revision },
  }
}
