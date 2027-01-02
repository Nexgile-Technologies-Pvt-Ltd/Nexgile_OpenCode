/**
 * KB-3: knowledge notes written in the Specs editor. A note's text is a spec document of kind `knowledge`
 * (`knowledge_files.document_id`), so people edit it together, comment on it, suggest in it and keep its versions as
 * they do a requirements document; the knowledge file stays what lists, search, links and agents know.
 *
 * - Where the document lives: a project note's in the note's project; an organisation note's in the organisation's
 *   knowledge project (`specs/org-knowledge-project.ts`), a project nobody sees, made with the first such document.
 *   Rights on the document are its project's (`specs/authz.ts`): a project's members as for any document, and for an
 *   organisation note, read for every member and edit for Owners and Admins, as `knowledge.manage` has it.
 * - New note makes the document at once (version `auto`), while `specs.knowledge_documents` is on. A note written
 *   before KB-3 gets it the first time it is opened (`openNoteDocument`): its current version's bytes become the
 *   document's Markdown unchanged (NUL characters, which no text column holds, left out), and its history starts with
 *   one version of kind `import`. Two opens at once make one document (the file row is locked and read again).
 * - Indexing: after each new revision of a knowledge document (SPC-02's `onDocumentMaterialized`, where the rooms
 *   run) and when the document is made, `knowledge.document_index` `{ fileId }` is queued at most once per
 *   INDEX_BUCKET_MS (its dedupe key names the bucket, and it runs at the bucket's end, so it reads the last edit of
 *   it). The job runs SAG-02's secret check on the Markdown (a finding refuses the note, as the ingest job does, and
 *   removes its chunks) and otherwise replaces the note's chunks with the Markdown's (`ready`), at the file's current
 *   version: `search_knowledge` and `read_knowledge_file` find the text as it is now. While `specs.knowledge` is off
 *   the job waits, as the ingest job does.
 * - The knowledge file's versions stop growing once it has a document (a new note of the same name answers 409
 *   `name_taken`); the versions it had stay downloadable. Rename changes the document's title; delete deletes it
 *   (soft, as SPC-08's documents: its comments and versions go with SPC-01's purge); moving a note that has a
 *   document between a project and the organisation answers 409 (`note_is_document`).
 *
 * Logs and audit rows hold ids, versions and reason codes, never a name or text.
 */
import type { Db, OrgTx } from '@nexgile/db'
import { KNOWLEDGE_NOTE_TITLE_MAX_CHARS, type KnowledgeNoteDocument, type SpecsAction } from '@nexgile/platform-client'
import { KNOWLEDGE_DOCUMENT_MAX_BYTES } from '@nexgile/spec-editor'
import { findPersonalData } from '@nexgile/shared/personal-data'
import type { AuditSink } from '../audit/sink.ts'
import { ApiError } from '../http/errors.ts'
import type { JobContext, JobRegistry } from '../jobs/registry.ts'
import type { ObjectsService } from '../modules/storage/objects-service.ts'
import type { Logger } from '../observability/logger.ts'
import { tellKnowledgeChanged } from '../specs/activity.ts'
import { documentActions } from '../specs/authz.ts'
import { offDocumentMaterialized, onDocumentMaterialized } from '../specs/collab/materialize.ts'
import { ensureOrgKnowledgeProject } from '../specs/org-knowledge-project.ts'
import { carryTo } from '../specs/restricted/carry.ts'
import { forgetCopies } from './copies/compare-job.ts'
import { forgetOwnWords } from './own-words.ts'
import { knowledgeActionsIn, knowledgeFileScope } from './authz.ts'
import { ExtractError } from './extractor.ts'
import { fileJson, findFile } from './files.ts'
import { secretInTyped } from './hide-secrets.ts'
import { readAll, storeText, SWITCH_OFF_WAIT_MS } from './ingest.ts'
import { countsOf, judgePersonalData, lookedFor, parseDecision, personalDataOn, personalDataPolicy } from './personal-data/policy.ts'
import { PERSONAL_DATA_RULE, setPersonalData } from './personal-data/store.ts'
import { DOCUMENT_INDEX_JOB, enqueueDocumentIndex } from './queue.ts'
import { replaceReadingReport } from './report-store.ts'
import { approvedText, textChanged } from './trust/read.ts'

/** A knowledge document's name (SPC-01's `name` of a document without a spec): unique in its project. */
export function noteDocumentName(fileId: string): string {
  return `knowledge-${fileId.replaceAll('-', '').toLowerCase()}`
}

/** A note's name as its document's title: at most 200 characters (code points, as PostgreSQL counts them). */
export function noteDocumentTitle(name: string): string {
  const chars = Array.from(name)
  return chars.length <= KNOWLEDGE_NOTE_TITLE_MAX_CHARS ? name : chars.slice(0, KNOWLEDGE_NOTE_TITLE_MAX_CHARS).join('')
}

const sha256Hex = (text: string) => new Bun.CryptoHasher('sha256').update(text).digest('hex')

export interface NoteDocumentInput {
  /** The document's id, for whoever named it already; else a new one. */
  id?: string
  fileId: string
  /** The note's project; null for one of the organisation's own notes. */
  projectId: string | null
  name: string
  markdown: string
  createdBy: string | null
  /** `auto` for a new note, `import` for a note written before KB-3. */
  versionKind: 'auto' | 'import'
  now: Date
}

/**
 * Makes the note's document and its first version, and links the file to it, in the caller's transaction (which
 * holds the file row). Queues the first indexing of its text.
 */
export async function createNoteDocument(tx: OrgTx, audit: AuditSink | undefined, actor: { userId: string; tokenId?: string | null; requestId?: string | null; ip?: string | null; userAgent?: string | null } | null, input: NoteDocumentInput): Promise<{ documentId: string; projectId: string }> {
  const projectId = input.projectId ?? (await ensureOrgKnowledgeProject(tx, { now: input.now })).id
  const markdown = input.markdown.replace(/\u0000/g, '')
  const sha = sha256Hex(markdown)
  const size = Buffer.byteLength(markdown, 'utf8')
  const id = input.id ?? Bun.randomUUIDv7()
  await tx.named('knowledge.documents.insert')`
    insert into spec_documents (id, org_id, project_id, spec_id, kind, name, title, markdown, markdown_sha256, size_bytes, created_at, updated_at)
    values (${id}, ${tx.orgId}, ${projectId}, null, 'knowledge', ${noteDocumentName(input.fileId)}, ${noteDocumentTitle(input.name)}, ${markdown}, ${sha}, ${size}, ${input.now}, ${input.now})`
  await tx.named('knowledge.documents.version')`
    insert into spec_document_versions (id, org_id, document_id, project_id, kind, markdown, markdown_sha256, created_by, created_at)
    values (${Bun.randomUUIDv7()}, ${tx.orgId}, ${id}, ${projectId}, ${input.versionKind}, ${markdown}, ${sha}, ${input.createdBy}, ${input.now})`
  await tx.named('knowledge.documents.link')`update knowledge_files set document_id = ${id} where id = ${input.fileId} and org_id = ${tx.orgId}`
  await carryTo(tx, id, null, input.now)
  await enqueueDocumentIndex(tx, { orgId: tx.orgId, fileId: input.fileId, now: input.now.getTime() })
  await audit?.record(
    {
      action: 'specs.knowledge.note_document_created',
      orgId: tx.orgId,
      actor: actor?.tokenId ? { type: 'api_token', id: actor.tokenId } : actor ? { type: 'user', id: actor.userId } : { type: 'system', id: DOCUMENT_INDEX_JOB },
      target: { type: 'knowledge_file', id: input.fileId },
      outcome: 'success',
      details: { project_id: input.projectId, document_id: id, migrated: input.versionKind === 'import', size_bytes: size },
      requestId: actor?.requestId ?? null,
      ip: actor?.ip ?? null,
      userAgent: actor?.userAgent ?? null,
    },
    tx,
  )
  return { documentId: id, projectId }
}

interface OpenPlan {
  kind: 'file' | 'note'
  projectId: string | null
  name: string
  currentVersion: number
  documentId: string | null
  objectId: string
  sizeBytes: number
  objectState: string | null
}

async function openPlan(tx: OrgTx, fileId: string, lock: boolean): Promise<OpenPlan | null> {
  if (lock) {
    const locked = await tx.named('knowledge.documents.lock_file')`select id from knowledge_files where id = ${fileId} and org_id = ${tx.orgId} and status <> 'deleted' for no key update`
    if (locked.length === 0) return null
  }
  const rows = await tx.named('knowledge.documents.plan')<OpenPlan>`
    select f.kind, f.project_id as "projectId", f.name, f.current_version as "currentVersion",
      (select d.id from spec_documents d where d.org_id = f.org_id and d.id = f.document_id and d.deleted_at is null) as "documentId",
      v.object_id as "objectId", v.size_bytes::float8 as "sizeBytes", case when v.personal_data in ('held', 'hide', 'refused') then null else o.state end as "objectState"
    from knowledge_files f
    join knowledge_versions v on v.file_id = f.id and v.org_id = f.org_id and v.version = f.current_version
    left join objects o on o.id = v.object_id and o.org_id = v.org_id
    where f.id = ${fileId} and f.org_id = ${tx.orgId} and f.status <> 'deleted'`
  return rows[0] ?? null
}

export interface OpenNoteActor {
  userId: string
  meta?: { requestId?: string | null; ip?: string | null; userAgent?: string | null }
}

/**
 * The note's document, made when it has none (a note written before KB-3): its current version's bytes are read
 * outside any transaction, then the file is locked and read again, so a second open, a new version or a delete
 * meanwhile is seen. 404 for no such live file; 409 for a file (`not_a_note`), a version whose bytes were not stored
 * (`not_stored`) or one over the document limit (`too_large`).
 */
export async function openNoteDocument(db: Pick<Db, 'withOrg'>, objects: Pick<ObjectsService, 'read'>, audit: AuditSink | undefined, actor: OpenNoteActor, input: { orgId: string; fileId: string; now: () => Date }): Promise<{ documentId: string; created: boolean }> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const plan = await db.withOrg(input.orgId, (tx) => openPlan(tx, input.fileId, false), { name: 'knowledge.documents.open_plan', userId: actor.userId, files: { userId: actor.userId } })
    if (!plan) throw new ApiError('not_found')
    if (plan.kind !== 'note') throw new ApiError('conflict', 'Only a note opens in the editor: download the file instead.', { details: { reason: 'not_a_note' } })
    if (plan.documentId) return { documentId: plan.documentId, created: false }
    if (plan.objectState !== 'ready') throw new ApiError('conflict', "This note's text was not stored: write it again.", { details: { reason: 'not_stored' } })
    if (plan.sizeBytes > KNOWLEDGE_DOCUMENT_MAX_BYTES) throw new ApiError('conflict', 'This note is larger than a note may be.', { details: { reason: 'too_large' } })
    let bytes: Uint8Array
    try {
      bytes = await readAll(await objects.read(input.orgId, plan.objectId), KNOWLEDGE_DOCUMENT_MAX_BYTES)
    } catch (err) {
      if (err instanceof ExtractError) throw new ApiError('conflict', 'This note is larger than a note may be.', { details: { reason: 'too_large' } })
      throw err
    }
    // the bytes as they are: a byte order mark stays, and invalid UTF-8 (never written by New note) becomes U+FFFD
    const markdown = new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes)
    const made = await db.withOrg(
      input.orgId,
      async (tx) => {
        const now = await openPlan(tx, input.fileId, true)
        if (!now) throw new ApiError('not_found')
        if (now.documentId) return { documentId: now.documentId, created: false }
        // a new version came meanwhile: read its bytes instead
        if (now.kind !== 'note' || now.currentVersion !== plan.currentVersion) return null
        const doc = await createNoteDocument(tx, audit, { userId: actor.userId, ...actor.meta }, {
          fileId: input.fileId,
          projectId: now.projectId,
          name: now.name,
          markdown,
          createdBy: actor.userId,
          versionKind: 'import',
          now: input.now(),
        })
        return { documentId: doc.documentId, created: true }
      },
      { name: 'knowledge.documents.open', userId: actor.userId, files: { userId: actor.userId } },
    )
    if (made) return made
  }
  throw new ApiError('conflict', 'This note changed while it was opened: open it again.', { details: { reason: 'changed' } })
}

interface NoteRow {
  fileId: string
  documentId: string
  title: string
  lock: 'none' | 'approved'
  documentProjectId: string
  projectId: string | null
  projectKey: string | null
  projectName: string | null
}

/**
 * The note a knowledge document holds, as `userId` sees it (`KnowledgeNoteDocument`), or null (404): another kind of
 * document, a deleted note or document, or no read right on the document.
 */
export async function noteOfDocument(tx: OrgTx, actor: { userId: string }, documentId: string): Promise<KnowledgeNoteDocument | null> {
  const rows = await tx.named('knowledge.documents.note')<NoteRow>`
    select f.id as "fileId", d.id as "documentId", d.title, d.lock, d.project_id as "documentProjectId",
      p.id as "projectId", p.key as "projectKey", p.name as "projectName"
    from spec_documents d
    join knowledge_files f on f.org_id = d.org_id and f.document_id = d.id and f.status <> 'deleted'
    -- KNW-3: a page that only its person sees has the address of the project that their area belongs to
    left join spec_projects area on area.org_id = f.org_id and area.id = f.project_id and area.kind = 'private'
    left join spec_projects p on p.org_id = f.org_id and p.id = case when area.private_of is null then f.project_id else area.private_of end
    where d.id = ${documentId} and d.org_id = ${tx.orgId} and d.kind = 'knowledge' and d.deleted_at is null`
  const row = rows[0]
  if (!row) return null
  const allowed: SpecsAction[] = await documentActions(tx, { userId: actor.userId }, documentId)
  if (!allowed.includes('document.read')) return null
  const file = await findFile(tx, row.fileId)
  if (!file) return null
  const scope = await knowledgeFileScope(tx, actor.userId, row.fileId)
  const manage = scope ? (knowledgeActionsIn(scope)?.has('knowledge.manage') ?? false) : false
  return {
    file: fileJson(file),
    document: { id: row.documentId, kind: 'knowledge', title: row.title, lock: row.lock, projectId: row.documentProjectId },
    project: row.projectId && row.projectKey ? { id: row.projectId, key: row.projectKey, name: row.projectName ?? '' } : null,
    allowed,
    manage,
  }
}

/** The text of a note's document as it is stored now. */
export async function noteMarkdown(tx: OrgTx, documentId: string): Promise<string> {
  const rows = await tx.named('knowledge.documents.markdown')<{ markdown: string }>`
    select markdown from spec_documents where id = ${documentId} and org_id = ${tx.orgId} and deleted_at is null`
  return rows[0]?.markdown ?? ''
}

// ── indexing ────────────────────────────────────────────────────────────────

export type DocumentIndexOutcome = 'ready' | 'refused' | 'skipped' | 'waiting'

export interface DocumentIndexDeps {
  /** The kill switch `specs.knowledge` for the organisation. */
  enabled(orgId: string): boolean
  auditSink?: AuditSink
}

function parseFileId(payload: Record<string, unknown>): string {
  const fileId = payload.fileId
  if (typeof fileId !== 'string' || !/^[0-9a-f-]{36}$/.test(fileId)) throw new TypeError(`${DOCUMENT_INDEX_JOB}: the payload has no fileId`)
  return fileId
}

interface IndexRow {
  projectId: string | null
  status: string
  currentVersion: number
  refusedReason: string | null
  markdown: string
  personalData: string | null
  decision: unknown
}

/** `knowledge.document_index` `{ fileId }`: the note's chunks from its document's Markdown as it is now. */
export function createDocumentIndexHandler(deps: DocumentIndexDeps | (() => DocumentIndexDeps)) {
  const get = typeof deps === 'function' ? deps : () => deps
  return async function indexNote(payload: Record<string, unknown>, ctx: Pick<JobContext, 'orgId' | 'db' | 'log' | 'now'>): Promise<DocumentIndexOutcome> {
    const d = get()
    if (!ctx.orgId) throw new TypeError(`${DOCUMENT_INDEX_JOB}: the job has no organisation`)
    const orgId = ctx.orgId
    const fileId = parseFileId(payload)
    if (!d.enabled(orgId)) {
      const at = ctx.now().getTime() + SWITCH_OFF_WAIT_MS
      await ctx.db.withOrg(orgId, (tx) => enqueueDocumentIndex(tx, { orgId, fileId, now: at, suffix: 'wait' }), { name: 'knowledge.documents.index_wait' })
      ctx.log.info('Knowledge note indexing waits for the kill switch', { event: 'knowledge.document_index_waiting', file_id: fileId })
      return 'waiting'
    }
    const outcome = await ctx.db.withOrg(
      orgId,
      async (tx): Promise<{ status: DocumentIndexOutcome; chunks: number; rule?: string; line?: number }> => {
        const rows = await tx.named('knowledge.documents.index_load')<IndexRow>`
          select f.project_id as "projectId", f.status, f.current_version as "currentVersion", f.refused_reason as "refusedReason", d.markdown,
            v.personal_data as "personalData", v.personal_data_decision as decision
          from knowledge_files f join spec_documents d on d.org_id = f.org_id and d.id = f.document_id and d.deleted_at is null
          join knowledge_versions v on v.org_id = f.org_id and v.file_id = f.id and v.version = f.current_version
          where f.id = ${fileId} and f.org_id = ${orgId} and f.status <> 'deleted'
          for no key update of f`
        const row = rows[0]
        if (!row) return { status: 'skipped', chunks: 0 }
        const markdown = row.markdown.replace(/\u0000/g, '')
        const first = secretInTyped(markdown)
        if (first) {
          const { line } = first
          const reason = `${first.rule}:${line}`
          await tx.named('knowledge.chunks.delete')`delete from knowledge_chunks where file_id = ${fileId} and org_id = ${orgId}`
          await forgetCopies(tx, fileId)
          await forgetOwnWords(tx, fileId)
          await tx.named('knowledge.documents.refused')`
            update knowledge_files set status = 'refused', refused_reason = ${reason}, failed_reason = null, updated_at = now() where id = ${fileId} and org_id = ${orgId}`
          // one audit row when the note becomes refused (or for another finding), not one per edit
          if (row.status !== 'refused' || row.refusedReason !== reason) {
            await d.auditSink?.record(
              { action: 'specs.knowledge.file_refused', orgId, actor: { type: 'system', id: DOCUMENT_INDEX_JOB }, target: { type: 'knowledge_file', id: fileId }, outcome: 'success', details: { version: row.currentVersion, rule: first.rule, line } },
              tx,
            )
            await tellKnowledgeChanged(tx, row.projectId)
          }
          return { status: 'refused', chunks: 0, rule: first.rule, line }
        }
        // DSI-6: a kind the policy refuses refuses the note, as a secret does; the others are listed for a decision
        const at = { fileId, version: row.currentVersion }
        const policy = personalDataOn(orgId) ? await personalDataPolicy(tx) : null
        if (policy) {
          const found = lookedFor(policy, findPersonalData(markdown))
          const verdict = judgePersonalData(policy, found, { person: true, decision: parseDecision(row.decision) })
          const state = verdict.do === 'refuse' ? 'refused' : verdict.do !== 'store' ? 'listed' : found.length > 0 ? 'kept' : 'clear'
          const news = state !== row.personalData && (state === 'refused' || state === 'listed')
          if (state !== row.personalData || found.length > 0) await setPersonalData(tx, at, { state, found })
          if (state !== row.personalData) await tellKnowledgeChanged(tx, row.projectId)
          if (news) {
            await d.auditSink?.record(
              { action: 'specs.knowledge.personal_data_found', orgId, actor: { type: 'system', id: DOCUMENT_INDEX_JOB }, target: { type: 'knowledge_file', id: fileId }, outcome: 'success', details: { version: row.currentVersion, state: state as 'refused' | 'listed', found: countsOf(found) } },
              tx,
            )
          }
          if (state === 'refused') {
            await tx.named('knowledge.chunks.delete')`delete from knowledge_chunks where file_id = ${fileId} and org_id = ${orgId}`
            await forgetCopies(tx, fileId)
            await forgetOwnWords(tx, fileId)
            await tx.named('knowledge.documents.refused')`
              update knowledge_files set status = 'refused', refused_reason = ${`${PERSONAL_DATA_RULE}:0`}, failed_reason = null, updated_at = now() where id = ${fileId} and org_id = ${orgId}`
            return { status: 'refused', chunks: 0, rule: PERSONAL_DATA_RULE, line: 0 }
          }
        }
        const approved = await approvedText(tx, fileId)
        const { chunks, notes } = await storeText(tx, { ...at, projectId: row.projectId }, markdown)
        // SRC-16: what an Admin approved is the text they read, not what is written into the note later
        if (approved !== null && (await approvedText(tx, fileId)) !== approved) await textChanged(tx, fileId)
        await replaceReadingReport(tx, { ...at, report: notes })
        await tx.named('knowledge.documents.ready')`
          update knowledge_files set status = 'ready', refused_reason = null, failed_reason = null, updated_at = now() where id = ${fileId} and org_id = ${orgId}`
        if (row.status !== 'ready') await tellKnowledgeChanged(tx, row.projectId)
        return { status: 'ready', chunks }
      },
      { files: 'platform', name: 'knowledge.documents.index' },
    )
    ctx.log.info('Knowledge note indexed', { event: 'knowledge.document_indexed', file_id: fileId, status: outcome.status, chunks: outcome.chunks, ...(outcome.rule ? { rule: outcome.rule, line: outcome.line } : {}) })
    return outcome.status
  }
}

/** Registers `knowledge.document_index` with the worker. */
export function registerDocumentIndexJob(registry: JobRegistry, deps: DocumentIndexDeps | (() => DocumentIndexDeps)): void {
  if (registry.has(DOCUMENT_INDEX_JOB)) return
  const handler = createDocumentIndexHandler(deps)
  registry.register(DOCUMENT_INDEX_JOB, {
    samplePayload: { fileId: '0195d8a4-6c1e-7a00-8000-000000000001' },
    async handler(payload, ctx) {
      await handler(payload, ctx)
    },
  })
}

export const KNOWLEDGE_NOTES_HANDLER = 'knowledge.notes'

/**
 * Registers SPC-02's `onDocumentMaterialized('knowledge.notes')` (main.ts, where the rooms run): each new revision of
 * a knowledge document queues its note's indexing. A failure is logged and the next revision queues it again.
 *
 * The bucket is the database's clock, as the worker's `run_at <= now()` is: the revision is stored before this runs,
 * so the job of its bucket, which no worker claims before the bucket ends, always reads it, whatever the skew between
 * this machine's clock and the database's.
 */
export function startKnowledgeNotes(env: { db: Pick<Db, 'withOrg'>; logger: Logger }): () => void {
  onDocumentMaterialized(KNOWLEDGE_NOTES_HANDLER, async (e) => {
    if (e.kind !== 'knowledge') return
    try {
      await env.db.withOrg(
        e.orgId,
        async (tx) => {
          const rows = await tx.named('knowledge.documents.file_of')<{ id: string }>`
            select id from knowledge_files where org_id = ${tx.orgId} and document_id = ${e.documentId} and status <> 'deleted'`
          if (!rows[0]) return
          const [clock] = await tx.named('knowledge.documents.clock')<{ ms: number }>`select (extract(epoch from clock_timestamp()) * 1000)::float8 as ms`
          await enqueueDocumentIndex(tx, { orgId: tx.orgId, fileId: rows[0].id, now: clock!.ms })
        },
        { files: 'platform', name: 'knowledge.documents.materialized' },
      )
    } catch (err) {
      env.logger.warn('A knowledge note could not be queued for indexing', { event: 'knowledge.document_index_enqueue_failed', document_id: e.documentId, revision: e.revision, error_name: err instanceof Error ? err.name : typeof err })
    }
  })
  return () => offDocumentMaterialized(KNOWLEDGE_NOTES_HANDLER)
}
