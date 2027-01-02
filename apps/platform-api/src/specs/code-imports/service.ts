/**
 * What happens to code imports (DBR-1.2): a person uploads the export of a database, a job reads it on a thread of its own
 * (`reading.ts`) and keeps it as a repository of the project with one commit for each upload (`store.ts`), and deleting an
 * import takes everything that was made of it. How a folder of code arrives and is read (RPO-17) is in `uploads.ts`; what
 * is the same for both is here.
 *
 * The first version that is ready makes the repository and connects it to the project; each further one is its next
 * commit, after which the code index of the running workspaces, the links that point into it and the comparison with the
 * project's other repositories are done again. The uploaded file is deleted once it was read, whether it could be used or
 * not: it holds the values that `reading.ts` hides.
 */
import { createJobQueue, type Db, type JobQueue, type OrgTx } from '@nexgile/db'
import { CODE_IMPORT_FAILURES, CODE_IMPORT_LIMITS, type CodeImportFailure, type CodeImportKind, type CodeImportUpload, type CodeImportUploadBody } from '@nexgile/platform-client'
import type { z } from 'zod'
import { REFRESH_JOB, REFRESH_MAX_ATTEMPTS, refreshDedupeKey } from '../../code-index/push-events.ts'
import { workspacesOfRepository } from '../../code-index/store.ts'
import { ApiError } from '../../http/errors.ts'
import type { JobContext } from '../../jobs/registry.ts'
import { pushKey } from '../../modules/git/push.ts'
import type { ObjectsService, ServerUploadRef } from '../../modules/storage/objects-service.ts'
import { recordSpecsEvent, type SpecsEvent } from '../activity.ts'
import { enqueueLinkCheck } from '../design-docs/jobs.ts'
import { LINK_RECHECK_JOB, LINK_RECHECK_MAX_ATTEMPTS, recheckDedupeKey } from '../design-docs/push-rechecks.ts'
import { EVIDENCE_PUSH_JOB, EVIDENCE_PUSH_MAX_ATTEMPTS, evidencePushDedupeKey } from '../rule-evidence/pushes.ts'
import { repositoryConnected, repositoryLeft } from '../design-docs/store.ts'
import { queueImpactComparison } from '../impact/pushes.ts'
import { NEW_CODE_JOB, NEW_CODE_MAX_ATTEMPTS, newCodeDedupeKey } from '../new-code/pushes.ts'
import { connectRepository, getProject, type SpecsChangeActor, type SpecsContext } from '../store.ts'
import { askForComparison, comparedSideChanged } from './comparison.ts'
import { CODE_IMPORT_PACK_CLASS, CODE_IMPORT_UPLOAD_CLASS, CODE_UPLOAD_CLASS } from './object-class.ts'
import { ReadingError, type ReadingInput, type ReadingResult } from './reading.ts'
import {
  changedPaths,
  changesOf,
  deleteImport,
  deleteRepository,
  dropObjectsOf,
  getImport,
  getVersion,
  importJson,
  importsOfProject,
  insertImport,
  insertObjects,
  insertVersion,
  knownObjects,
  makeRepository,
  readyVersion,
  renameImport,
  repositoryPushed,
  requireImport,
  versionFailed,
  versionJson,
  versionReady,
  versionsOf,
  type ImportRow,
  type VersionRow,
} from './store.ts'
import { readUploadInThread } from './thread.ts'

export const CODE_IMPORTS_FLAG = 'specs.code_imports'
export const CODE_UPLOADS_FLAG = 'specs.code_uploads'
/** An upload that has not arrived after this will not: its signed URL is long over. */
const UPLOAD_LOST_MS = 24 * 3_600_000

export interface CodeImportsEnv {
  db: Db
  objects: ObjectsService
  specs: SpecsContext
  publicUrl: string
  enabled: (orgId: string) => boolean
  /** Tests give another reader. */
  read?: (input: ReadingInput) => Promise<ReadingResult>
}

type UploadBody = z.output<typeof CodeImportUploadBody>

export const queueOf = (db: Db): JobQueue => createJobQueue(db)

// ── an upload ───────────────────────────────────────────────────────────────

/** The file's name without its ending, until the database's own is known. */
const firstName = (fileName: string): string => fileName.replace(/(?:\.(?:txt|sql|zip|gz))+$/i, '').slice(0, 200) || fileName.slice(0, 200)

async function startUpload(tx: OrgTx, env: CodeImportsEnv, actor: SpecsChangeActor, row: ImportRow, body: UploadBody): Promise<CodeImportUpload> {
  const { object, upload } = await env.objects.createUpload(tx, {
    orgId: tx.orgId,
    class: CODE_IMPORT_UPLOAD_CLASS,
    fileName: body.fileName,
    contentType: body.contentType,
    sizeBytes: body.sizeBytes,
    sha256: body.sha256,
    createdBy: actor.userId!,
    ownerRef: `code_import:${row.id}`,
  })
  const id = Bun.randomUUIDv7()
  await insertVersion(tx, { id, importId: row.id, fileName: body.fileName, sizeBytes: body.sizeBytes, objectId: object.id, createdBy: actor.userId!, at: new Date(env.specs.now()) })
  const versions = await versionsOf(tx, [row.id])
  return { import: importJson(row, versions), version: versionJson(versions.find((v) => v.id === id)!), upload: { objectId: object.id, ...upload } }
}

/**
 * Makes sure that the project has room for another import of this kind. One that never had a version gives its place to the
 * next try, which has the same name; a database is named after its file, so the same person's next file counts as one too.
 * Any other stays, so that whoever sent it still finds why it was refused.
 */
export async function placeForImport(tx: OrgTx, env: CodeImportsEnv, projectId: string, kind: CodeImportKind, next: { name: string; userId: string }): Promise<void> {
  // one at a time for each project, so that the count holds
  await tx.named('specs.code_imports.project')`select pg_advisory_xact_lock(hashtextextended(${`specs.code_imports:${projectId}`}, 0))`
  const rows = (await importsOfProject(tx, projectId)).filter((r) => r.kind === kind)
  // an archive that is still on its way comes for hours
  const versions = await versionsOf(tx, rows.map((r) => r.id))
  const kept = rows.filter((r) => versions.some((v) => v.importId === r.id && (v.state === 'ready' || v.state === 'processing' || v.uploadId !== null)))
  if (kept.length >= CODE_IMPORT_LIMITS.perProject) {
    env.specs.onLimit?.('code_imports_per_project')
    throw new ApiError('limit_reached', `A project has at most ${CODE_IMPORT_LIMITS.perProject} ${kind === 'database' ? 'imported databases' : 'uploaded folders of code'}.`, { details: { limit: 'code_imports_per_project', max: CODE_IMPORT_LIMITS.perProject } })
  }
  const sent = (r: ImportRow) => versions.find((v) => v.importId === r.id && v.state === 'failed')
  const failed = rows.filter((r) => !kept.includes(r) && sent(r)).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
  const sameTry = (r: ImportRow) => r.name.toLowerCase() === next.name.toLowerCase() || (kind === 'database' && sent(r)?.createdBy === next.userId)
  for (const [i, r] of failed.entries()) if (sameTry(r) || i >= CODE_IMPORT_LIMITS.perProject) await dropImport(tx, env, r)
}

export async function createImport(tx: OrgTx, env: CodeImportsEnv, actor: SpecsChangeActor, projectId: string, body: UploadBody): Promise<CodeImportUpload> {
  const name = firstName(body.fileName)
  await placeForImport(tx, env, projectId, 'database', { name, userId: actor.userId! })
  const id = Bun.randomUUIDv7()
  await insertImport(tx, { id, projectId, kind: 'database', name, createdBy: actor.userId!, at: new Date(env.specs.now()) })
  return startUpload(tx, env, actor, await requireImport(tx, id), body)
}

/** What the import's upload in parts is called in storage; null when none is going on. */
export const uploadRefOf = (orgId: string, v: Pick<VersionRow, 'state' | 'objectId' | 'uploadId'>): ServerUploadRef | null =>
  v.state === 'uploading' && v.objectId && v.uploadId ? { orgId, class: CODE_UPLOAD_CLASS, objectId: v.objectId, uploadId: v.uploadId } : null

/** Deletes what is stored of a version that never became one: its file, whole or in parts, and what was read of it. */
async function dropStored(tx: OrgTx, env: Pick<CodeImportsEnv, 'objects'>, v: VersionRow): Promise<void> {
  const upload = uploadRefOf(tx.orgId, v)
  // storage drops the parts of an upload that nobody finished after a day by itself
  if (upload) await env.objects.abortServerUpload(upload).catch(() => undefined)
  else if (v.objectId) await env.objects.delete(tx, tx.orgId, v.objectId)
  for (const id of await dropObjectsOf(tx, v.importId, v.number)) await env.objects.delete(tx, tx.orgId, id)
}

/** The import that gets its next version, locked. */
export async function nextVersion(tx: OrgTx, env: CodeImportsEnv, importId: string, kind: CodeImportKind): Promise<ImportRow> {
  const row = await requireImport(tx, importId, { lock: 'change' })
  if (row.kind !== kind) throw new ApiError('conflict', kind === 'database' ? 'This is uploaded code, not a database.' : 'This is an imported database, not uploaded code.', { details: { reason: 'other_kind' } })
  const versions = await versionsOf(tx, [importId])
  if (versions.some((v) => v.state === 'processing')) throw new ApiError('conflict', 'A file of this import is still being read. Wait for it first.', { details: { reason: 'import_running' } })
  if (versions.filter((v) => v.state === 'ready').length >= CODE_IMPORT_LIMITS.versions) {
    env.specs.onLimit?.('code_import_versions')
    throw new ApiError('limit_reached', `An import has at most ${CODE_IMPORT_LIMITS.versions} versions. Delete it and ${kind === 'database' ? 'import the database' : 'upload the code'} again.`, { details: { limit: 'code_import_versions', max: CODE_IMPORT_LIMITS.versions } })
  }
  // what failed or never arrived gives its number to this one
  for (const v of versions.filter((v) => v.state !== 'ready')) {
    await tx.named('specs.code_imports.drop_version')`delete from code_import_versions where org_id = ${tx.orgId} and id = ${v.id}`
    await dropStored(tx, env, v)
  }
  return row
}

export async function addVersion(tx: OrgTx, env: CodeImportsEnv, actor: SpecsChangeActor, importId: string, body: UploadBody): Promise<CodeImportUpload> {
  return startUpload(tx, env, actor, await nextVersion(tx, env, importId, 'database'), body)
}

// ── reading it ──────────────────────────────────────────────────────────────

const isFailure = (code: string): code is CodeImportFailure => (CODE_IMPORT_FAILURES as readonly string[]).includes(code)

export async function readVersion(env: CodeImportsEnv, orgId: string, versionId: string, job: Pick<JobContext, 'attempt' | 'maxAttempts' | 'log'>): Promise<void> {
  const start = await env.db.withOrg(
    orgId,
    async (tx) => {
      const version = await getVersion(tx, versionId)
      // deleted with its import, or read by an earlier run of the job
      if (version?.state !== 'processing' || !version.objectId) return null
      const before = await readyVersion(tx, version.importId)
      return { version, objectId: version.objectId, before, known: await knownObjects(tx, version.importId) }
    },
    { name: 'specs.code_imports.start' },
  )
  if (!start) return
  const { version, before, known } = start
  const fail = async (failure: CodeImportFailure) => {
    await env.db.withOrg(
      orgId,
      async (tx) => {
        if (await versionFailed(tx, versionId, failure)) await env.objects.delete(tx, orgId, start.objectId)
      },
      { name: 'specs.code_imports.failed' },
    )
    job.log.info('An export could not be imported', { event: 'specs.code_import.failed', import_id: version.importId, failure })
  }
  if (!env.enabled(orgId)) return fail('failed')
  const started = performance.now()
  let result: ReadingResult
  try {
    const file = new Uint8Array(await new Response(await env.objects.read(orgId, start.objectId)).arrayBuffer())
    result = await (env.read ?? readUploadInThread)({
      file,
      maxTextBytes: CODE_IMPORT_LIMITS.textBytes,
      version: version.number,
      parent: before?.commitSha ?? null,
      at: new Date(env.specs.now()),
      database: (before?.facts && 'database' in before.facts && before.facts.database) || null,
      known,
    })
  } catch (error) {
    if (error instanceof ReadingError && isFailure(error.code)) return fail(error.code)
    if (job.attempt >= job.maxAttempts) return fail('failed')
    throw error
  }
  const done = await env.db.withOrg(orgId, (tx) => keep(tx, env, version.importId, versionId, start.objectId, result), { name: 'specs.code_imports.keep' })
  if (done) job.log.info('An export is imported', { event: 'specs.code_import.ready', import_id: version.importId, version: version.number, objects: result.facts.objects, new_objects: result.objects.length, masked: result.masked.total, ms: Math.round(performance.now() - started) })
}

async function keep(tx: OrgTx, env: CodeImportsEnv, importId: string, versionId: string, objectId: string, result: ReadingResult): Promise<boolean> {
  const at = new Date(env.specs.now())
  const row = await getImport(tx, importId, { lock: 'change' })
  const version = await getVersion(tx, versionId, { lock: true })
  if (!row || version?.state !== 'processing') return false
  await env.objects.delete(tx, tx.orgId, objectId)
  const before = await readyVersion(tx, importId)
  await insertObjects(tx, importId, version.number, result.objects)
  const changes = changesOf(await changedPaths(tx, importId, before?.treeSha ?? null, result.treeSha), 'database')
  await versionReady(tx, versionId, result, changes, at)
  const name = result.facts.name.trim().slice(0, 200) || row.name
  if (name !== row.name) await renameImport(tx, importId, name, at)
  await published(tx, env, row, version, { name, commitSha: result.commitSha, before: before?.commitSha ?? null, at }, {
    verb: 'specs.code_import.version_added',
    data: { project_id: row.projectId, version: version.number, database: result.facts.database, objects: result.facts.objects, unreadable: result.facts.unreadable.total, masked: result.masked.total, bytes: version.sizeBytes },
  })
  return true
}

interface NewCommit {
  name: string
  commitSha: string
  before: string | null
  at: Date
}
type VersionEvent<V extends 'specs.code_import.version_added' | 'specs.code_upload.version_added'> = Pick<SpecsEvent<V>, 'verb' | 'data'>

/** A version is ready: the first one makes the repository and connects it, and each is told to who reads the repository. */
export async function published(tx: OrgTx, env: CodeImportsEnv, row: ImportRow, version: VersionRow, { name, commitSha, before, at }: NewCommit, event: VersionEvent<'specs.code_import.version_added'> | VersionEvent<'specs.code_upload.version_added'>): Promise<void> {
  const actor: SpecsChangeActor = { userId: version.createdBy, source: version.createdBy ? 'person' : 'system' } as SpecsChangeActor
  const gitRepositoryId = row.gitRepositoryId ?? (await makeRepository(tx, row, name, env.publicUrl, version.createdBy, at))
  await repositoryPushed(tx, gitRepositoryId, at)
  let connectionId = row.connectionId
  if (!connectionId) {
    connectionId = (await connectRepository(tx, env.specs, actor, row.projectId, { gitRepositoryId, imported: true })).id
    for (const documentId of await repositoryConnected(tx, row.projectId, connectionId)) await enqueueLinkCheck(env.db, tx, documentId, env.specs.now(), 'revision')
  }
  await recordSpecsEvent(tx, env.specs, {
    projectId: row.projectId,
    ...event,
    objectType: 'spec_code_import',
    objectId: row.id,
    source: actor.source,
    actorUserId: version.createdBy,
  } as SpecsEvent)
  await tellReaders(tx, env, row.kind, { projectId: row.projectId, gitRepositoryId, connectionId, commit: commitSha, before, push: pushKey(commitSha, version.id) })
  if (row.kind === 'database') await askForComparison(tx, env.db, row.id, at)
  else await comparedSideChanged(tx, env.db, { gitRepositoryId }, at)
}

/** What a push does for a repository of a Git host (`code-index/push-events.ts`, `design-docs/push-rechecks.ts`, `rule-evidence/pushes.ts`, `new-code/pushes.ts`, `impact/pushes.ts`). */
async function tellReaders(
  tx: OrgTx,
  env: CodeImportsEnv,
  kind: CodeImportKind,
  { projectId, gitRepositoryId, connectionId, commit, before, push }: { projectId: string; gitRepositoryId: string; connectionId: string; commit: string; before: string | null; push: string },
): Promise<void> {
  const queue = queueOf(env.db)
  for (const { workspaceId } of await workspacesOfRepository(tx, gitRepositoryId)) {
    await queue.enqueue(
      { kind: REFRESH_JOB, orgId: tx.orgId, payload: { workspaceId, repositoryId: gitRepositoryId, commit }, dedupeKey: refreshDedupeKey(workspaceId, gitRepositoryId, push), maxAttempts: REFRESH_MAX_ATTEMPTS },
      tx,
    )
  }
  await queue.enqueue(
    { kind: LINK_RECHECK_JOB, orgId: tx.orgId, payload: { projectId, repositoryId: connectionId, commit }, dedupeKey: recheckDedupeKey(projectId, connectionId, push), maxAttempts: LINK_RECHECK_MAX_ATTEMPTS },
    tx,
  )
  // the code of a team, not a database: folders that no document covers yet, and impact reports that got old
  if (kind === 'archive') {
    await queue.enqueue({ kind: NEW_CODE_JOB, orgId: tx.orgId, payload: { projectId, repositoryId: connectionId, commit, before }, dedupeKey: newCodeDedupeKey(projectId, connectionId, push), maxAttempts: NEW_CODE_MAX_ATTEMPTS }, tx)
    await queueImpactComparison(tx, queue, gitRepositoryId, push)
  }
  await queue.enqueue(
    { kind: EVIDENCE_PUSH_JOB, orgId: tx.orgId, payload: { projectId, repositoryId: connectionId, commit, before }, dedupeKey: evidencePushDedupeKey(connectionId, push), maxAttempts: EVIDENCE_PUSH_MAX_ATTEMPTS },
    tx,
  )
}

// ── deleting it ─────────────────────────────────────────────────────────────

async function dropImport(tx: OrgTx, env: Pick<CodeImportsEnv, 'objects'>, row: ImportRow): Promise<void> {
  if (row.connectionId) await repositoryLeft(tx, row.projectId, row.connectionId)
  for (const v of await versionsOf(tx, [row.id])) if (v.uploadId !== null) await dropStored(tx, env, v)
  const { objectIds } = await deleteImport(tx, row)
  for (const id of objectIds) await env.objects.delete(tx, tx.orgId, id)
}

export async function removeImport(tx: OrgTx, env: CodeImportsEnv, actor: SpecsChangeActor, importId: string): Promise<void> {
  const row = await requireImport(tx, importId, { lock: 'delete' })
  // then its project: whoever makes a document there holds it and has read which repositories it has
  await getProject(tx, row.projectId, { forUpdate: true })
  const versions = await versionsOf(tx, [importId])
  await dropImport(tx, env, row)
  const ready = versions.filter((v) => v.state === 'ready').length
  // an upload that was stopped or failed never was a repository of the project
  if (ready === 0) return
  await recordSpecsEvent(tx, env.specs, {
    projectId: row.projectId,
    verb: row.kind === 'database' ? 'specs.code_import.deleted' : 'specs.code_upload.deleted',
    objectType: 'spec_code_import',
    objectId: importId,
    source: actor.source,
    actorUserId: actor.userId,
    data: { project_id: row.projectId, versions: ready },
    objectName: row.name,
    ...(actor.meta ? { meta: actor.meta } : {}),
  })
}

// ── cleaning up ─────────────────────────────────────────────────────────────

/**
 * Uploads that never arrived or that a stopped service left behind, imports that never got a version, and repositories
 * and stored files whose import went with its project.
 */
export async function sweepImports(env: Pick<CodeImportsEnv, 'db' | 'objects'>, nowMs: number, log: JobContext['log']): Promise<void> {
  const before = new Date(nowMs - UPLOAD_LOST_MS)
  const orgs = await env.db.system(
    'retention.sweep',
    (tx) => tx.named('specs.code_imports.due')<{ orgId: string }>`
      select org_id as "orgId" from code_import_versions where state in ('uploading', 'processing') and created_at < ${before}
      union
      select org_id from code_imports i where created_at < ${before} and not exists (select 1 from code_import_versions v where v.org_id = i.org_id and v.import_id = i.id and v.state <> 'failed')
      union
      select org_id from repositories r where provider = 'import' and not exists (select 1 from code_imports i where i.org_id = r.org_id and i.repository_id = r.id)
      union
      select g.id from organizations g where exists (select 1 from objects o where o.org_id = g.id and o.class = ${CODE_IMPORT_PACK_CLASS} and o.state = 'ready'
        and not exists (select 1 from code_import_segments s where s.org_id = o.org_id and s.object_id = o.id))`,
    { name: 'specs.code_imports.due' },
  )
  for (const { orgId } of orgs) {
    const swept = await env.db.withOrg(
      orgId,
      async (tx) => {
        const lost = await tx.named('specs.code_imports.lost')<{ id: string }>`
          select id from code_import_versions where org_id = ${orgId} and state in ('uploading', 'processing') and created_at < ${before} for update skip locked`
        for (const { id } of lost) {
          const v = await getVersion(tx, id)
          await versionFailed(tx, id, 'upload_stopped')
          if (v) await dropStored(tx, env, v)
        }
        const empty = await tx.named('specs.code_imports.empty')<{ id: string }>`
          select i.id from code_imports i where i.org_id = ${orgId} and i.created_at < ${before}
            and not exists (select 1 from code_import_versions v where v.org_id = i.org_id and v.import_id = i.id and v.state <> 'failed') for update of i skip locked`
        for (const { id } of empty) {
          const row = await getImport(tx, id)
          if (row) await dropImport(tx, env, row)
        }
        const left = await tx.named('specs.code_imports.left')<{ id: string }>`
          select id from repositories r where org_id = ${orgId} and provider = 'import' and not exists (select 1 from code_imports i where i.org_id = r.org_id and i.repository_id = r.id)`
        for (const { id } of left) await deleteRepository(tx, id)
        const files = await tx.named('specs.code_imports.left_files')<{ id: string }>`
          select id from objects o where org_id = ${orgId} and class = ${CODE_IMPORT_PACK_CLASS} and state = 'ready'
            and not exists (select 1 from code_import_segments s where s.org_id = o.org_id and s.object_id = o.id)`
        for (const { id } of files) await env.objects.delete(tx, orgId, id)
        return { lost: lost.length, empty: empty.length, repositories: left.length, files: files.length }
      },
      { name: 'specs.code_imports.sweep' },
    )
    log.info('Code imports swept', { event: 'specs.code_imports.swept', org_id: orgId, ...swept })
  }
}
